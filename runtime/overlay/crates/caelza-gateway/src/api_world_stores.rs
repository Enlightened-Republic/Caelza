//! The town's live stores, for the phone's Stores app.
//!
//! The town publishes every shop, stall and cart at `GET /stores.json` (name,
//! what, place, address, goods with RC prices). A browser or Android WebView
//! must not fetch that itself: CORS and a blank screen when the town is away.
//! The gateway fetches it, keeps the last good copy, and answers
//! `GET /api/world/stores`. Offline, the last copy is returned with `stale`
//! and `error`; with no copy yet, `stores` is empty and `error` says why.
use super::*;
use super::super::AppState;
use super::super::api::require_auth;
use axum::{
    extract::State,
    http::HeaderMap,
    response::{IntoResponse, Json, Response},
};
use caelza_tools::ether_hollow::{DEFAULT_URL, newtown};
use serde_json::{Value, json};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const CALL_TIMEOUT_SECS: u64 = 12;
const CONNECT_TIMEOUT_SECS: u64 = 8;
const FRESH: Duration = Duration::from_secs(120);
const MAX_BYTES: usize = 1_500_000;

struct Cache {
    at: Instant,
    body: Value,
}

static CACHE: Mutex<Option<Cache>> = Mutex::new(None);

fn town_base(state: &AppState) -> String {
    let url = state.config.read().ether_hollow.url.clone();
    let base = newtown::base(&url);
    if base.is_empty() { DEFAULT_URL.to_string() } else { base }
}

fn cached() -> Option<(Value, bool)> {
    let guard = CACHE.lock().ok()?;
    let c = guard.as_ref()?;
    Some((c.body.clone(), c.at.elapsed() > FRESH))
}

fn keep(body: Value) {
    if let Ok(mut guard) = CACHE.lock() {
        *guard = Some(Cache { at: Instant::now(), body });
    }
}

fn offline(why: String) -> Response {
    if let Some((body, _)) = cached() {
        let mut out = body;
        if let Some(obj) = out.as_object_mut() {
            obj.insert("stale".into(), json!(true));
            obj.insert("error".into(), json!(why));
            obj.insert("offline".into(), json!(true));
        }
        return Json(out).into_response();
    }
    Json(json!({
        "updated": null,
        "currency": "RC",
        "stores": [],
        "stale": true,
        "offline": true,
        "error": why,
    }))
    .into_response()
}

/// `GET /api/world/stores`: the town's stores.json, cached, never a blank screen.
pub async fn handle_world_stores(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    if let Some((body, stale)) = cached() {
        if !stale {
            return Json(body).into_response();
        }
    }
    let url = format!("{}/stores.json", town_base(&state).trim_end_matches('/'));
    let client = caelza_config::schema::build_runtime_proxy_client_with_timeouts(SERVICE_KEY, CALL_TIMEOUT_SECS, CONNECT_TIMEOUT_SECS);
    let response = match client.get(&url).header("Accept", "application/json").send().await {
        Ok(r) => r,
        Err(e) => return offline(format!("Ether Hollow's stores could not be reached: {e}")),
    };
    let status = response.status();
    let bytes = match response.bytes().await {
        Ok(b) => b,
        Err(e) => return offline(format!("Ether Hollow's stores could not be read: {e}")),
    };
    if bytes.len() > MAX_BYTES {
        return offline("Ether Hollow's stores list is too large to keep.".into());
    }
    if !status.is_success() {
        return offline(format!("Ether Hollow's stores answered {}.", status.as_u16()));
    }
    let mut value: Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => return offline("Ether Hollow's stores list was not JSON.".into()),
    };
    if !value.get("stores").and_then(Value::as_array).is_some_and(|s| !s.is_empty()) {
        return offline("Ether Hollow's stores list had no stores.".into());
    }
    if let Some(obj) = value.as_object_mut() {
        obj.insert("stale".into(), json!(false));
        obj.insert("offline".into(), json!(false));
        obj.insert("error".into(), Value::Null);
        obj.entry("currency").or_insert(json!("RC"));
    }
    keep(value.clone());
    Json(value).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_or_broken_list_is_not_kept() {
        let empty = json!({"stores": []});
        assert!(!empty.get("stores").and_then(Value::as_array).is_some_and(|s| !s.is_empty()));
        let good = json!({"stores": [{"id": "bait", "name": "Barnacle Bo's Bait & Tackle"}]});
        assert!(good.get("stores").and_then(Value::as_array).is_some_and(|s| !s.is_empty()));
    }
}
