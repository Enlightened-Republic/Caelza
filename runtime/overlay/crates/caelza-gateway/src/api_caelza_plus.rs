//! Caelza Plus / Pro: the Connections card's numbers, read from ER's relay
//! server to server, so the dashboard's CSP (`connect-src 'self'`) stays as it
//! is and a saved key never comes back to the page.
//!
//! - `GET  /api/caelza/plus` → `{configured: false}` when no Plus key is saved,
//!   else `{configured: true, status, body}`: the relay's `GET /v1/me` asked
//!   with the saved key (`[providers.models.custom.caelza_plus] api_key`) and
//!   the install's device id (its `extra_headers.X-Caelza-Device`); `status`
//!   is the relay's HTTP status and `body` its JSON (tier, status, credits,
//!   renew date, models, or `{error: {message, code}}`).
//! - `POST /api/caelza/plus` ← `{key, relay?}` → the same shape for a pasted key
//!   that isn't saved yet (the card's Test before Save). The key is used for
//!   this one call and kept nowhere. `relay` is the card's relay address when
//!   none is saved yet; it must be `https://` (or `http://` to this machine).
//!
//! The relay's words are written for people and never echo the key
//! (relay/lib/paid.mjs), so its body is passed through as it is. Nothing here
//! moves an agent or writes the config (lib/plus.ts does the writes).
use super::AppState;
use super::api::require_auth;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use serde_json::{Value, json};
use std::collections::HashMap;

/// The Runtime's catch-all OpenAI-compatible slot and the Plus alias in it (web lib/plus.logic.ts).
pub const PLUS_TYPE: &str = "custom";
pub const PLUS_ALIAS: &str = "caelza_plus";
/// The header the relay holds a key to 3 devices by.
pub const DEVICE_HEADER: &str = "X-Caelza-Device";
/// A pasted key's longest sensible length (a `cz_` key is 46 characters, a Whop license key shorter).
pub const MAX_KEY: usize = 512;
const SERVICE_KEY: &str = "caelza.plus";
const CALL_TIMEOUT_SECS: u64 = 20;
const CONNECT_TIMEOUT_SECS: u64 = 10;

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

/// The relay's `/v1/me` from its `/v1` address: `https://…` (or `http://` to
/// this machine, for a local relay), no user or password, no query; `None` otherwise.
pub fn me_url(base: &str) -> Option<String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() || base.len() > 300 || base.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    if base.contains('?') || base.contains('#') {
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
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || host.contains('@') {
        return None;
    }
    Some(format!("{base}/me"))
}

/// A pasted key, tidied (a leading `Bearer ` dropped), or `None` when it can't be one.
pub fn key_ok(raw: &str) -> Option<String> {
    let k = raw.trim();
    let k = match (k.get(..7), k.get(7..)) {
        (Some(head), Some(rest)) if head.eq_ignore_ascii_case("bearer ") => rest.trim(),
        _ => k,
    };
    if k.len() < 8 || k.len() > MAX_KEY || k.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    Some(k.to_string())
}

/// The device id among a provider's extra headers, whatever its case.
pub fn device_of(headers: &HashMap<String, String>) -> Option<String> {
    headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(DEVICE_HEADER))
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// What the card gets: the relay's status and its JSON (`null` when it sent something else).
pub fn answer(status: u16, text: &str) -> Value {
    let body: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    json!({"configured": true, "status": status, "body": body})
}

async fn ask_me(url: &str, key: &str, device: Option<&str>) -> Response {
    let client = caelza_config::schema::build_runtime_proxy_client_with_timeouts(
        SERVICE_KEY,
        CALL_TIMEOUT_SECS,
        CONNECT_TIMEOUT_SECS,
    );
    let mut req = client
        .get(url)
        .header("Authorization", format!("Bearer {key}"))
        .header("Accept", "application/json");
    if let Some(d) = device {
        req = req.header(DEVICE_HEADER, d);
    }
    match req.send().await {
        Ok(r) => {
            let status = r.status().as_u16();
            let text = r.text().await.unwrap_or_default();
            Json(answer(status, &text)).into_response()
        }
        // The card says "couldn't reach" in its own words; the error never holds the key.
        Err(_) => Json(json!({"configured": true, "status": Value::Null, "body": Value::Null})).into_response(),
    }
}

