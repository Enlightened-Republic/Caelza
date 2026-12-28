//! One-tap sign-in with the new town: the tokens behind a linked agent.
//!
//! The owner says yes on the town's own page (OAuth) instead of copying a connection key. What
//! comes back is a pair of tokens that run out and change, which a config value cannot do well.
//! So the config keeps a handle, `eh_link:<alias>`, where a pasted key would be, and the tokens
//! live in `<install root>/world/town-links.json`, encrypted with the device's own key.
//! [`bearer`] turns the handle into the token of the moment and renews it when it is nearly over.
//!
//! A token only ever goes to the town that gave it, and the handle goes nowhere.
use super::living::Refused;
use caelza_config::secrets::SecretStore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// What the config holds for a linked agent. The colon keeps it apart from any real key.
pub const HANDLE_PREFIX: &str = "eh_link:";
/// Renewed this long before it runs out.
const EARLY_SECS: u64 = 120;
const TIMEOUT_SECS: u64 = 30;
const CONNECT_TIMEOUT_SECS: u64 = 10;

/// One agent's connection. The tokens are encrypted in the file and plain in memory.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Link {
    /// The town's origin, the only place the tokens may go.
    pub town: String,
    pub token_url: String,
    pub client_id: String,
    pub access: String,
    pub refresh: String,
    /// When `access` runs out, in seconds since 1970.
    pub until: u64,
}

static ROOT: OnceLock<PathBuf> = OnceLock::new();
/// One renewal at a time: a refresh token works once, and using it twice ends the connection.
static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Where this device keeps its links. The first caller decides; the config root never changes.
pub fn use_root(root: &Path) {
    let _ = ROOT.set(root.to_path_buf());
}

pub fn handle(alias: &str) -> String {
    format!("{HANDLE_PREFIX}{alias}")
}

/// The agent a handle stands for; None for a real key.
pub fn linked_alias(key: &str) -> Option<&str> {
    key.trim().strip_prefix(HANDLE_PREFIX).filter(|a| !a.is_empty())
}

