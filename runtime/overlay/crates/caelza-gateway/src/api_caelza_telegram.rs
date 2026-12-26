//! Telegram in Connections: the Simple layout's card asks Telegram through
//! here, so the bot token stays inside the Runtime (it is never sent back to
//! the page, never logged) and the dashboard's CSP stays `connect-src 'self'`.
//!
//! The card (web pages/connections/TelegramCard.tsx) walks a person through
//! it with no terminal and no numeric id to look up: paste the token
//! BotFather gave you, send your bot any message, tap "that's me". The config
//! writes are the Runtime's own routes (lib/telegram.ts: the channel under
//! `[channels.telegram.<alias>]`, the one allowed sender under
//! `[peer_groups.telegram_<alias>]`, the agent's `channels`). This file only
//! talks to Telegram's Bot API:
//!
//! - `GET  /api/caelza/telegram?alias=<alias>` → `{ok, bot, owner}`: the saved
//!   token's bot (`getMe`: `{username, name}`) and the bound owner's name
//!   (`getChat` on the numeric id in the peer group: `{name, username}`), each
//!   `null` when there is none; `{ok: false, message}` when Telegram refuses
//!   the token or can't be reached.
//! - `POST /api/caelza/telegram` ← `{op: "check", alias, token}` → `{ok, bot}`:
//!   a pasted token asked once (`getMe`) before it is saved, kept nowhere.
//! - `POST … {op: "who", alias}` → `{ok, senders: [{id, name, username}]}`: who
//!   wrote to the bot in a private chat, newest first (`getUpdates`, nothing
//!   confirmed, so the hello is still there for the agent to answer once the
//!   channel starts). Only while the channel is off: a running channel holds
//!   Telegram's one long poll, and two would fight over it.
//! - `POST … {op: "test", alias}` → `{ok}`: one fixed line sent to the bound
//!   owner (`sendMessage`). It is not a way to send arbitrary text.
//!
//! Every failure is plain words; none of them carries the token.
use super::AppState;
use super::api::require_auth;
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};

/// The channel type the card manages (web lib/telegram.logic.ts TG_TYPE).
pub const CHANNEL_TYPE: &str = "telegram";
/// Telegram's own Bot API, for a token that isn't saved yet.
pub const OFFICIAL_API: &str = "https://api.telegram.org";
/// How many people who wrote the card is offered at most.
pub const MAX_SENDERS: usize = 3;
/// The one line "Send me a test message" sends.
pub const TEST_TEXT: &str = "✓ Caelza is connected. Message me here any time and your agent will answer.";
/// The Runtime's proxy settings for Telegram apply here too.
const SERVICE_KEY: &str = "channel.telegram";
const CALL_TIMEOUT_SECS: u64 = 20;
const CONNECT_TIMEOUT_SECS: u64 = 10;
const NAME_MAX: usize = 64;

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"ok": false, "message": message.into()}))).into_response()
}

/// A channel alias as the Runtime allows them: lowercase letters, digits and single underscores.
pub fn alias_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && !s.starts_with('_')
        && !s.ends_with('_')
        && !s.contains("__")
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// A pasted bot token, tidied, or `None` when it can't be one: BotFather's
/// are the bot's numeric id, a colon, then 30 or more letters, digits, `_` and `-`.
pub fn token_ok(raw: &str) -> Option<String> {
    let t = raw.trim();
    let (id, secret) = t.split_once(':')?;
    let id_ok = (5..=15).contains(&id.len()) && id.chars().all(|c| c.is_ascii_digit());
    let secret_ok = (30..=64).contains(&secret.len())
        && secret.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    (id_ok && secret_ok).then(|| t.to_string())
}

/// `<base>/bot<token>/<method>`: `https://…` (or `http://` to this machine,
/// for a local Bot API server), no user or password, no query; `None` otherwise.
pub fn method_url(base: &str, token: &str, method: &str) -> Option<String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() || base.len() > 300 || base.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    if base.contains('?') || base.contains('#') || base.contains('@') {
        return None;
    }
    let rest = if let Some(rest) = base.strip_prefix("https://") {
        rest
    } else if let Some(rest) = base.strip_prefix("http://") {
        let host = rest.split(['/', ':']).next().unwrap_or("");
        if host != "localhost" && host != "127.0.0.1" {
            return None;
        }
        rest
    } else {
        return None;
    };
    if rest.split('/').next().unwrap_or("").is_empty() {
        return None;
    }
    if !method.chars().all(|c| c.is_ascii_alphabetic()) || method.is_empty() {
        return None;
    }
    Some(format!("{base}/bot{token}/{method}"))
}