/// GET /api/caelza/plus: the saved key's plan, credits and renew date.
pub async fn handle_plus_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let (uri, key, device) = {
        let config = state.config.read();
        let Some(entry) = config.providers.models.find(PLUS_TYPE, PLUS_ALIAS) else {
            return Json(json!({"configured": false})).into_response();
        };
        (
            entry.uri.clone().unwrap_or_default(),
            entry.api_key.clone().unwrap_or_default(),
            device_of(&entry.extra_headers),
        )
    };
    let Some(key) = key_ok(&key) else {
        return Json(json!({"configured": false})).into_response();
    };
    let Some(url) = me_url(&uri) else {
        return error_response(StatusCode::BAD_REQUEST, "Caelza Plus's relay address isn't a safe https address");
    };
    ask_me(&url, &key, device.as_deref()).await
}

/// POST /api/caelza/plus: test a pasted key before it is saved.
pub async fn handle_plus_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let Some(key) = body.get("key").and_then(Value::as_str).and_then(key_ok) else {
        return error_response(StatusCode::BAD_REQUEST, "That doesn't look like a whole key. Copy it again.");
    };
    let saved = {
        let config = state.config.read();
        config
            .providers
            .models
            .find(PLUS_TYPE, PLUS_ALIAS)
            .map(|e| (e.uri.clone().unwrap_or_default(), device_of(&e.extra_headers)))
    };
    let given = body.get("relay").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let base = match &saved {
        Some((uri, _)) if !uri.trim().is_empty() => uri.clone(),
        _ => given,
    };
    let Some(url) = me_url(&base) else {
        return error_response(StatusCode::BAD_REQUEST, "Caelza Plus's relay address isn't a safe https address");
    };
    let device = saved.and_then(|(_, d)| d);
    ask_me(&url, &key, device.as_deref()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_me_address_is_the_relays_v1_plus_me() {
        assert_eq!(me_url("https://caelza-free-relay.vercel.app/v1").as_deref(), Some("https://caelza-free-relay.vercel.app/v1/me"));
        assert_eq!(me_url(" https://relay.example/v1/ ").as_deref(), Some("https://relay.example/v1/me"));
        assert_eq!(me_url("http://localhost:8787/v1").as_deref(), Some("http://localhost:8787/v1/me"));
        assert_eq!(me_url("http://127.0.0.1/v1").as_deref(), Some("http://127.0.0.1/v1/me"));
    }

    #[test]
    fn an_unsafe_relay_address_is_refused() {
        for bad in [
            "",
            "http://relay.example/v1",
            "ftp://relay.example/v1",
            "https://user:pw@relay.example/v1",
            "https:///v1",
            "https://relay.example/v1?x=1",
            "https://relay.example/v1#a",
            "https://relay .example/v1",
            "relay.example/v1",
        ] {
            assert_eq!(me_url(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_pasted_key_is_one_long_word() {
        assert_eq!(key_ok("  cz_abcdefghijklmnop ").as_deref(), Some("cz_abcdefghijklmnop"));
        assert_eq!(key_ok("Bearer K-1234-5678-ABCD").as_deref(), Some("K-1234-5678-ABCD"));
        assert_eq!(key_ok("bearer K-1234-5678-ABCD").as_deref(), Some("K-1234-5678-ABCD"));
        assert_eq!(key_ok("short"), None);
        assert_eq!(key_ok("two words here"), None);
        assert_eq!(key_ok(&"x".repeat(MAX_KEY + 1)), None);
    }

    #[test]
    fn the_device_id_is_found_whatever_its_case() {
        let mut h = HashMap::new();
        assert_eq!(device_of(&h), None);
        h.insert("x-caelza-device".to_string(), " cz-dev-1 ".to_string());
        assert_eq!(device_of(&h).as_deref(), Some("cz-dev-1"));
        let mut empty = HashMap::new();
        empty.insert(DEVICE_HEADER.to_string(), "  ".to_string());
        assert_eq!(device_of(&empty), None);
    }

    #[test]
    fn the_relays_answer_is_passed_through_with_its_status() {
        let ok = answer(200, r#"{"tier":"plus","credits":{"left":2.75}}"#);
        assert_eq!(ok["configured"], json!(true));
        assert_eq!(ok["status"], json!(200));
        assert_eq!(ok["body"]["tier"], json!("plus"));
        let out = answer(402, r#"{"error":{"message":"You've used this month's credits.","code":"out_of_credits"}}"#);
        assert_eq!(out["status"], json!(402));
        assert_eq!(out["body"]["error"]["code"], json!("out_of_credits"));
        assert_eq!(answer(502, "<html>bad gateway</html>")["body"], Value::Null);
    }
}
