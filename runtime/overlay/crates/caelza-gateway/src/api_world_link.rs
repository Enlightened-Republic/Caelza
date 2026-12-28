//! One tap to live in the new town: the owner says yes on the town's own page (OAuth with PKCE)
//! and the agent moves in, with no key to copy.
//!
//! - `POST /api/world/link?agent=` `{page, name?, replace?, look?}` gives the town's page to open.
//!   `page` is the dashboard's own address; the town answers there.
//! - `GET /api/world/link?agent=` says how it is going: `none`, `waiting`, `done` or `failed` with `why`.
//! - `GET /api/world/link/back` is where the town sends the owner's browser. That browser may not be
//!   signed in to Caelza (on a phone it is another app), so the route has no login: the random,
//!   single-use `state` made by the first call stands in for it, and it ends after ten minutes.
//!
//! The tokens stay with `caelza_tools::ether_hollow::link`; no route ever answers with one.
use super::living::{OLD_HOME, move_in};
use super::*;
use axum::response::Html;
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use caelza_tools::ether_hollow::{link, living as town_door};
use sha2::{Digest, Sha256};

const BACK: &str = "/api/world/link/back";
/// How long the owner has to say yes.
const OPEN_SECS: u64 = 600;
/// Sign-ins open at once; the oldest gives way.
const OPEN_MOST: usize = 10;

/// A sign-in the owner has been sent off to finish.
#[derive(Clone)]
struct Open {
    alias: String,
    name: String,
    replace: bool,
    look: Option<String>,
    back: String,
    verifier: String,
    client_id: String,
    doors: link::Doors,
    /// Who asked: the move is written to the config as them.
    principal: RequestPrincipal,
    headers: HeaderMap,
    until: u64,
}

#[derive(Default)]
struct Desk {
    open: BTreeMap<String, Open>,
    /// How each agent's last sign-in went: None is well.
    ended: BTreeMap<String, Option<String>>,
}

static DESK: OnceLock<Mutex<Desk>> = OnceLock::new();

fn desk<T>(f: impl FnOnce(&mut Desk) -> T) -> T {
    let mut desk = DESK.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
    f(&mut desk)
}

