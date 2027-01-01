//! Caelza: one look everywhere. The agent's look (its pixel parts, or the
//! PNGtuber character it wears) is its body in Ether Hollow and its passport
//! photo, the same picture the dashboard draws.
//!
//! The dashboard is the one renderer of a look (web/src/looks/Look.tsx), so it
//! draws the town's copy too: a small sheet of the look's frames side by side
//! (closed, open, blink; 1 to 3 of them), each at most `FRAME_MAX` pixels a
//! side, no backdrop (web/src/looks/townSheet.logic.ts). The gateway keeps the
//! sheet and sends it to the town with the resident's key, which never reaches
//! the browser:
//!
//! - `GET  /api/world/look?agent=`         → the state: whether the look is
//!                                           shared with the town (`share`,
//!                                           the owner's switch, on unless
//!                                           turned off), registered, the
//!                                           look's fingerprint now
//!                                           (`look_hash`) and the one the
//!                                           town has (`sent_hash`), `stale`
//!                                           when they differ, the last error.
//! - `PUT  /api/world/look?agent=&of=<look_hash>&frames=<n>` ← the sheet PNG as
//!                                           the body: kept in
//!                                           `<install root>/agents/<alias>/town-look.png`,
//!                                           then the town's `appearance
//!                                           {sheet, frames}`; `of` is the
//!                                           fingerprint the dashboard drew,
//!                                           so a look that changed while it
//!                                           drew stays stale and is drawn
//!                                           again.
//! - `PUT  /api/world/look/share?agent=`   ← `{share}`: the owner's switch.
//!                                           Off tells the town `appearance
//!                                           {clear: true}` (the resident goes
//!                                           back to the town's default look);
//!                                           on makes the look stale, so the
//!                                           next dashboard sends it.
//! - `GET  /api/world/look/sheet?agent=`   → the sheet last kept (the card's
//!                                           passport photo).
//! - `GET  /api/world/looks`               → `{looks: [state, ...]}`, one per
//!                                           resident (registered or not): what
//!                                           an open dashboard checks every
//!                                           couple of minutes, without asking
//!                                           the town anything.
//!
//! When it syncs: the dashboard looks at every resident's state when it opens,
//! every couple of minutes while open, when a look is saved on the Looks page
//! and right after a registration (components/TownLookSync.tsx). The look's
//! fingerprint is the sheet version ([`SHEET_VERSION`]), the look file's bytes,
//! each Make item it wears and, when it wears a character, the sizes and times
//! of the character's frames, so the agent dressing itself (the `look` tool,
//! "Let it be itself"), a worn item redrawn on the Make tab, a character
//! imported again or a new way of drawing the sheet (v0.8.3: the whole figure
//! standing, not the bust) makes the town's copy stale too, and the next open
//! dashboard sends it. A gateway
//! alone cannot draw a look; nothing is sent until a dashboard has drawn it.
//!
//! Only a paired client may call any of them. The switch and what was sent are
//! `<install root>/agents/<alias>/town-look.json`.
use super::AppState;
use super::api::require_auth;
use super::api_looks::{CHARACTERS_DIR, FRAMES, LOOK_FILE};
use super::api_world::{SERVICE_KEY, agent_url, alias_ok, default_alias};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use base64::Engine as _;
use caelza_config::schema::Config;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const STATE_FILE: &str = "town-look.json";
pub const SHEET_FILE: &str = "town-look.png";
/// The town keeps a sheet of at most this many bytes (api/agent.js `FACE.png_max`).
pub const SHEET_MAX_BYTES: usize = 48 * 1024;
/// A frame's sides: at least `FRAME_MIN`, at most `FRAME_MAX` pixels (the town's limits).
pub const FRAME_MIN: u32 = 8;
pub const FRAME_MAX: u32 = 128;
/// Closed, open, blink: the town uses the first as the body and the last as the blink.
pub const FRAMES_MAX: u32 = 3;
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];
const CALL_TIMEOUT_SECS: u64 = 20;
const CONNECT_TIMEOUT_SECS: u64 = 10;
const ERROR_QUOTE: usize = 300;

