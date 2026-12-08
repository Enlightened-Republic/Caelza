//! Caelza: **Update now**, the one-click update on Windows.
//!
//! The dashboard's upgrade dialog (upstream's `UpgradeDialog`, fed by
//! `GET /api/version/check`, i.e. `caelza update --check`) says when a newer
//! release is out and links to it. Upstream's own upgrade swaps the binary in
//! place and is off by default (`gateway.allow_self_upgrade`); on a PC that
//! installed Caelza with `Caelza-Setup.exe` the right way to update is the
//! newer installer, so this module runs it:
//!
//! 1. `release`: the latest release (or the version asked for) from the
//!    GitHub API, its `Caelza-Setup.exe` and `Caelza-Setup.exe.sha256`
//!    assets, both under this repo's release downloads and nowhere else;
//! 2. `download`: the installer into `%TEMP%\caelza-update\<version>`;
//! 3. `verify`: its sha256 against the published `.sha256` (a mismatch
//!    deletes the file and stops);
//! 4. `install`: a small helper script started detached and hidden: it waits
//!    for this process to exit (forcing it after a minute), then runs the
//!    installer with `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART
//!    /CLOSEAPPLICATIONS /RELAUNCH=1`; `caelza.iss` starts Caelza again after
//!    a silent install that asked for it;
//! 5. `restarting`: the daemon shuts down gracefully so the installer can
//!    replace `caelza.exe`. The page waits for `/api/status` to report the new
//!    version and reloads.
//!
//! The installer replaces only the files it ships (`caelza.exe`,
//! `caelza-launch.cmd`) in `{app}`; the config and workspaces under
//! `~/.caelza`, the Mind under `%LOCALAPPDATA%\Caelza\mind`, its Node and its
//! tokens are not touched.
//!
//! Inside the Android app (the app starts this gateway with `CAELZA_APP=android`)
//! the app updates itself: the report says `via: "app"` and the dashboard hands
//! the button to the app's shell (`window.caelzaShell.updateApp`), which installs
//! the newer release-signed APK through Android's installer and brings the
//! Runtime up to it. Anywhere else (Linux, macOS, Termux, a Windows copy unpacked
//! from the zip) the routes answer `supported: false` with plain words for what
//! to do instead and the release link; upstream's in-place binary swap
//! (`gateway.allow_self_upgrade`) is never what a Caelza install is told to use.
//!
//! Routes (behind the dashboard's pairing auth):
//! - `GET  /api/update`  whether this install can update itself, and the job
//! - `POST /api/update`  `{version?}`: start the job (one at a time)

use super::AppState;
use super::api::require_auth;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::future::Future;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const REPO: &str = "Enlightened-Republic/Caelza";
/// The installer asset `release.yml` attaches, and its sum.
pub const SETUP_ASSET: &str = "Caelza-Setup.exe";
pub const SETUP_SUM_ASSET: &str = "Caelza-Setup.exe.sha256";
/// The flags the installer runs with: no wizard, no message boxes, no reboot,
/// close what holds the files it replaces, start Caelza again afterwards
/// (`/RELAUNCH=1` is read by `caelza.iss`).
pub const SETUP_FLAGS: &[&str] = &["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/CLOSEAPPLICATIONS", "/RELAUNCH=1"];
/// How long the helper waits for this process to exit before forcing it.
pub const EXIT_WAIT_SECS: u32 = 60;
/// Between `restarting` showing on the page and the shutdown.
const RESTART_GRACE: Duration = Duration::from_millis(1500);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(20 * 60);

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

// --- the job's state -------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Default)]
pub struct Update {
    pub running: bool,
    pub finished: bool,
    pub ok: bool,
    /// `release`, `download`, `verify`, `install`, `restarting`.
    pub stage: String,
    pub detail: String,
    pub done: u64,
    pub total: u64,
    pub current_version: String,
    pub target_version: Option<String>,
    pub error: Option<String>,
}

static JOB: OnceLock<Mutex<Update>> = OnceLock::new();

fn job() -> &'static Mutex<Update> {
    JOB.get_or_init(|| Mutex::new(Update::default()))
}