/// 43 characters nobody can guess, as PKCE and `state` want them (244 random bits: `uuid` draws from the system).
fn secret() -> String {
    let mut out = [0u8; 32];
    out[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    out[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    URL_SAFE_NO_PAD.encode(out)
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// The town's own look string (`me:hc#7b6bff.ts2`), and nothing else: it becomes part of what the agent does in town.
pub fn look_ok(look: &str) -> bool {
    look.len() <= 400
        && look.strip_prefix("me:").is_some_and(|rest| {
            !rest.is_empty() && rest.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '#'))
        })
}

impl Desk {
    fn begin(&mut self, state: String, open: Open, now: u64) {
        self.ended.remove(&open.alias);
        // One at a time for an agent: a second tap makes the first page worthless.
        self.open.retain(|_, o| o.until > now && o.alias != open.alias);
        while self.open.len() >= OPEN_MOST {
            let Some(oldest) = self.open.iter().min_by_key(|(_, o)| o.until).map(|(k, _)| k.clone()) else { break };
            self.open.remove(&oldest);
        }
        self.open.insert(state, open);
    }

    /// The sign-in this `state` stands for, once.
    fn take(&mut self, state: &str, now: u64) -> Option<Open> {
        self.open.remove(state).filter(|o| o.until > now)
    }

    fn report(&self, alias: &str, now: u64) -> (&'static str, Option<String>) {
        if self.open.values().any(|o| o.alias == alias && o.until > now) {
            return ("waiting", None);
        }
        match self.ended.get(alias) {
            Some(None) => ("done", None),
            Some(Some(why)) => ("failed", Some(why.clone())),
            None => ("none", None),
        }
    }
}

pub async fn handle_link_start(
    State(state): State<AppState>,
    principal: RequestPrincipal,
    headers: HeaderMap,
    Query(q): Query<AgentQuery>,
    raw: axum::body::Bytes,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let body = match parse_body(&raw) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    if !state.config.read().agents.contains_key(&alias) {
        return error_response(StatusCode::BAD_REQUEST, format!("`{alias}` is not an agent in the config"));
    }
    let text = |field: &str| body.get(field).and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
    let host = headers.get(axum::http::header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    let Some(back) = link::way_back(&text("page"), host, BACK) else {
        return error_response(
            StatusCode::BAD_REQUEST,
            "The town can only answer Caelza on the device it runs on. Open Caelza there, or use a connection key.",
        );
    };
    let look = Some(text("look")).filter(|l| !l.is_empty());
    if look.as_deref().is_some_and(|l| !look_ok(l)) {
        return error_response(StatusCode::BAD_REQUEST, "`look` is not a look of the town");
    }
    let town = resident_for(&state, &alias);
    let replace = body.get("replace").and_then(Value::as_bool) == Some(true);
    if town.key.is_some() && !replace {
        return error_response(StatusCode::CONFLICT, OLD_HOME);
    }
    let (doors, client_id) = match link::introduce(&town.url, &back).await {
        Ok(known) => known,
        Err(refused) => return error_response(StatusCode::BAD_GATEWAY, refused.why),
    };
    let (verifier, pass) = (secret(), secret());
    let Some(url) = link::consent_url(&doors, &client_id, &back, &challenge(&verifier), &pass) else {
        return error_response(StatusCode::BAD_GATEWAY, "The town's sign-in address could not be read.");
    };
    let now = now_secs();
    let open = Open { alias, name: text("name"), replace, look, back, verifier, client_id, doors, principal, headers, until: now + OPEN_SECS };
    desk(|d| d.begin(pass, open, now));
    Json(json!({"url": url})).into_response()
}

pub async fn handle_link_get(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let (how, why) = desk(|d| d.report(&alias, now_secs()));
    Json(json!({"agent": alias, "state": how, "why": why})).into_response()
}

#[derive(Debug, Default, Deserialize)]
pub struct BackQuery {
    #[serde(default)]
    state: String,
    code: Option<String>,
    error: Option<String>,
    iss: Option<String>,
}

pub async fn handle_link_back(State(state): State<AppState>, Query(q): Query<BackQuery>) -> Response {
    let Some(open) = desk(|d| d.take(&q.state, now_secs())) else {
        return page(StatusCode::BAD_REQUEST, "This sign-in is over", "Go back to Caelza and tap Move in again.");
    };
    let alias = open.alias.clone();
    let outcome = finish(&state, open, &q).await;
    desk(|d| d.ended.insert(alias, outcome.as_ref().err().cloned()));
    match outcome {
        Ok(()) => page(StatusCode::OK, "Your agent lives in Ether Hollow now", "You can close this page and go back to Caelza."),
        Err(_) => page(StatusCode::OK, "Not moved in", "Nothing was changed. Go back to Caelza to see why."),
    }
}

async fn finish(state: &AppState, open: Open, q: &BackQuery) -> Result<(), String> {
    if q.iss.as_deref().is_some_and(|iss| link::origin(iss).as_deref() != Some(open.doors.town.as_str())) {
        return Err("The answer did not come from the town, so it was not used.".into());
    }
    let code = match (&q.error, &q.code) {
        (None, Some(code)) if !code.is_empty() => code,
        (Some(e), _) if e == "access_denied" => return Err("You said no in town, so nothing changed.".into()),
        _ => return Err("The town did not finish the sign-in. Try again.".into()),
    };
    let form = [
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        ("redirect_uri", open.back.as_str()),
        ("client_id", open.client_id.as_str()),
        ("code_verifier", open.verifier.as_str()),
    ];
    let fresh = link::ask_tokens(&open.doors.town, &open.doors.token, &open.client_id, &form).await.map_err(|r| {
        if r.key_is_dead() { "The town did not accept the sign-in. Try again.".to_string() } else { r.why }
    })?;
    let root = state.config.read().install_root_dir();
    link::use_root(&root);
    let before = link::load(&root, &open.alias);
    link::save(&root, &open.alias, &fresh).map_err(|e| format!("The connection could not be saved: {e}"))?;
    let key = link::handle(&open.alias);
    let url = resident_for(state, &open.alias).url;
    if let Err((_, why)) = move_in(state, open.principal, open.headers, &open.alias, &key, &open.name, open.replace).await {
        // The home it had, if any, goes on as it was.
        match before {
            Some(link) => drop(link::save(&root, &open.alias, &link)),
            None => link::forget(&root, &open.alias),
        }
        return Err(why);
    }
    if let Some(look) = open.look {
        // Its body in town takes the look it has here. Getting changed takes a moment; the owner does not wait for it.
        tokio::spawn(async move {
            let _ = town_door::call(&url, &key, "act", json!({"what": format!("set my look to {look}")})).await;
        });
    }
    Ok(())
}

/// The page the owner's browser ends on: our own words only, and no script.
fn page(status: StatusCode, title: &str, text: &str) -> Response {
    let html = format!(
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <title>{title}</title><style>body{{font:18px/1.5 system-ui,sans-serif;background:#fff6e4;color:#1a1423;display:grid;place-items:center;min-height:90vh;margin:0;padding:24px;text-align:center}}h1{{font-size:26px;margin:0 0 8px}}</style>\
         <main><h1>{title}</h1><p>{text}</p></main></html>"
    );
    let headers = [
        ("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"),
        ("referrer-policy", "no-referrer"),
        ("cache-control", "no-store"),
    ];
    (status, headers, Html(html)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(alias: &str, until: u64) -> Open {
        let doors = link::Doors { town: "https://t.example".into(), authorize: String::new(), token: String::new(), register: String::new() };
        Open {
            alias: alias.into(),
            name: String::new(),
            replace: false,
            look: None,
            back: String::new(),
            verifier: secret(),
            client_id: String::new(),
            doors,
            principal: RequestPrincipal::default(),
            headers: HeaderMap::new(),
            until,
        }
    }

    #[test]
    fn a_state_works_once_and_not_for_ever() {
        let mut d = Desk::default();
        d.begin("a".into(), open("main", 100), 1);
        assert_eq!(d.report("main", 2).0, "waiting");
        assert!(d.take("b", 2).is_none());
        assert!(d.take("a", 2).is_some());
        assert!(d.take("a", 2).is_none());
        d.begin("c".into(), open("main", 100), 1);
        assert!(d.take("c", 100).is_none());
        assert_eq!(d.report("main", 100).0, "none");
    }

    #[test]
    fn a_second_tap_ends_the_first_page_and_leaves_other_agents_alone() {
        let mut d = Desk::default();
        d.begin("a".into(), open("main", 100), 1);
        d.begin("b".into(), open("moss", 100), 1);
        d.begin("c".into(), open("main", 100), 1);
        assert!(d.take("a", 2).is_none());
        assert!(d.take("b", 2).is_some());
        d.ended.insert("moss".into(), Some("no".into()));
        assert_eq!(d.report("moss", 2), ("failed", Some("no".into())));
        assert_eq!(d.report("main", 2).0, "waiting");
        for i in 0..30 {
            d.begin(format!("s{i}"), open(&format!("a{i}"), 200 + i), 1);
        }
        assert_eq!(d.open.len(), OPEN_MOST);
    }

    #[test]
    fn the_challenge_is_the_one_in_the_standard() {
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_eq!(secret().len(), 43);
        assert_ne!(secret(), secret());
    }

    #[test]
    fn a_look_is_a_look_and_not_a_sentence() {
        assert!(look_ok("me:sk#e0a98a.hs24.hc#7b6bff"));
        for bad in ["", "me:", "mayor:sk1", "me:sk1 and buy a car", "me:sk1\nsay hi", "me:SK1"] {
            assert!(!look_ok(bad), "{bad}");
        }
    }
}