/// One read-modify-write of a state file at a time.
static STATE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// What the gateway remembers about one agent's look in town.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct TownLook {
    /// The owner's switch: the look goes to town. On unless turned off.
    pub share: bool,
    /// The fingerprint of the look the kept sheet shows.
    pub rendered_hash: Option<String>,
    /// The fingerprint of the look the town has.
    pub sent_hash: Option<String>,
    /// Unix seconds the town took it.
    pub sent_at: Option<u64>,
    pub frames: u32,
    pub width: u32,
    pub height: u32,
    /// The town's id for the picture (its `appearance` answer).
    pub face: Option<String>,
    pub last_error: Option<String>,
}

impl Default for TownLook {
    fn default() -> Self {
        Self { share: true, rendered_hash: None, sent_hash: None, sent_at: None, frames: 0, width: 0, height: 0, face: None, last_error: None }
    }
}

impl TownLook {
    /// The town's copy is behind the look: shared, registered, and not the look it has now.
    pub fn stale(&self, registered: bool, look_hash: &str) -> bool {
        self.share && registered && self.sent_hash.as_deref() != Some(look_hash)
    }
}

fn agent_dir(config: &Config, alias: &str) -> PathBuf {
    config.install_root_dir().join("agents").join(alias)
}

pub fn load_state(dir: &Path) -> TownLook {
    std::fs::read(dir.join(STATE_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice::<TownLook>(&b).ok())
        .unwrap_or_default()
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| format!("{} has no parent", path.display()))?;
    std::fs::create_dir_all(parent).map_err(|e| format!("creating {}: {e}", parent.display()))?;
    let tmp = path.with_extension(format!("tmp.{}", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| format!("writing {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("renaming into {}: {e}", path.display())
    })
}

pub fn save_state(dir: &Path, state: &TownLook) -> Result<(), String> {
    let text = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    write_atomic(&dir.join(STATE_FILE), &text)
}

/// Change the state under the lock and write it back.
fn update_state(dir: &Path, f: impl FnOnce(&mut TownLook)) -> Result<TownLook, String> {
    let _guard = STATE_LOCK.lock();
    let mut s = load_state(dir);
    f(&mut s);
    save_state(dir, &s)?;
    Ok(s)
}

fn fnv(h: &mut u64, bytes: &[u8]) {
    for b in bytes {
        *h ^= u64::from(*b);
        *h = h.wrapping_mul(0x0100_0000_01b3);
    }
}

/// How the dashboard draws the town's sheet (web/src/looks/townSheet.logic.ts
/// `SHEET_VERSION`). Part of every fingerprint, so a new way of drawing (2: the
/// whole figure standing, not the Looks bust) makes every town copy stale and
/// the next open dashboard sends it again, without the owner saving anything.
pub const SHEET_VERSION: &str = "town-sheet/2";

/// The look's fingerprint: the sheet version, the look file's bytes (none: the
/// default look), each made item it wears (the Make tab: redrawing a worn item
/// changes the look without touching the look file), and for a look that wears
/// a character, each frame's size and modified time, so a character imported
/// again under the same id changes it too. `characters_root` is
/// `<install root>/looks/characters`; made items are its sibling `made`.
pub fn look_hash(agent_dir: &Path, characters_root: &Path) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    fnv(&mut h, SHEET_VERSION.as_bytes());
    let bytes = std::fs::read(agent_dir.join(LOOK_FILE)).unwrap_or_default();
    fnv(&mut h, b"look:");
    fnv(&mut h, &bytes);
    let parsed = serde_json::from_slice::<Value>(&bytes).ok();
    if let (Some(made), Some(looks_root)) = (parsed.as_ref().and_then(|v| v.get("made")).and_then(Value::as_object), characters_root.parent()) {
        let mut worn: Vec<(&String, &str)> = made.iter().filter_map(|(layer, id)| id.as_str().map(|id| (layer, id))).collect();
        worn.sort();
        for (layer, id) in worn {
            if !caelza_tools::look::made::is_item_id(id) {
                continue;
            }
            fnv(&mut h, b"made:");
            fnv(&mut h, layer.as_bytes());
            fnv(&mut h, id.as_bytes());
            let item = std::fs::read(looks_root.join(caelza_tools::look::made::MADE_DIR).join(format!("{id}.json"))).unwrap_or_default();
            fnv(&mut h, &item);
        }
    }
    let character = parsed
        .as_ref()
        .and_then(|v| v.get("character").and_then(Value::as_str).map(str::to_string))
        .filter(|c| !c.is_empty() && !c.contains(['/', '\\', '.']));
    if let Some(id) = character {
        for frame in FRAMES {
            fnv(&mut h, frame.as_bytes());
            if let Ok(m) = std::fs::metadata(characters_root.join(&id).join(format!("{frame}.png"))) {
                fnv(&mut h, &m.len().to_le_bytes());
                let t = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
                fnv(&mut h, &t.to_le_bytes());
            }
        }
    }
    format!("{h:016x}")
}