fn snapshot() -> Update {
    job().lock().map(|j| j.clone()).unwrap_or_default()
}

fn set_stage(stage: &str, detail: &str) {
    if let Ok(mut j) = job().lock() {
        j.stage = stage.to_string();
        j.detail = detail.to_string();
        j.done = 0;
        j.total = 0;
    }
}

fn progress(done: u64, total: u64) {
    if let Ok(mut j) = job().lock() {
        j.done = done;
        j.total = total;
    }
}

/// The Caelza version this build answers to (the tag's, stamped at release).
pub fn caelza_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

// --- the pure parts ----------------------------------------------------------------------

/// `1.2.3` out of `v1.2.3`, `1.2.3-rc1`, `1.2.3+build`: the numbers to compare.
pub fn version_triplet(v: &str) -> Option<(u64, u64, u64)> {
    let v = v.trim().trim_start_matches(['v', 'V']);
    let core = v.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().unwrap_or("0").parse().ok()?;
    let patch = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor, patch))
}

/// Whether `latest` is a newer release than `current`.
pub fn is_newer(latest: &str, current: &str) -> bool {
    match (version_triplet(latest), version_triplet(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

/// The first field of a `.sha256` file (`<hex>  <name>`), as the release writes it.
pub fn parse_sha256_file(text: &str) -> Option<String> {
    let sum = text.trim_start_matches('\u{feff}').split_whitespace().next()?;
    (sum.len() == 64 && sum.chars().all(|c| c.is_ascii_hexdigit())).then(|| sum.to_ascii_lowercase())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// The GitHub API URL for the release to install: the latest, or one tag.
pub fn release_api_url(version: Option<&str>) -> String {
    match version.map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => format!("https://api.github.com/repos/{REPO}/releases/tags/v{}", v.trim_start_matches('v')),
        None => format!("https://api.github.com/repos/{REPO}/releases/latest"),
    }
}

/// Only this repo's own release downloads are fetched, whatever the API says.
pub fn is_our_download(url: &str) -> bool {
    let prefix = format!("https://github.com/{REPO}/releases/download/").to_ascii_lowercase();
    url.to_ascii_lowercase().starts_with(&prefix) && !url.contains("..")
}

/// What the release offers for this update.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pick {
    pub version: String,
    pub setup_url: String,
    pub sum_url: String,
}

/// The installer and its sum out of a release (GitHub API JSON).
pub fn pick_setup(release: &Value) -> Result<Pick, String> {
    let tag = release.get("tag_name").and_then(Value::as_str).unwrap_or_default();
    let version = tag.trim().trim_start_matches('v').to_string();
    if version_triplet(&version).is_none() {
        return Err(format!("the release's tag ({tag:?}) is not a version"));
    }
    let assets = release.get("assets").and_then(Value::as_array).cloned().unwrap_or_default();
    let url_of = |name: &str| {
        assets.iter().find_map(|a| {
            (a.get("name")?.as_str()? == name)
                .then(|| a.get("browser_download_url").and_then(Value::as_str).map(str::to_string))
                .flatten()
        })
    };
    let setup_url = url_of(SETUP_ASSET).ok_or_else(|| format!("release v{version} has no {SETUP_ASSET}"))?;
    let sum_url = url_of(SETUP_SUM_ASSET)
        .ok_or_else(|| format!("release v{version} has no {SETUP_SUM_ASSET}; not installing an installer that cannot be checked"))?;
    for url in [&setup_url, &sum_url] {
        if !is_our_download(url) {
            return Err(format!("refusing a download from outside {REPO}'s releases: {url}"));
        }
    }
    Ok(Pick { version, setup_url, sum_url })
}

/// The release page every fallback points at.
pub fn release_page() -> String {
    format!("https://github.com/{REPO}/releases/latest")
}

/// Where this gateway runs, beyond the OS: what decides how it updates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// Started by the Android app (`CAELZA_APP=android`): the app updates itself and the Runtime.
    PhoneApp,
    /// Termux on a phone (`$PREFIX` under `com.termux`).
    Termux,
    /// Anywhere else: a PC, a hub, a Raspberry Pi.
    Plain,
}

/// Which updater runs the button: `installer` (this gateway, Windows), `app`
/// (the Android app's shell), or `""` (none here: plain words and the link).
pub fn via_here(os: &str, has_uninstaller: bool, place: Place) -> &'static str {
    match (os, place) {
        ("windows", _) if has_uninstaller => "installer",
        (_, Place::PhoneApp) => "app",
        _ => "",
    }
}