/// The token taken out of anything about to be shown.
pub fn scrub(text: &str, token: &str) -> String {
    if token.len() < 8 {
        return text.to_string();
    }
    text.replace(token, "[token]")
}

fn short(s: &str) -> String {
    s.trim().chars().filter(|c| !c.is_control()).take(NAME_MAX).collect()
}

fn text_of(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(short).filter(|s| !s.is_empty())
}

/// The bot behind a token, from `getMe`'s result: `{username, name}`.
pub fn bot_of(result: &Value) -> Option<Value> {
    let username = text_of(result, "username")?;
    Some(json!({"username": username, "name": text_of(result, "first_name")}))
}

/// A person, from `getChat`'s result or a message's `from`: `{name, username}`.
pub fn person_of(v: &Value) -> Option<Value> {
    let name = text_of(v, "first_name");
    let username = text_of(v, "username");
    if name.is_none() && username.is_none() {
        return None;
    }
    Some(json!({"name": name, "username": username}))
}

/// Who wrote to the bot in a private chat, newest first, each once, from
/// `getUpdates`' result: `[{id, name, username}]`. Groups, channels and other
/// bots are left out: only a person's own chat can become the owner.
pub fn senders(result: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let Some(updates) = result.as_array() else {
        return out;
    };
    for update in updates.iter().rev() {
        let Some(message) = update.get("message") else {
            continue;
        };
        if message.pointer("/chat/type").and_then(Value::as_str) != Some("private") {
            continue;
        }
        let Some(from) = message.get("from") else {
            continue;
        };
        if from.get("is_bot").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let Some(id) = from.get("id").and_then(Value::as_i64).filter(|id| *id > 0) else {
            continue;
        };
        let id = id.to_string();
        if seen.contains(&id) {
            continue;
        }
        seen.push(id.clone());
        out.push(json!({"id": id, "name": text_of(from, "first_name"), "username": text_of(from, "username")}));
        if out.len() >= MAX_SENDERS {
            break;
        }
    }
    out
}

/// The bound owner among a channel's allowed senders: the first numeric id
/// (the card binds by id; a `@username` or `*` written by hand can't be messaged).
pub fn owner_id(peers: &[String]) -> Option<String> {
    peers
        .iter()
        .map(|p| p.trim())
        .find(|p| (5..=15).contains(&p.len()) && p.chars().all(|c| c.is_ascii_digit()))
        .map(str::to_string)
}

/// What went wrong, in plain words, from Telegram's HTTP status and its `description`.
pub fn words(method: &str, status: Option<u16>, body: &Value, token: &str) -> String {
    // The token goes first, before the line is shortened: half a token is still too much.
    let said = body
        .get("description")
        .and_then(Value::as_str)
        .map(|d| short(&scrub(d, token)))
        .unwrap_or_default();
    let code = body
        .get("error_code")
        .and_then(Value::as_u64)
        .and_then(|c| u16::try_from(c).ok())
        .or(status);
    match code {
        None => "Couldn't reach Telegram. Check the internet connection and try again.".to_string(),
        Some(401 | 404) => "Telegram doesn't know that token. Copy the whole line from BotFather again.".to_string(),
        Some(409) => "Something else is already using this bot (another app or computer with the same token). Stop it there, or make a new bot with BotFather.".to_string(),
        Some(403) if method == "sendMessage" => {
            "Telegram wouldn't deliver it. Open your bot's chat in Telegram, tap Start, then try again.".to_string()
        }
        Some(400) if method == "sendMessage" || method == "getChat" => {
            "Telegram can't find your chat with the bot. Send the bot a message first, then try again.".to_string()
        }
        Some(429) => "Telegram says to slow down. Wait a minute and try again.".to_string(),
        Some(c) if said.is_empty() => format!("Telegram didn't answer properly (error {c}). Try again in a moment."),
        Some(_) => format!("Telegram said: {said}"),
    }
}