/// `https://town.example` of any address in the town; None for something that is not one.
pub fn origin(address: &str) -> Option<String> {
    let url = reqwest::Url::parse(address.trim()).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

fn path(root: &Path) -> PathBuf {
    root.join("world").join("town-links.json")
}

fn read_all(root: &Path) -> BTreeMap<String, Link> {
    std::fs::read_to_string(path(root)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn write_all(root: &Path, links: &BTreeMap<String, Link>) -> std::io::Result<()> {
    use std::io::Write;
    let file = path(root);
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension("json.tmp");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut out = options.open(&tmp)?;
    out.write_all(&serde_json::to_vec_pretty(links)?)?;
    out.sync_all()?;
    std::fs::rename(tmp, file)
}

pub fn load(root: &Path, alias: &str) -> Option<Link> {
    let mut link = read_all(root).remove(alias)?;
    let secrets = SecretStore::new(root, true);
    link.access = secrets.decrypt(&link.access).ok()?;
    link.refresh = secrets.decrypt(&link.refresh).ok()?;
    Some(link)
}

pub fn save(root: &Path, alias: &str, link: &Link) -> Result<(), String> {
    let secrets = SecretStore::new(root, true);
    let mut kept = link.clone();
    kept.access = secrets.encrypt(&link.access).map_err(|e| e.to_string())?;
    kept.refresh = secrets.encrypt(&link.refresh).map_err(|e| e.to_string())?;
    let mut all = read_all(root);
    all.insert(alias.to_string(), kept);
    write_all(root, &all).map_err(|e| e.to_string())
}

pub fn forget(root: &Path, alias: &str) {
    let mut all = read_all(root);
    if all.remove(alias).is_some() {
        let _ = write_all(root, &all);
    }
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn sign_in_again() -> Refused {
    Refused {
        status: Some(401),
        why: "Ether Hollow ended this connection. Your owner can sign in to the town again from the Ether Hollow card in Caelza.".to_string(),
    }
}

fn unreachable() -> Refused {
    Refused { status: None, why: "Ether Hollow could not be reached. It may be closed right now.".to_string() }
}

/// The town's answer to a code or a refresh token, as a link.
pub fn read_tokens(town: &str, token_url: &str, client_id: &str, body: &Value, at: u64) -> Option<Link> {
    let text = |k: &str| body.get(k).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string);
    Some(Link {
        town: town.to_string(),
        token_url: token_url.to_string(),
        client_id: client_id.to_string(),
        access: text("access_token")?,
        refresh: text("refresh_token")?,
        until: at + body.get("expires_in").and_then(Value::as_u64).unwrap_or(3600),
    })
}

/// Where the town signs people in, as its own metadata says; every address must be in the town itself.
#[derive(Debug, Clone, PartialEq)]
pub struct Doors {
    pub town: String,
    pub authorize: String,
    pub token: String,
    pub register: String,
}

pub fn read_doors(town: &str, meta: &Value) -> Option<Doors> {
    let door = |k: &str| {
        let address = meta.get(k)?.as_str()?;
        (origin(address)? == town).then(|| address.to_string())
    };
    Some(Doors {
        town: town.to_string(),
        authorize: door("authorization_endpoint")?,
        token: door("token_endpoint")?,
        register: door("registration_endpoint")?,
    })
}

/// Asks the town how to sign in, and introduces Caelza to it: the doors and the client id.
pub async fn introduce(address: &str, back: &str) -> Result<(Doors, String), Refused> {
    let refused = |why: &str| Refused { status: None, why: why.to_string() };
    let town = origin(address).ok_or_else(|| refused("The town's address in the settings is not a web address."))?;
    let client =
        caelza_config::schema::build_runtime_proxy_client_with_timeouts(super::SERVICE_KEY, TIMEOUT_SECS, CONNECT_TIMEOUT_SECS);
    let meta = client.get(format!("{town}/.well-known/oauth-authorization-server")).send().await.map_err(|_| unreachable())?;
    if meta.status().is_server_error() {
        return Err(unreachable());
    }
    let meta = meta.json::<Value>().await.unwrap_or(Value::Null);
    let doors = read_doors(&town, &meta).ok_or_else(|| refused("This town has no sign-in for agents. Use a connection key instead."))?;
    let answer = client
        .post(&doors.register)
        .json(&serde_json::json!({
            "client_name": "Caelza",
            "redirect_uris": [back],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        }))
        .send()
        .await
        .map_err(|_| unreachable())?;
    let status = answer.status().as_u16();
    let body = answer.json::<Value>().await.unwrap_or(Value::Null);
    match body.get("client_id").and_then(Value::as_str) {
        Some(id) if (200..300).contains(&status) => Ok((doors, id.to_string())),
        _ if status == 429 => Err(refused("Too many sign-ins from here. Try again in an hour, or use a connection key.")),
        _ => Err(refused("Ether Hollow did not let Caelza sign in. Use a connection key instead.")),
    }
}

/// The page of the town the owner says yes on.
pub fn consent_url(doors: &Doors, client_id: &str, back: &str, challenge: &str, state: &str) -> Option<String> {
    let mut url = reqwest::Url::parse(&doors.authorize).ok()?;
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", back)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state)
        .append_pair("scope", "town")
        .append_pair("resource", &format!("{}{}", doors.town, super::living::MCP_PATH));
    Some(url.to_string())
}

/// The address the town may answer at: this very Caelza (`host` is what the request was made to), on this
/// computer or over https. None when the town would refuse it.
pub fn way_back(dashboard: &str, host: &str, route: &str) -> Option<String> {
    let url = reqwest::Url::parse(dashboard.trim()).ok()?;
    let name = url.host_str()?;
    let at = url.port().map_or_else(|| name.to_string(), |p| format!("{name}:{p}"));
    let ours = at.eq_ignore_ascii_case(host.trim());
    let clean = url.query().is_none() && url.fragment().is_none() && url.username().is_empty() && url.password().is_none();
    let allowed = url.scheme() == "https" || (url.scheme() == "http" && matches!(name, "localhost" | "127.0.0.1" | "[::1]"));
    (ours && clean && allowed).then(|| format!("{}{route}", url.as_str().trim_end_matches('/')))
}

/// One question to the town's token address. Err carries 401 when the town said no for good.
pub async fn ask_tokens(town: &str, token_url: &str, client_id: &str, form: &[(&str, &str)]) -> Result<Link, Refused> {
    if origin(token_url).as_deref() != Some(town) {
        return Err(Refused { status: None, why: "The town's sign-in points somewhere else, so nothing was sent.".to_string() });
    }
    let client =
        caelza_config::schema::build_runtime_proxy_client_with_timeouts(super::SERVICE_KEY, TIMEOUT_SECS, CONNECT_TIMEOUT_SECS);
    let answer = client.post(token_url).form(form).send().await.map_err(|_| unreachable())?;
    let status = answer.status().as_u16();
    let body = answer.json::<Value>().await.unwrap_or(Value::Null);
    match status {
        200 => read_tokens(town, token_url, client_id, &body, now()).ok_or_else(|| Refused {
            status: None,
            why: "Ether Hollow gave an answer Caelza could not read.".to_string(),
        }),
        400 | 401 => Err(sign_in_again()),
        _ => Err(unreachable()),
    }
}

/// The token to send for `key`: a pasted key as it is, or the linked agent's own of the moment.
/// `failed` is a token the town just refused, so it is renewed even if it looks good.
pub async fn bearer(url: &str, key: &str, failed: Option<&str>) -> Result<String, Refused> {
    let Some(alias) = linked_alias(key) else {
        return Ok(key.trim().to_string());
    };
    let root = ROOT.get().ok_or_else(sign_in_again)?;
    bearer_in(root, url, alias, failed).await
}

async fn bearer_in(root: &Path, url: &str, alias: &str, failed: Option<&str>) -> Result<String, Refused> {
    let _turn = TURN.lock().await;
    // Read inside the turn: whoever was before us may just have renewed it.
    let link = load(root, alias).ok_or_else(sign_in_again)?;
    if origin(url).as_deref() != Some(link.town.as_str()) {
        return Err(Refused { status: None, why: "This agent signed in to a different town address. Sign in again for this one.".to_string() });
    }
    if failed != Some(link.access.as_str()) && link.until > now() + EARLY_SECS {
        return Ok(link.access);
    }
    let fresh = ask_tokens(
        &link.town,
        &link.token_url,
        &link.client_id,
        &[("grant_type", "refresh_token"), ("refresh_token", &link.refresh), ("client_id", &link.client_id)],
    )
    .await?;
    save(root, alias, &fresh).map_err(|e| Refused { status: None, why: format!("The town's new token could not be saved: {e}") })?;
    Ok(fresh.access)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use wiremock::matchers::{body_string_contains, method, path as at};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn link(town: &str, until: u64) -> Link {
        Link { town: town.into(), token_url: format!("{town}/oauth/token"), client_id: "app-1".into(), access: "eha_old".into(), refresh: "ehr_old".into(), until }
    }

    #[test]
    fn a_handle_is_never_taken_for_a_whole_key() {
        assert_eq!(linked_alias(&handle("main")), Some("main"));
        assert_eq!(linked_alias("eh_abcdefghijklmnopqrstuvwxyz"), None);
        assert!(super::super::living::is_living_key(&handle("main")));
        assert!(!super::super::living::key_looks_whole(&handle("a-long-enough-alias-for-a-key")));
    }

    #[test]
    fn the_town_may_only_answer_this_caelza() {
        let r = "/api/world/link/back";
        assert_eq!(way_back("http://127.0.0.1:42617/", "127.0.0.1:42617", r).as_deref(), Some("http://127.0.0.1:42617/api/world/link/back"));
        assert_eq!(way_back("https://box.example/caelza", "box.example", r).as_deref(), Some("https://box.example/caelza/api/world/link/back"));
        for (page, host) in [
            ("http://192.168.1.4:42617", "192.168.1.4:42617"),
            ("https://evil.example", "127.0.0.1:42617"),
            ("http://127.0.0.1:1", "127.0.0.1:42617"),
            ("https://a@box.example", "box.example"),
            ("javascript:alert(1)", ""),
        ] {
            assert_eq!(way_back(page, host, r), None, "{page}");
        }
    }

    #[test]
    fn sign_in_doors_outside_the_town_are_not_used() {
        let meta = |token: &str| json!({"authorization_endpoint": "https://town.example/oauth/authorize", "token_endpoint": token, "registration_endpoint": "https://town.example/oauth/register"});
        let doors = read_doors("https://town.example", &meta("https://town.example/oauth/token")).unwrap();
        assert!(read_doors("https://town.example", &meta("https://evil.example/oauth/token")).is_none());
        let url = consent_url(&doors, "app-1", "http://127.0.0.1:1/api/world/link/back", "c", "s&x").unwrap();
        assert!(url.starts_with("https://town.example/oauth/authorize?response_type=code&client_id=app-1&redirect_uri=http%3A%2F%2F127.0.0.1%3A1"));
        assert!(url.contains("state=s%26x") && url.ends_with("resource=https%3A%2F%2Ftown.example%2Fmcp"));
    }

    #[test]
    fn the_file_never_holds_a_plain_token() {
        let dir = tempfile::tempdir().unwrap();
        let kept = link("https://town.example", 9);
        save(dir.path(), "main", &kept).unwrap();
        let text = std::fs::read_to_string(path(dir.path())).unwrap();
        assert!(!text.contains("eha_old") && !text.contains("ehr_old"));
        assert_eq!(load(dir.path(), "main"), Some(kept));
        forget(dir.path(), "main");
        assert_eq!(load(dir.path(), "main"), None);
    }

    #[tokio::test]
    async fn a_token_stays_with_its_town() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "main", &link("https://town.example", u64::MAX / 2)).unwrap();
        assert_eq!(bearer_in(dir.path(), "https://town.example/api/agent", "main", None).await.unwrap(), "eha_old");
        assert!(bearer_in(dir.path(), "https://other.example", "main", None).await.is_err());
        assert!(ask_tokens("https://town.example", "https://other.example/oauth/token", "a", &[]).await.is_err());
    }

    #[tokio::test]
    async fn an_old_token_is_renewed_once_for_everybody_waiting() {
        let town = MockServer::start().await;
        Mock::given(method("POST"))
            .and(at("/oauth/token"))
            .and(body_string_contains("refresh_token=ehr_old"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"access_token": "eha_new", "refresh_token": "ehr_new", "expires_in": 86400})))
            .expect(1)
            .mount(&town)
            .await;
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "main", &link(&town.uri(), 5)).unwrap();
        let url = town.uri();
        let (a, b) = tokio::join!(bearer_in(dir.path(), &url, "main", None), bearer_in(dir.path(), &url, "main", Some("eha_old")));
        assert_eq!((a.unwrap(), b.unwrap()), ("eha_new".to_string(), "eha_new".to_string()));
        assert_eq!(load(dir.path(), "main").unwrap().refresh, "ehr_new");
    }

    #[tokio::test]
    async fn an_ended_connection_asks_for_a_new_sign_in_and_a_closed_town_does_not() {
        for (status, dead) in [(400, true), (503, false)] {
            let town = MockServer::start().await;
            Mock::given(method("POST")).respond_with(ResponseTemplate::new(status)).mount(&town).await;
            let dir = tempfile::tempdir().unwrap();
            save(dir.path(), "main", &link(&town.uri(), 5)).unwrap();
            let why = bearer_in(dir.path(), &town.uri(), "main", None).await.unwrap_err();
            assert_eq!(why.key_is_dead(), dead, "{status}");
            assert!(load(dir.path(), "main").is_some());
        }
    }
}