/// Whether this gateway runs the update itself, and the plain words to show
/// when it does not. `has_uninstaller` says an Inno Setup uninstaller
/// (`unins000.exe`) sits beside it, i.e. Caelza-Setup.exe put it there (the
/// zip and `windows-install.ps1` leave none).
pub fn supported_here(os: &str, has_uninstaller: bool, place: Place) -> (bool, String) {
    match (os, place) {
        ("windows", _) if has_uninstaller => (true, String::new()),
        ("windows", _) => (
            false,
            "This copy of Caelza was not installed with Caelza-Setup.exe, so it cannot update itself. Download Caelza-Setup.exe from the release page and run it once; after that, Update now works.".to_string(),
        ),
        (_, Place::PhoneApp) => (
            false,
            "The Caelza app updates itself: tap Update now in the app. If you opened this page in a browser, open the Caelza app instead.".to_string(),
        ),
        (_, Place::Termux) => (
            false,
            "In Termux, update by running the same install line again (it is on the release page). Your agents, settings and memory stay as they are.".to_string(),
        ),
        ("macos", _) => (
            false,
            "On a Mac, download the new version from the release page and put it in place of the old one. Your agents, settings and memory stay as they are.".to_string(),
        ),
        _ => (
            false,
            "On this computer, download the new version from the release page and put it in place of the old one (or run the install line again). Your agents, settings and memory stay as they are.".to_string(),
        ),
    }
}

/// Where this process runs, from its environment.
pub fn place_from(app: Option<&str>, prefix: Option<&str>) -> Place {
    if app.is_some_and(|a| a.trim().eq_ignore_ascii_case("android")) {
        Place::PhoneApp
    } else if prefix.is_some_and(|p| p.contains("/com.termux/")) {
        Place::Termux
    } else {
        Place::Plain
    }
}

fn place() -> Place {
    place_from(std::env::var("CAELZA_APP").ok().as_deref(), std::env::var("PREFIX").ok().as_deref())
}

fn has_uninstaller(dir: &Path) -> bool {
    std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(Result::ok).any(|e| {
                let n = e.file_name().to_string_lossy().to_ascii_lowercase();
                n.starts_with("unins") && n.ends_with(".exe")
            })
        })
        .unwrap_or(false)
}

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf))
}

fn uninstaller_here() -> bool {
    exe_dir().is_some_and(|d| has_uninstaller(&d))
}

/// This process's answer.
pub fn supported() -> (bool, String) {
    supported_here(std::env::consts::OS, uninstaller_here(), place())
}

/// The helper's log, beside the installer.
pub const SETUP_LOG: &str = "install.log";
/// The folder Caelza runs from, handed to the helper in its environment.
pub const APP_ENV: &str = "CAELZA_APP";