/// One Bot API call: the method's `result`, or plain words for what went wrong.
async fn call(base: &str, token: &str, method: &str, payload: Value) -> Result<Value, String> {
    let Some(url) = method_url(base, token, method) else {
        return Err("The Telegram address in the settings isn't a safe https address.".to_string());
    };
    let client = caelza_config::schema::build_runtime_proxy_client_with_timeouts(
        SERVICE_KEY,
        CALL_TIMEOUT_SECS,
        CONNECT_TIMEOUT_SECS,
    );
    let sent = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .body(payload.to_string())
        .send()
        .await;
    // A transport error's own text names the address, token and all: it is never passed on.
    let Ok(response) = sent else {
        return Err(words(method, None, &Value::Null, token));
    };
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if body.get("ok").and_then(Value::as_bool) == Some(true) {
        return Ok(body.get("result").cloned().unwrap_or(Value::Null));
    }
    Err(words(method, Some(status), &body, token))
}

/// What the config holds for one Telegram alias.
struct Saved {
    token: String,
    base: String,
    enabled: bool,
    peers: Vec<String>,
}

fn saved_of(config: &caelza_config::schema::Config, alias: &str) -> Option<Saved> {
    let entry = config.channels.telegram.get(alias)?;
    let scoped = format!("{CHANNEL_TYPE}.{alias}");
    let mut peers: Vec<String> = config
        .peer_groups
        .values()
        .filter(|group| group.channel.as_str() == scoped || group.channel.as_str() == CHANNEL_TYPE)
        .flat_map(|group| group.external_peers.iter().map(|peer| peer.as_str().trim().to_string()))
        .collect();
    peers.sort();
    peers.dedup();
    Some(Saved {
        token: entry.bot_token.trim().to_string(),
        base: entry.api_base_url.trim().to_string(),
        enabled: entry.enabled,
        peers,
    })
}

#[derive(Debug, Deserialize)]
pub struct StatusQuery {
    #[serde(default)]
    pub alias: String,
}

/// GET /api/caelza/telegram: the saved bot and the bound owner, by name.
pub async fn handle_telegram_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<StatusQuery>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = q.alias.trim();
    if !alias_ok(alias) {
        return error_response(StatusCode::BAD_REQUEST, "not a channel name");
    }
    let saved = {
        let config = state.config.read();
        saved_of(&config, alias)
    };
    let Some(saved) = saved.filter(|s| !s.token.is_empty()) else {
        return Json(json!({"ok": true, "bot": Value::Null, "owner": Value::Null})).into_response();
    };
    let bot = match call(&saved.base, &saved.token, "getMe", json!({})).await {
        Ok(result) => bot_of(&result),
        Err(message) => {
            return Json(json!({"ok": false, "message": message, "bot": Value::Null, "owner": Value::Null}))
                .into_response();
        }
    };
    let owner = match owner_id(&saved.peers) {
        Some(id) => call(&saved.base, &saved.token, "getChat", json!({"chat_id": id}))
            .await
            .ok()
            .and_then(|result| person_of(&result)),
        None => None,
    };
    Json(json!({"ok": true, "bot": bot, "owner": owner})).into_response()
}