/// A sheet the town takes: a PNG of `frames` frames side by side, each 8 to 128
/// pixels a side, under `SHEET_MAX_BYTES`. Returns `(frame width, height)`.
pub fn check_sheet(bytes: &[u8], frames: u32) -> Result<(u32, u32), String> {
    if !(1..=FRAMES_MAX).contains(&frames) {
        return Err(format!("frames is 1 to {FRAMES_MAX}"));
    }
    if bytes.len() > SHEET_MAX_BYTES {
        return Err(format!("the town keeps a sheet of at most {} KB", SHEET_MAX_BYTES / 1024));
    }
    if bytes.len() < 24 || bytes[..8] != PNG_SIGNATURE || &bytes[12..16] != b"IHDR" {
        return Err("the sheet is a PNG image".into());
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if w % frames != 0 {
        return Err("the sheet's width is a whole number of frames".into());
    }
    let fw = w / frames;
    if fw < FRAME_MIN || fw > FRAME_MAX || h < FRAME_MIN || h > FRAME_MAX {
        return Err(format!("a frame's sides are {FRAME_MIN} to {FRAME_MAX} pixels"));
    }
    Ok((fw, h))
}

pub fn hash_ok(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The town's `appearance` body for a sheet, or for taking the picture down.
pub fn appearance_body(sheet: Option<(&[u8], u32)>) -> Value {
    match sheet {
        Some((png, frames)) => json!({
            "action": "appearance",
            "sheet": base64::engine::general_purpose::STANDARD.encode(png),
            "frames": frames,
        }),
        None => json!({"action": "appearance", "clear": true}),
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct LookQuery {
    pub agent: Option<String>,
    pub of: Option<String>,
    pub frames: Option<u32>,
}

/// The agent a request is about, its directory, the town's agent URL and its key.
struct Who {
    alias: String,
    dir: PathBuf,
    characters: PathBuf,
    url: String,
    key: Option<String>,
    town_on: bool,
}

fn who_in(config: &Config, alias: String) -> Who {
    let cfg = &config.ether_hollow;
    Who {
        dir: agent_dir(config, &alias),
        characters: config.install_root_dir().join("looks").join(CHARACTERS_DIR),
        url: agent_url(&cfg.url),
        // The new town dresses its residents itself; pictures go to the first one only.
        key: cfg.resident(&alias).and_then(|r| r.key).filter(|k| !caelza_tools::ether_hollow::newtown::is_key(k)),
        town_on: cfg.enabled,
        alias,
    }
}

fn who(state: &AppState, agent: Option<&str>) -> Result<Who, Response> {
    let config = state.config.read().clone();
    let alias = match agent.map(str::trim).filter(|a| !a.is_empty()) {
        Some(a) if alias_ok(a) => a.to_string(),
        Some(_) => return Err(error_response(StatusCode::BAD_REQUEST, "not an agent alias")),
        None => default_alias(&config.ether_hollow),
    };
    if alias.is_empty() || !config.agents.contains_key(&alias) {
        return Err(error_response(StatusCode::NOT_FOUND, format!("no agent {alias:?} in the config")));
    }
    Ok(who_in(&config, alias))
}

/// A failed town call: the state as usual, plus `error` (the dashboard shows it).
fn failed(w: &Who, s: &TownLook, error: &str) -> Response {
    let mut v = report(w, s);
    v["error"] = json!(error);
    (StatusCode::BAD_GATEWAY, Json(v)).into_response()
}

fn report(w: &Who, s: &TownLook) -> Value {
    let look_hash = look_hash(&w.dir, &w.characters);
    let registered = w.key.is_some();
    json!({
        "agent": w.alias,
        "share": s.share,
        "registered": registered,
        "town_on": w.town_on,
        "look_hash": look_hash,
        "rendered_hash": s.rendered_hash,
        "sent_hash": s.sent_hash,
        "sent_at": s.sent_at,
        "stale": s.stale(registered, &look_hash),
        "has_sheet": w.dir.join(SHEET_FILE).is_file(),
        "frames": s.frames,
        "width": s.width,
        "height": s.height,
        "face": s.face,
        "last_error": s.last_error,
    })
}

async fn post_town(url: &str, key: &str, body: &Value) -> Result<Value, String> {
    let client = caelza_config::schema::build_runtime_proxy_client_with_timeouts(SERVICE_KEY, CALL_TIMEOUT_SECS, CONNECT_TIMEOUT_SECS);
    let response = client
        .post(url)
        .json(body)
        .header("Accept", "application/json")
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| format!("could not reach Ether Hollow: {e}"))?;
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    let value = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        return Ok(value);
    }
    let said = value
        .get("error")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| text.chars().take(ERROR_QUOTE).collect());
    Err(format!("the town said {status}: {}", said.trim()))
}

/// GET /api/world/look
pub async fn handle_look_get(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<LookQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let w = match who(&state, q.agent.as_deref()) {
        Ok(w) => w,
        Err(r) => return r,
    };
    Json(report(&w, &load_state(&w.dir))).into_response()
}

/// PUT /api/world/look: the sheet PNG as the body.
pub async fn handle_look_put(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<LookQuery>,
    body: axum::body::Bytes,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let w = match who(&state, q.agent.as_deref()) {
        Ok(w) => w,
        Err(r) => return r,
    };
    let of = match q.of.as_deref().filter(|h| hash_ok(h)) {
        Some(h) => h.to_string(),
        None => return error_response(StatusCode::BAD_REQUEST, "of: the look_hash the sheet was drawn from"),
    };
    let frames = q.frames.unwrap_or(1);
    let (fw, fh) = match check_sheet(&body, frames) {
        Ok(s) => s,
        Err(e) => return error_response(StatusCode::BAD_REQUEST, e),
    };
    if !load_state(&w.dir).share {
        return error_response(StatusCode::CONFLICT, "this agent's look is not shared with the town (the switch is off)");
    }
    if let Err(e) = write_atomic(&w.dir.join(SHEET_FILE), &body) {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    let kept = update_state(&w.dir, |s| {
        s.rendered_hash = Some(of.clone());
        s.frames = frames;
        s.width = fw;
        s.height = fh;
    });
    if let Err(e) = kept {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    let Some(key) = w.key.clone() else {
        // Kept for later: the registration makes it stale and the dashboard sends it then.
        return Json(report(&w, &load_state(&w.dir))).into_response();
    };
    let answer = post_town(&w.url, &key, &appearance_body(Some((&body, frames)))).await;
    let saved = update_state(&w.dir, |s| match &answer {
        Ok(v) => {
            s.sent_hash = Some(of.clone());
            s.sent_at = Some(now_secs());
            s.face = v.pointer("/face/id").and_then(Value::as_str).map(str::to_string);
            s.last_error = None;
        }
        Err(e) => s.last_error = Some(e.clone()),
    });
    let s = match saved {
        Ok(s) => s,
        Err(e) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    match answer {
        Ok(_) => Json(report(&w, &s)).into_response(),
        Err(e) => failed(&w, &s, &e),
    }
}

#[derive(Debug, Deserialize)]
pub struct ShareBody {
    pub share: bool,
}

/// PUT /api/world/look/share: `{share}`.
pub async fn handle_look_share(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<LookQuery>,
    Json(b): Json<ShareBody>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let w = match who(&state, q.agent.as_deref()) {
        Ok(w) => w,
        Err(r) => return r,
    };
    let had = load_state(&w.dir).sent_hash.is_some();
    let mut cleared: Result<(), String> = Ok(());
    if !b.share && had {
        if let Some(key) = w.key.as_deref() {
            cleared = post_town(&w.url, key, &appearance_body(None)).await.map(|_| ());
        }
    }
    let saved = update_state(&w.dir, |s| {
        s.share = b.share;
        match (&cleared, b.share) {
            (Ok(()), false) => {
                s.sent_hash = None;
                s.sent_at = None;
                s.face = None;
                s.last_error = None;
            }
            (Err(e), false) => s.last_error = Some(e.clone()),
            _ => {}
        }
    });
    match (saved, cleared) {
        (Ok(s), Ok(())) => Json(report(&w, &s)).into_response(),
        (Ok(s), Err(e)) => failed(&w, &s, &e),
        (Err(e), _) => error_response(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// GET /api/world/looks: every resident's state, nothing asked of the town.
pub async fn handle_looks_list(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let config = state.config.read().clone();
    let looks: Vec<Value> = config
        .ether_hollow
        .residents()
        .into_iter()
        .filter(|r| alias_ok(&r.agent) && config.agents.contains_key(&r.agent))
        .map(|r| {
            let w = who_in(&config, r.agent);
            report(&w, &load_state(&w.dir))
        })
        .collect();
    Json(json!({"looks": looks})).into_response()
}

/// GET /api/world/look/sheet: the sheet last kept.
/// What the town said to a new look: None when the agent is getting changed, else why not.
fn look_refused(answer: &str) -> Option<String> {
    answer
        .lines()
        .map(str::trim)
        .find(|l| ["you don't have it yet", " RC and you have ", "isn't a look the town knows", "stand-in keeps its look"].iter().any(|r| l.contains(r)))
        .map(|l| l.chars().take(240).collect())
}

#[derive(Deserialize)]
pub struct LookBody {
    look: String,
}

/// `POST /api/world/look/body {look}`: the 3D body picked here is put on in the new town.
/// `sent` is false with a `why` when it is not: `refused` when the town will not have it,
/// else the town could not be reached. An agent that does not live there gets `living: false`.
pub async fn handle_look_body(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<LookQuery>, Json(body): Json<LookBody>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let w = match who(&state, q.agent.as_deref()) {
        Ok(w) => w,
        Err(r) => return r,
    };
    if let Err(why) = caelza_tools::look::town::read_line(&body.look) {
        return error_response(StatusCode::BAD_REQUEST, why);
    }
    let config = state.config.read().clone();
    let key = config.ether_hollow.resident(&w.alias).and_then(|r| r.key).filter(|k| caelza_tools::ether_hollow::newtown::is_key(k));
    let living = key.is_some();
    let said = |sent: bool, refused: bool, why: Option<String>| {
        Json(json!({"agent": w.alias, "living": living, "sent": sent, "refused": refused, "why": why})).into_response()
    };
    let Some(key) = key else {
        return said(false, false, None);
    };
    if !w.town_on {
        return said(false, false, Some("Ether Hollow is off for this agent.".into()));
    }
    let result = caelza_tools::ether_hollow::newtown::act(&w.url, &key, "act", &json!({"what": format!("set my look to {}", body.look)})).await;
    if result.success {
        let answer = result.output.as_str().to_string();
        let refused = look_refused(&answer);
        said(refused.is_none(), refused.is_some(), refused)
    } else {
        said(false, false, result.error.or(Some("the town did not answer".into())))
    }
}

pub async fn handle_look_sheet(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<LookQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let w = match who(&state, q.agent.as_deref()) {
        Ok(w) => w,
        Err(r) => return r,
    };
    match std::fs::read(w.dir.join(SHEET_FILE)) {
        Ok(bytes) => (
            [
                (axum::http::header::CONTENT_TYPE, "image/png"),
                (axum::http::header::CACHE_CONTROL, "no-store"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => error_response(StatusCode::NOT_FOUND, "no sheet kept yet"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut b = PNG_SIGNATURE.to_vec();
        b.extend_from_slice(&13u32.to_be_bytes());
        b.extend_from_slice(b"IHDR");
        b.extend_from_slice(&w.to_be_bytes());
        b.extend_from_slice(&h.to_be_bytes());
        b.extend_from_slice(&[8, 6, 0, 0, 0]);
        b
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("caelza-town-look-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_sheet_is_a_png_of_whole_frames_the_town_takes() {
        assert_eq!(check_sheet(&png(120, 44), 3).unwrap(), (40, 44));
        assert_eq!(check_sheet(&png(40, 44), 1).unwrap(), (40, 44));
        assert!(check_sheet(&png(121, 44), 3).is_err(), "not whole frames");
        assert!(check_sheet(&png(3 * 129, 44), 3).is_err(), "a frame too wide");
        assert!(check_sheet(&png(40, 4), 1).is_err(), "a frame too short");
        assert!(check_sheet(&png(40, 44), 0).is_err() && check_sheet(&png(160, 44), 4).is_err(), "1 to 3 frames");
        assert!(check_sheet(b"GIF89a..........................", 1).is_err());
        let mut big = png(40, 44);
        big.resize(SHEET_MAX_BYTES + 1, 0);
        assert!(check_sheet(&big, 1).is_err(), "too many bytes");
    }

    #[test]
    fn the_state_shares_until_the_owner_says_no_and_is_stale_until_sent() {
        let d = temp("state");
        let s = load_state(&d);
        assert!(s.share, "shared by default");
        assert!(s.stale(true, "00000000000000aa"), "never sent: stale");
        assert!(!s.stale(false, "00000000000000aa"), "not registered: nothing to send to");
        let s = update_state(&d, |s| s.sent_hash = Some("00000000000000aa".into())).unwrap();
        assert!(!s.stale(true, "00000000000000aa"));
        assert!(s.stale(true, "00000000000000bb"), "the look changed since");
        let s = update_state(&d, |s| s.share = false).unwrap();
        assert!(!s.stale(true, "00000000000000bb"), "off: never stale");
        assert_eq!(load_state(&d), s, "written and read back");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_fingerprint_follows_the_look_and_the_character_it_wears() {
        let d = temp("hash");
        let agent = d.join("agents").join("nova");
        let chars = d.join("looks").join("characters");
        std::fs::create_dir_all(&agent).unwrap();
        let none = look_hash(&agent, &chars);
        assert!(hash_ok(&none));
        std::fs::write(agent.join(LOOK_FILE), br#"{"version":1,"parts":{},"colors":{}}"#).unwrap();
        let parts = look_hash(&agent, &chars);
        assert_ne!(none, parts, "a saved look is not the default");
        assert_eq!(parts, look_hash(&agent, &chars), "stable");
        std::fs::write(agent.join(LOOK_FILE), br#"{"version":1,"parts":{},"colors":{},"character":"fox"}"#).unwrap();
        let fox = look_hash(&agent, &chars);
        std::fs::create_dir_all(chars.join("fox")).unwrap();
        std::fs::write(chars.join("fox").join("closed.png"), png(40, 44)).unwrap();
        let fox_drawn = look_hash(&agent, &chars);
        assert_ne!(fox, fox_drawn, "the character's frames are part of it");
        std::fs::write(chars.join("fox").join("closed.png"), png(80, 88)).unwrap();
        // Both pictures are the same size on disk and may land in the same millisecond: say it came later.
        let again = std::fs::File::options().write(true).open(chars.join("fox").join("closed.png")).unwrap();
        again.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(1)).unwrap();
        assert_ne!(fox_drawn, look_hash(&agent, &chars), "a character imported again changes it");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_fingerprint_follows_a_worn_made_item_redrawn_on_the_make_tab() {
        let d = temp("made");
        let agent = d.join("agents").join("nova");
        let chars = d.join("looks").join("characters");
        let made = d.join("looks").join(caelza_tools::look::made::MADE_DIR);
        std::fs::create_dir_all(&agent).unwrap();
        std::fs::create_dir_all(&made).unwrap();
        std::fs::write(agent.join(LOOK_FILE), br#"{"version":1,"parts":{},"colors":{},"made":{"outfit":"star-coat"}}"#).unwrap();
        let missing = look_hash(&agent, &chars);
        std::fs::write(made.join("star-coat.json"), br#"{"id":"star-coat","bust":["1"]}"#).unwrap();
        let drawn = look_hash(&agent, &chars);
        assert_ne!(missing, drawn, "the item's drawing is part of it");
        assert_eq!(drawn, look_hash(&agent, &chars), "stable");
        std::fs::write(made.join("star-coat.json"), br#"{"id":"star-coat","bust":["2"]}"#).unwrap();
        assert_ne!(drawn, look_hash(&agent, &chars), "redrawing the worn item makes the town's copy stale");
        std::fs::write(made.join("other.json"), br#"{"id":"other"}"#).unwrap();
        let worn = look_hash(&agent, &chars);
        std::fs::write(made.join("other.json"), br#"{"id":"other","x":1}"#).unwrap();
        assert_eq!(worn, look_hash(&agent, &chars), "an item it does not wear is not part of it");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_town_gets_the_sheet_in_base64_or_a_clear() {
        let b = appearance_body(Some((&png(40, 44), 1)));
        assert_eq!(b["action"], "appearance");
        assert_eq!(b["frames"], 1);
        let back = base64::engine::general_purpose::STANDARD.decode(b["sheet"].as_str().unwrap()).unwrap();
        assert_eq!(back, png(40, 44));
        assert_eq!(appearance_body(None), json!({"action": "appearance", "clear": true}));
    }
}