/// The helper that waits for Caelza (`pid`) to exit, forces it after
/// [`EXIT_WAIT_SECS`], then runs the installer. `ping` is the sleep: the
/// helper runs without a console input, where `timeout` refuses to wait.
///
/// The script holds no path. `cmd.exe` reads a batch file in the console's
/// code page, so a folder like `C:\Users\José\AppData\Local\Temp` written
/// into it would not be found; the helper changes to its own folder (`%~dp0`,
/// which `cmd` takes from the command line) and names the installer and its
/// log beside it. The install folder comes in [`APP_ENV`] for the same reason.
///
/// When the installer does not finish (it ends with an error code), nothing
/// was going to start Caelza again: the helper starts the Caelza that is still
/// installed, so a failed update leaves the old version running, not none.
pub fn helper_script(pid: u32) -> String {
    let flags = SETUP_FLAGS.join(" ");
    [
        "@echo off".to_string(),
        "rem Caelza Update now: wait for Caelza to close, then run the new installer silently.".to_string(),
        "cd /d \"%~dp0\"".to_string(),
        "set /a n=0".to_string(),
        ":wait".to_string(),
        format!("tasklist /FI \"PID eq {pid}\" /NH 2>nul | find \" {pid} \" >nul || goto run"),
        "set /a n+=1".to_string(),
        format!("if %n% geq {EXIT_WAIT_SECS} (taskkill /PID {pid} /F >nul 2>&1 & ping -n 3 127.0.0.1 >nul & goto run)"),
        "ping -n 2 127.0.0.1 >nul".to_string(),
        "goto wait".to_string(),
        ":run".to_string(),
        format!("\"{SETUP_ASSET}\" {flags} /LOG=\"{SETUP_LOG}\""),
        "if not errorlevel 1 goto :eof".to_string(),
        "rem The installer did not finish: start the Caelza that is still installed.".to_string(),
        format!("if not defined {APP_ENV} goto :eof"),
        format!("if exist \"%{APP_ENV}%\\caelza-launch.cmd\" start \"Caelza\" /min cmd /c \"\"%{APP_ENV}%\\caelza-launch.cmd\" /updated\""),
    ]
    .join("\r\n")
        + "\r\n"
}

// --- fetching ----------------------------------------------------------------------------

/// The network, so the tests can stand in for it.
pub trait Fetch: Sync {
    /// A small text body (the release JSON, the `.sha256`).
    fn text(&self, url: &str) -> impl Future<Output = Result<String, String>> + Send;
    /// A file to `dest`; answers its sha256.
    fn file(&self, url: &str, dest: &Path) -> impl Future<Output = Result<String, String>> + Send;
}

struct Net;

impl Fetch for Net {
    async fn text(&self, url: &str) -> Result<String, String> {
        let response = caelza_config::schema::build_runtime_proxy_client("update")
            .get(url)
            .header("user-agent", "caelza-updater")
            .header("accept", "application/vnd.github+json, text/plain, */*")
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|e| format!("could not reach {url}: {e}"))?;
        let status = response.status();
        if !status.is_success() {
            return Err(format!("{url} answered {status}"));
        }
        response.text().await.map_err(|e| format!("reading {url}: {e}"))
    }

    async fn file(&self, url: &str, dest: &Path) -> Result<String, String> {
        let mut response = caelza_config::schema::build_runtime_proxy_client("update")
            .get(url)
            .header("user-agent", "caelza-updater")
            .header("accept", "application/octet-stream")
            .timeout(DOWNLOAD_TIMEOUT)
            .send()
            .await
            .map_err(|e| format!("could not reach {url}: {e}"))?;
        let status = response.status();
        if !status.is_success() {
            return Err(format!("{url} answered {status}"));
        }
        let total = response.content_length().unwrap_or(0);
        let mut file = std::fs::File::create(dest).map_err(|e| format!("creating {}: {e}", dest.display()))?;
        let mut hasher = Sha256::new();
        let mut done = 0u64;
        while let Some(bytes) = response.chunk().await.map_err(|e| format!("the download stopped: {e}"))? {
            file.write_all(&bytes).map_err(|e| format!("writing {}: {e}", dest.display()))?;
            hasher.update(&bytes);
            done += bytes.len() as u64;
            progress(done, total.max(done));
        }
        file.flush().map_err(|e| e.to_string())?;
        Ok(hex::encode(hasher.finalize()))
    }
}