/// POST /api/caelza/telegram: check a pasted token, see who wrote, send the test line.
pub async fn handle_telegram_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let op = body.get("op").and_then(Value::as_str).unwrap_or("").to_string();
    let alias = body.get("alias").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if !alias_ok(&alias) {
        return error_response(StatusCode::BAD_REQUEST, "not a channel name");
    }
    let saved = {
        let config = state.config.read();
        saved_of(&config, &alias)
    };

    if op == "check" {
        let Some(token) = body.get("token").and_then(Value::as_str).and_then(token_ok) else {
            return Json(json!({"ok": false, "message": "That doesn't look like a bot token. Copy the whole line from BotFather."}))
                .into_response();
        };
        let base = saved
            .as_ref()
            .map(|s| s.base.clone())
            .filter(|b| !b.is_empty())
            .unwrap_or_else(|| OFFICIAL_API.to_string());
        return match call(&base, &token, "getMe", json!({})).await {
            Ok(result) => Json(json!({"ok": true, "bot": bot_of(&result)})).into_response(),
            Err(message) => Json(json!({"ok": false, "message": message})).into_response(),
        };
    }

    let Some(saved) = saved.filter(|s| !s.token.is_empty()) else {
        return Json(json!({"ok": false, "message": "No bot is saved yet. Paste its token first."})).into_response();
    };
    match op.as_str() {
        "who" => {
            if saved.enabled {
                return Json(json!({"ok": false, "code": "busy", "message": "The bot is switched on, so it reads its own messages. Switch it off first."}))
                    .into_response();
            }
            let payload = json!({"timeout": 0, "limit": 100, "allowed_updates": ["message"]});
            match call(&saved.base, &saved.token, "getUpdates", payload).await {
                Ok(result) => Json(json!({"ok": true, "senders": senders(&result)})).into_response(),
                Err(message) => Json(json!({"ok": false, "message": message})).into_response(),
            }
        }
        "test" => {
            let Some(id) = owner_id(&saved.peers) else {
                return Json(json!({"ok": false, "message": "Nobody is connected to this bot yet."})).into_response();
            };
            let payload = json!({"chat_id": id, "text": TEST_TEXT});
            match call(&saved.base, &saved.token, "sendMessage", payload).await {
                Ok(_) => Json(json!({"ok": true})).into_response(),
                Err(message) => Json(json!({"ok": false, "message": message})).into_response(),
            }
        }
        _ => error_response(StatusCode::BAD_REQUEST, "op must be check, who or test"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A made-up token in BotFather's shape; not a token to anything.
    const FAKE: &str = "123456789:AAFakeFakeFakeFakeFakeFakeFakeFake_-0";

    fn update(id: i64, chat_type: &str, from: Value) -> Value {
        json!({"update_id": id, "message": {"message_id": id, "text": "hello", "from": from, "chat": {"id": 1, "type": chat_type}}})
    }

    #[test]
    fn a_pasted_token_is_an_id_a_colon_and_a_long_secret() {
        assert_eq!(token_ok(&format!("  {FAKE} ")).as_deref(), Some(FAKE));
        for bad in ["", "hello", "123456789", "123456789:short", "abc:AAFakeFakeFakeFakeFakeFakeFakeFake_-0", "12:AAFakeFakeFakeFakeFakeFakeFakeFake_-0", "123456789:AAFake FakeFakeFakeFakeFakeFakeFake_-0", "123456789:AAFakeFakeFakeFakeFakeFakeFakeFake/../x"] {
            assert_eq!(token_ok(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_channel_name_is_what_the_runtime_allows() {
        for good in ["home", "default", "my_bot2"] {
            assert!(alias_ok(good), "{good}");
        }
        for bad in ["", "Home", "a.b", "a-b", "_a", "a_", "a__b", "a b", "../x"] {
            assert!(!alias_ok(bad), "{bad}");
        }
    }

    #[test]
    fn the_call_address_is_the_bot_api_under_a_safe_base() {
        assert_eq!(
            method_url(OFFICIAL_API, FAKE, "getMe").as_deref(),
            Some(format!("https://api.telegram.org/bot{FAKE}/getMe").as_str())
        );
        assert_eq!(
            method_url("http://127.0.0.1:8081/", FAKE, "getUpdates").as_deref(),
            Some(format!("http://127.0.0.1:8081/bot{FAKE}/getUpdates").as_str())
        );
        for bad in ["", "http://example.com", "ftp://api.telegram.org", "https://user:pw@api.telegram.org", "https://api.telegram.org?x=1", "https:///x", "api.telegram.org"] {
            assert_eq!(method_url(bad, FAKE, "getMe"), None, "{bad}");
        }
        assert_eq!(method_url(OFFICIAL_API, FAKE, "get/Me"), None);
        assert_eq!(method_url(OFFICIAL_API, FAKE, ""), None);
    }

    #[test]
    fn who_wrote_is_people_in_private_chats_newest_first_each_once() {
        let result = json!([
            update(1, "private", json!({"id": 111111111, "is_bot": false, "first_name": "Sam", "username": "sam_example"})),
            update(2, "group", json!({"id": 222222222, "is_bot": false, "first_name": "Group Person"})),
            update(3, "private", json!({"id": 333333333, "is_bot": true, "first_name": "Other Bot"})),
            update(4, "private", json!({"id": 444444444, "is_bot": false, "first_name": "Alex"})),
            update(5, "private", json!({"id": 111111111, "is_bot": false, "first_name": "Sam", "username": "sam_example"})),
            json!({"update_id": 6, "callback_query": {"from": {"id": 555555555}}}),
        ]);
        let got = senders(&result);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0], json!({"id": "111111111", "name": "Sam", "username": "sam_example"}));
        assert_eq!(got[1], json!({"id": "444444444", "name": "Alex", "username": Value::Null}));
        assert!(senders(&json!([])).is_empty());
        assert!(senders(&Value::Null).is_empty());
    }

    #[test]
    fn who_wrote_stops_at_a_few_people() {
        let many: Vec<Value> = (1..=10)
            .map(|i| update(i, "private", json!({"id": 100000000 + i, "is_bot": false, "first_name": format!("P{i}")})))
            .collect();
        let got = senders(&Value::Array(many));
        assert_eq!(got.len(), MAX_SENDERS);
        assert_eq!(got[0]["name"], json!("P10"));
    }

    #[test]
    fn the_bot_and_the_owner_are_shown_by_name() {
        let me = json!({"id": 123456789, "is_bot": true, "first_name": "Placeholder Bot", "username": "placeholder_bot"});
        assert_eq!(bot_of(&me), Some(json!({"username": "placeholder_bot", "name": "Placeholder Bot"})));
        assert_eq!(bot_of(&json!({"first_name": "No Handle"})), None);
        let chat = json!({"id": 111111111, "type": "private", "first_name": "Sam", "username": "sam_example"});
        assert_eq!(person_of(&chat), Some(json!({"name": "Sam", "username": "sam_example"})));
        assert_eq!(person_of(&json!({"first_name": "Sam"})), Some(json!({"name": "Sam", "username": Value::Null})));
        assert_eq!(person_of(&json!({"id": 1})), None);
        // A name is one short line.
        let long = json!({"first_name": format!("  {}\n", "x".repeat(200))});
        assert_eq!(person_of(&long).unwrap()["name"].as_str().unwrap().len(), NAME_MAX);
    }

    #[test]
    fn the_owner_is_the_numeric_id_among_the_allowed_senders() {
        assert_eq!(owner_id(&["111111111".to_string()]).as_deref(), Some("111111111"));
        assert_eq!(owner_id(&["sam_example".to_string(), " 111111111 ".to_string()]).as_deref(), Some("111111111"));
        assert_eq!(owner_id(&["*".to_string(), "sam_example".to_string()]), None);
        assert_eq!(owner_id(&[]), None);
    }

    #[test]
    fn what_went_wrong_is_plain_words_without_the_token() {
        let unauthorized = json!({"ok": false, "error_code": 401, "description": "Unauthorized"});
        assert!(words("getMe", Some(401), &unauthorized, FAKE).contains("BotFather"));
        assert!(words("getMe", Some(404), &Value::Null, FAKE).contains("BotFather"));
        assert!(words("getUpdates", Some(409), &json!({"error_code": 409, "description": "Conflict"}), FAKE).contains("already using"));
        assert!(words("sendMessage", Some(403), &json!({"error_code": 403, "description": "Forbidden: bot was blocked by the user"}), FAKE).contains("tap Start"));
        assert!(words("sendMessage", Some(400), &json!({"error_code": 400, "description": "Bad Request: chat not found"}), FAKE).contains("Send the bot a message"));
        assert!(words("getMe", None, &Value::Null, FAKE).starts_with("Couldn't reach Telegram"));
        assert!(words("getMe", Some(502), &Value::Null, FAKE).contains("error 502"));
        let echoed = json!({"error_code": 500, "description": format!("failure near bot{FAKE}")});
        let said = words("getMe", Some(500), &echoed, FAKE);
        assert!(!said.contains(FAKE) && said.contains("[token]"), "{said}");
        assert_eq!(scrub("short", "abc"), "short");
    }

    #[test]
    fn the_test_line_is_one_fixed_sentence() {
        assert!(TEST_TEXT.contains("Caelza is connected"));
        assert!(TEST_TEXT.len() < 200 && !TEST_TEXT.contains('\n'));
    }
}