/// Steps 1-3: the release, the download, the check. Answers the verified
/// installer's path and the version it installs. `report(stage, detail)`
/// tells the page where it is.
pub async fn prepare<F: Fetch>(
    fetch: &F,
    wanted: Option<&str>,
    current: &str,
    dir: &Path,
    report: &(dyn Fn(&str, &str) + Sync),
) -> Result<(PathBuf, String), String> {
    report("release", "looking up the newest release");
    let api = release_api_url(wanted);
    let release: Value = serde_json::from_str(&fetch.text(&api).await?).map_err(|e| format!("the release list could not be read: {e}"))?;
    let pick = pick_setup(&release)?;
    if !is_newer(&pick.version, current) {
        return Err(format!("Caelza {current} is already up to date (the release is v{})", pick.version));
    }

    report("download", &format!("downloading Caelza-Setup.exe for v{}", pick.version));
    let work = dir.join(&pick.version);
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).map_err(|e| format!("creating {}: {e}", work.display()))?;
    let setup = work.join(SETUP_ASSET);
    let got = fetch.file(&pick.setup_url, &setup).await?;

    report("verify", "checking the download against the release's sha256");
    let sum_text = fetch.text(&pick.sum_url).await?;
    let want = parse_sha256_file(&sum_text).ok_or_else(|| format!("{SETUP_SUM_ASSET} holds no sha256"))?;
    if got != want {
        let _ = std::fs::remove_file(&setup);
        return Err(format!("the download does not match the release's checksum (expected {want}, got {got}); it was deleted and nothing was installed"));
    }
    Ok((setup, pick.version))
}

/// Step 4: the helper started detached and hidden, so it outlives this process.
#[cfg(windows)]
fn launch_helper(setup: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    let dir = setup.parent().ok_or("the installer has no folder")?;
    let script = dir.join("run-update.cmd");
    std::fs::write(&script, helper_script(std::process::id())).map_err(|e| format!("writing {}: {e}", script.display()))?;
    let app = exe_dir();
    let spawn = |flags: u32| {
        let mut cmd = std::process::Command::new("cmd.exe");
        if let Some(app) = &app {
            cmd.env(APP_ENV, app);
        }
        cmd.arg("/d")
            .arg("/c")
            .arg(&script)
            .current_dir(dir)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .creation_flags(flags)
            .spawn()
    };
    // Out of this process's job when the job allows it, else as a plain child.
    spawn(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB)
        .or_else(|_| spawn(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW))
        .map(|_| ())
        .map_err(|e| format!("could not start the installer: {e}"))
}

#[cfg(not(windows))]
fn launch_helper(_setup: &Path) -> Result<(), String> {
    Err("Update now runs the Windows installer; this is not Windows".to_string())
}

/// Step 5: the daemon's graceful teardown, as upstream's upgrade does it.
fn shut_down(state: &AppState) {
    if state.reload_tx.is_none() {
        // A bare `caelza gateway`: its own shutdown watch.
        let _ = state.shutdown_tx.send(true);
    } else {
        caelza_runtime::restart::request_shutdown();
    }
}

async fn run_update(state: AppState, wanted: Option<String>) -> Result<(), String> {
    let dir = std::env::temp_dir().join("caelza-update");
    let (setup, version) = prepare(&Net, wanted.as_deref(), caelza_version(), &dir, &|s, d| set_stage(s, d)).await?;
    if let Ok(mut j) = job().lock() {
        j.target_version = Some(version.clone());
    }
    set_stage("install", &format!("starting the installer for v{version}"));
    launch_helper(&setup)?;
    set_stage("restarting", "Caelza closes now; the installer updates it and starts it again");
    if let Ok(mut j) = job().lock() {
        j.ok = true;
    }
    tokio::time::sleep(RESTART_GRACE).await;
    shut_down(&state);
    Ok(())
}

// --- the routes -----------------------------------------------------------------------

fn report() -> Value {
    let (ok, reason) = supported();
    let mut v = serde_json::to_value(snapshot()).unwrap_or_else(|_| json!({}));
    if let Some(obj) = v.as_object_mut() {
        obj.insert("supported".into(), json!(ok));
        obj.insert("reason".into(), json!(reason));
        obj.insert("via".into(), json!(via_here(std::env::consts::OS, uninstaller_here(), place())));
        obj.insert("release_url".into(), json!(release_page()));
        obj.insert("current_version".into(), json!(caelza_version()));
    }
    v
}

/// GET /api/update
pub async fn handle_update_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    Json(report()).into_response()
}

/// POST /api/update `{version?}`
pub async fn handle_update_post(State(state): State<AppState>, headers: HeaderMap, body: axum::body::Bytes) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let (ok, reason) = supported();
    if !ok {
        return error_response(StatusCode::NOT_IMPLEMENTED, reason);
    }
    let wanted = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|v| v.get("version").and_then(Value::as_str).map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty());
    {
        let Ok(mut j) = job().lock() else {
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, "the update state is poisoned; restart Caelza");
        };
        if j.running {
            return error_response(StatusCode::CONFLICT, "an update is already running");
        }
        *j = Update {
            running: true,
            stage: "release".into(),
            detail: "starting".into(),
            current_version: caelza_version().to_string(),
            target_version: wanted.clone(),
            ..Update::default()
        };
    }
    let st = state.clone();
    tokio::spawn(async move {
        let result = run_update(st, wanted).await;
        if let Ok(mut j) = job().lock() {
            j.finished = true;
            match result {
                // Still `running` until this process exits: the page waits for the new version.
                Ok(()) => {}
                Err(e) => {
                    j.running = false;
                    j.ok = false;
                    j.error = Some(e);
                }
            }
        }
    });
    Json(report()).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    const SETUP_URL: &str = "https://github.com/Enlightened-Republic/Caelza/releases/download/v0.9.0/Caelza-Setup.exe";
    const SUM_URL: &str = "https://github.com/Enlightened-Republic/Caelza/releases/download/v0.9.0/Caelza-Setup.exe.sha256";

    fn release(tag: &str, setup: &str, sum: Option<&str>) -> Value {
        let mut assets = vec![
            json!({"name": "caelza-0.9.0-x86_64-pc-windows-msvc.zip", "browser_download_url": "https://github.com/Enlightened-Republic/Caelza/releases/download/v0.9.0/caelza-0.9.0-x86_64-pc-windows-msvc.zip"}),
            json!({"name": SETUP_ASSET, "browser_download_url": setup}),
        ];
        if let Some(sum) = sum {
            assets.push(json!({"name": SETUP_SUM_ASSET, "browser_download_url": sum}));
        }
        json!({"tag_name": tag, "assets": assets})
    }

    /// The network as a map: text bodies by URL, and file bodies by URL.
    struct Fake {
        texts: HashMap<String, String>,
        files: HashMap<String, Vec<u8>>,
    }

    impl Fetch for Fake {
        async fn text(&self, url: &str) -> Result<String, String> {
            self.texts.get(url).cloned().ok_or_else(|| format!("{url} answered 404 Not Found"))
        }
        async fn file(&self, url: &str, dest: &Path) -> Result<String, String> {
            let bytes = self.files.get(url).ok_or_else(|| format!("{url} answered 404 Not Found"))?;
            std::fs::write(dest, bytes).map_err(|e| e.to_string())?;
            Ok(sha256_hex(bytes))
        }
    }

    fn fake(release_json: Value, installer: &[u8], sum_text: &str) -> Fake {
        let mut texts = HashMap::new();
        texts.insert(release_api_url(None), release_json.to_string());
        texts.insert(SUM_URL.to_string(), sum_text.to_string());
        let mut files = HashMap::new();
        files.insert(SETUP_URL.to_string(), installer.to_vec());
        Fake { texts, files }
    }

    #[tokio::test]
    async fn a_verified_installer_is_downloaded_and_its_stages_reported() {
        let bytes = b"MZ pretend installer";
        let sum = format!("{}  Caelza-Setup.exe\r\n", sha256_hex(bytes));
        let net = fake(release("v0.9.0", SETUP_URL, Some(SUM_URL)), bytes, &sum);
        let dir = tempfile::tempdir().unwrap();
        let seen = Mutex::new(Vec::<String>::new());
        let (path, version) = prepare(&net, None, "0.8.2", dir.path(), &|s, _| seen.lock().unwrap().push(s.to_string())).await.unwrap();
        assert_eq!(version, "0.9.0");
        assert_eq!(path, dir.path().join("0.9.0").join(SETUP_ASSET));
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert_eq!(*seen.lock().unwrap(), vec!["release", "download", "verify"]);
    }

    #[tokio::test]
    async fn a_checksum_mismatch_deletes_the_download_and_stops() {
        let net = fake(release("v0.9.0", SETUP_URL, Some(SUM_URL)), b"tampered", &format!("{}  Caelza-Setup.exe", "a".repeat(64)));
        let dir = tempfile::tempdir().unwrap();
        let err = prepare(&net, None, "0.8.2", dir.path(), &|_, _| {}).await.unwrap_err();
        assert!(err.contains("does not match"), "{err}");
        assert!(!dir.path().join("0.9.0").join(SETUP_ASSET).exists());
    }

    #[tokio::test]
    async fn no_sum_no_install_and_nothing_downloaded() {
        let net = fake(release("v0.9.0", SETUP_URL, None), b"x", "");
        let dir = tempfile::tempdir().unwrap();
        let err = prepare(&net, None, "0.8.2", dir.path(), &|_, _| {}).await.unwrap_err();
        assert!(err.contains(SETUP_SUM_ASSET), "{err}");
        assert!(!dir.path().join("0.9.0").exists());
    }

    #[tokio::test]
    async fn an_up_to_date_install_downloads_nothing() {
        let net = fake(release("v0.8.2", SETUP_URL, Some(SUM_URL)), b"x", "");
        let dir = tempfile::tempdir().unwrap();
        let err = prepare(&net, None, "0.8.2", dir.path(), &|_, _| {}).await.unwrap_err();
        assert!(err.contains("already up to date"), "{err}");
        assert!(!dir.path().join("0.8.2").exists());
    }

    #[tokio::test]
    async fn a_named_version_reads_that_tag() {
        let bytes = b"MZ";
        let mut net = fake(release("v0.9.0", SETUP_URL, Some(SUM_URL)), bytes, &sha256_hex(bytes));
        let latest = net.texts.remove(&release_api_url(None)).unwrap();
        net.texts.insert(release_api_url(Some("v0.9.0")), latest);
        let dir = tempfile::tempdir().unwrap();
        let (_, version) = prepare(&net, Some("0.9.0"), "0.8.2", dir.path(), &|_, _| {}).await.unwrap();
        assert_eq!(version, "0.9.0");
        assert!(release_api_url(Some("v0.9.0")).ends_with("/releases/tags/v0.9.0"));
        assert!(release_api_url(Some(" ")).ends_with("/releases/latest"));
    }

    #[test]
    fn only_this_repos_release_downloads_are_taken() {
        assert!(is_our_download(SETUP_URL));
        assert!(is_our_download(&SETUP_URL.replace("Enlightened-Republic/Caelza", "enlightened-republic/caelza")));
        assert!(!is_our_download("https://github.com/someone/Caelza/releases/download/v0.9.0/Caelza-Setup.exe"));
        assert!(!is_our_download("http://github.com/Enlightened-Republic/Caelza/releases/download/v0.9.0/Caelza-Setup.exe"));
        assert!(!is_our_download("https://github.com/Enlightened-Republic/Caelza/releases/download/../../x/Caelza-Setup.exe"));
        let elsewhere = release("v0.9.0", "https://evil.example/Caelza-Setup.exe", Some(SUM_URL));
        assert!(pick_setup(&elsewhere).unwrap_err().contains("refusing"));
        assert!(pick_setup(&release("nightly", SETUP_URL, Some(SUM_URL))).is_err());
    }

    #[test]
    fn versions_compare_by_their_numbers() {
        assert!(is_newer("v0.9.0", "0.8.2"));
        assert!(is_newer("0.8.10", "0.8.9"));
        assert!(is_newer("1.0.0", "0.99.99"));
        assert!(!is_newer("0.8.2", "0.8.2"));
        assert!(!is_newer("0.8.1", "0.8.2"));
        assert!(!is_newer("0.8.2-rc1", "0.8.2"));
        assert!(!is_newer("garbage", "0.8.2"));
        assert_eq!(version_triplet("v1.2"), Some((1, 2, 0)));
        assert_eq!(version_triplet("0.8.2+upstream.c473221313"), Some((0, 8, 2)));
    }

    #[test]
    fn sums_are_read_the_way_release_yml_writes_them() {
        let h = "AB".repeat(32);
        assert_eq!(parse_sha256_file(&format!("{h}  Caelza-Setup.exe\r\n")), Some(h.to_ascii_lowercase()));
        assert_eq!(parse_sha256_file(&format!("\u{feff}{h}  Caelza-Setup.exe")), Some(h.to_ascii_lowercase()));
        assert_eq!(parse_sha256_file("nope"), None);
        assert_eq!(parse_sha256_file(""), None);
    }

    #[test]
    fn only_a_setup_install_on_windows_updates_itself() {
        assert_eq!(supported_here("windows", true, Place::Plain), (true, String::new()));
        let (zip, why) = supported_here("windows", false, Place::Plain);
        assert!(!zip && why.contains("Caelza-Setup.exe"));
        for (os, place) in [("linux", Place::Plain), ("macos", Place::Plain), ("android", Place::Termux), ("android", Place::PhoneApp)] {
            let (ok, why) = supported_here(os, true, place);
            assert!(!ok && !why.is_empty(), "{os}");
            // Plain words only: never upstream's "Self-upgrade is disabled on this gateway".
            assert!(!why.to_ascii_lowercase().contains("self-upgrade"), "{why}");
            assert!(!why.contains('`'), "{why}");
        }
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_uninstaller(dir.path()));
        std::fs::write(dir.path().join("unins000.exe"), b"").unwrap();
        assert!(has_uninstaller(dir.path()));
    }

    #[test]
    fn the_phone_app_runs_the_button_and_everyone_else_gets_words_and_the_link() {
        assert_eq!(via_here("windows", true, Place::Plain), "installer");
        assert_eq!(via_here("android", false, Place::PhoneApp), "app");
        assert_eq!(via_here("android", false, Place::Termux), "");
        assert_eq!(via_here("linux", false, Place::Plain), "");
        assert_eq!(via_here("windows", false, Place::Plain), "");
        assert!(supported_here("android", false, Place::PhoneApp).1.contains("Update now in the app"));
        assert!(supported_here("android", false, Place::Termux).1.contains("install line"));
        assert!(supported_here("macos", false, Place::Plain).1.contains("release page"));
        assert_eq!(release_page(), "https://github.com/Enlightened-Republic/Caelza/releases/latest");
    }

    #[test]
    fn the_place_comes_from_the_environment() {
        assert_eq!(place_from(Some("android"), None), Place::PhoneApp);
        assert_eq!(place_from(Some(" Android "), Some("/data/data/com.termux/files/usr")), Place::PhoneApp);
        assert_eq!(place_from(None, Some("/data/data/com.termux/files/usr")), Place::Termux);
        assert_eq!(place_from(Some(""), Some("/usr/local")), Place::Plain);
        assert_eq!(place_from(None, None), Place::Plain);
    }

    #[test]
    fn the_helper_waits_for_caelza_then_runs_the_installer_silently() {
        let s = helper_script(4242);
        assert!(s.contains("tasklist /FI \"PID eq 4242\""));
        assert!(s.contains("taskkill /PID 4242 /F"));
        assert!(s.contains(&format!("geq {EXIT_WAIT_SECS}")));
        assert!(!s.contains("timeout "), "timeout refuses to run without console input");
        let run = s.lines().find(|l| l.starts_with("\"Caelza-Setup.exe\"")).expect("the installer's line");
        assert!(run.starts_with("\"Caelza-Setup.exe\" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART"), "{run}");
        assert!(run.contains("/RELAUNCH=1") && run.contains("/LOG=\"install.log\""));
        // The wait comes before the run: the installer never starts while Caelza holds its files.
        assert!(s.find(":wait").unwrap() < s.find(":run").unwrap());
        assert!(s.contains("\r\n"));
    }

    #[test]
    fn the_helper_holds_no_path_and_brings_the_old_caelza_back_when_the_installer_fails() {
        let s = helper_script(4242);
        // cmd.exe reads the script in the console's code page: a path written into it breaks on a name like José.
        assert!(s.is_ascii());
        assert!(!s.contains(":\\"), "no drive path in the script: {s}");
        assert!(s.find("cd /d \"%~dp0\"").unwrap() < s.find(":wait").unwrap());
        let after = &s[s.find("\"Caelza-Setup.exe\"").unwrap()..];
        assert!(after.contains("if not errorlevel 1 goto :eof"));
        assert!(after.contains("%CAELZA_APP%\\caelza-launch.cmd\" /updated"));
    }
}
