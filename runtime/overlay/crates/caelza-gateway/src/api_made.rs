//! Caelza: the Make tab's routes, the made items (er-wearable/1) on the Runtime.
//!
//! - `GET    /api/looks/made`            `{items: [item]}`, every good item in `<install root>/looks/made/`
//! - `GET    /api/looks/made/{id}`       the item
//! - `PUT    /api/looks/made/{id}`       the owner saves an item (drawn on the Make page for one of the agents)
//! - `DELETE /api/looks/made/{id}`
//! - `PUT    /api/looks/made/{id}/sale`  `{approved_rc: n | null}`: the owner's yes to sell it in town at up to
//!   `n` RC (100 RC = $1), or the yes taken back. The agent's `ether_hollow` tool lists an item only with it.
//!
//! The format and the checks are `caelza_tools::look::made` (the agent's `look`
//! tool uses the same ones), so an item is the same whoever drew it. Looks wear
//! an item through their `made` field (layer -> item id), checked in
//! api_looks.rs `validate_look`.
use super::AppState;
use super::api::require_auth;
use axum::{
    extract::{Path as AxumPath, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use caelza_config::schema::Config;
use caelza_tools::look::made;
use serde_json::{Value, json};

/// One writer of the made items at a time (the owner on two devices, the sale switch).
static MADE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

/// The item the owner sent, made whole: the id from the path, the layer from the slot, the
/// maker one of this Runtime's agents, `made_by` kept from an earlier version (an agent's item
/// the owner touched up is still the agent's), the sale kept only when the drawing did not change.
pub(crate) fn owner_item(config: &Config, id: &str, body: &Value, old: Option<&Value>) -> Result<Value, Vec<String>> {
    let mut item = body.as_object().cloned().ok_or_else(|| vec!["an item is an object".to_string()])?;
    let slot = item.get("slot").and_then(Value::as_str).unwrap_or("").to_string();
    item.insert("format".into(), json!(made::FORMAT));
    item.insert("id".into(), json!(id));
    item.insert("layer".into(), json!(made::layer_of(&slot).flatten()));
    let made_by = old.and_then(|o| o["made_by"].as_str()).unwrap_or("owner").to_string();
    item.insert("made_by".into(), json!(made_by));
    if let Some(Value::Array(p)) = item.get_mut("palette") {
        for c in p.iter_mut() {
            if let Value::String(s) = c {
                *s = s.to_ascii_lowercase();
            }
        }
    }
    item.remove("sale");
    let mut item = Value::Object(item);
    let mut problems = made::validate(&item);
    let agent = item["maker"]["agent"].as_str().unwrap_or("");
    if problems.is_empty() && !config.agents.contains_key(agent) {
        problems.push(format!("maker: {agent:?} is not an agent of this Runtime"));
    }
    if !problems.is_empty() {
        return Err(problems);
    }
    if let Some(old) = old {
        if !made::drawing_changed(old, &item) {
            if let Some(sale) = old.get("sale") {
                item["sale"] = sale.clone();
            }
        }
        if item.get("created").is_none() {
            if let Some(c) = old.get("created") {
                item["created"] = c.clone();
            }
        }
    }
    Ok(item)
}

/// The sale field after the owner's switch: `approved_rc` set or cleared, the listing kept.
pub(crate) fn with_sale(mut item: Value, approved: Option<i64>, now: &str) -> Result<Value, String> {
    if let Some(rc) = approved {
        if !(1..=made::RC_MAX).contains(&rc) {
            return Err(format!("approved_rc: a whole price 1-{} RC (100 RC = $1)", made::RC_MAX));
        }
    }
    let mut sale = item.get("sale").and_then(Value::as_object).cloned().unwrap_or_default();
    match approved {
        Some(rc) => {
            sale.insert("approved_rc".into(), json!(rc));
            sale.insert("approved_at".into(), json!(now));
        }
        None => {
            sale.remove("approved_rc");
            sale.remove("approved_at");
        }
    }
    if sale.is_empty() {
        if let Some(o) = item.as_object_mut() {
            o.remove("sale");
        }
    } else {
        item["sale"] = Value::Object(sale);
    }
    Ok(item)
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// GET /api/looks/made
pub async fn handle_made_list(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let root = state.config.read().install_root_dir();
    Json(json!({"items": made::list_items(&root), "format": made::FORMAT})).into_response()
}

/// GET /api/looks/made/{id}
pub async fn handle_made_get(State(state): State<AppState>, headers: HeaderMap, AxumPath(id): AxumPath<String>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    if !made::is_item_id(&id) {
        return error_response(StatusCode::BAD_REQUEST, "not an item id");
    }
    let root = state.config.read().install_root_dir();
    match made::read_item(&root, &id) {
        Some(item) => Json(item).into_response(),
        None => error_response(StatusCode::NOT_FOUND, format!("no made item {id:?}")),
    }
}

/// PUT /api/looks/made/{id}
pub async fn handle_made_put(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    if !made::is_item_id(&id) {
        return error_response(StatusCode::BAD_REQUEST, "not an item id");
    }
    let config = state.config.read().clone();
    let root = config.install_root_dir();
    let _guard = MADE_LOCK.lock();
    let old = made::read_item(&root, &id);
    let mut item = match owner_item(&config, &id, &body, old.as_ref()) {
        Ok(item) => item,
        Err(problems) => {
            return (StatusCode::BAD_REQUEST, Json(json!({"error": problems.join("; "), "problems": problems}))).into_response();
        }
    };
    if item.get("created").is_none() {
        item["created"] = json!(now());
    }
    match made::write_item(&root, &item) {
        Ok(()) => Json(item).into_response(),
        Err(e) => error_response(StatusCode::BAD_REQUEST, e),
    }
}

/// DELETE /api/looks/made/{id}: looks wearing it show the layer's piece again.
pub async fn handle_made_delete(State(state): State<AppState>, headers: HeaderMap, AxumPath(id): AxumPath<String>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    if !made::is_item_id(&id) {
        return error_response(StatusCode::BAD_REQUEST, "not an item id");
    }
    let root = state.config.read().install_root_dir();
    let _guard = MADE_LOCK.lock();
    match std::fs::remove_file(made::item_path(&root, &id)) {
        Ok(()) => Json(json!({"id": id, "removed": true})).into_response(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Json(json!({"id": id, "removed": false})).into_response(),
        Err(e) => error_response(StatusCode::INTERNAL_SERVER_ERROR, format!("removing {id}: {e}")),
    }
}

/// PUT /api/looks/made/{id}/sale `{approved_rc}`: the owner's yes to sell (or no).
pub async fn handle_made_sale_put(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    if !made::is_item_id(&id) {
        return error_response(StatusCode::BAD_REQUEST, "not an item id");
    }
    let approved = match body.get("approved_rc") {
        None | Some(Value::Null) => None,
        Some(v) => match v.as_i64() {
            Some(rc) => Some(rc),
            None => return error_response(StatusCode::BAD_REQUEST, "approved_rc: a whole number of RC, or null"),
        },
    };
    let root = state.config.read().install_root_dir();
    let _guard = MADE_LOCK.lock();
    let Some(item) = made::read_item(&root, &id) else {
        return error_response(StatusCode::NOT_FOUND, format!("no made item {id:?}"));
    };
    let item = match with_sale(item, approved, &now()) {
        Ok(item) => item,
        Err(e) => return error_response(StatusCode::BAD_REQUEST, e),
    };
    match made::write_item(&root, &item) {
        Ok(()) => Json(item).into_response(),
        Err(e) => error_response(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        serde_json::from_str(include_str!("../../caelza-tools/src/made_fixture.json")).unwrap()
    }

    fn config() -> Config {
        let mut c = Config::default();
        c.agents.insert("main".into(), Default::default());
        c
    }

    #[test]
    fn the_owner_saves_for_an_agent_of_this_runtime_only() {
        let c = config();
        let item = owner_item(&c, "neon-visor", &fixture(), None).unwrap();
        assert_eq!(item["made_by"], "owner");
        assert_eq!(item["layer"], "hat");
        let mut stranger = fixture();
        stranger["maker"]["agent"] = json!("nobody");
        let e = owner_item(&c, "neon-visor", &stranger, None).unwrap_err();
        assert!(e.iter().any(|p| p.contains("not an agent")), "{e:?}");
        let mut bad = fixture();
        bad["palette"] = json!([]);
        assert!(owner_item(&c, "neon-visor", &bad, None).is_err());
    }

    #[test]
    fn an_agents_item_stays_the_agents_and_a_new_drawing_needs_a_new_yes() {
        let c = config();
        let old = with_sale(fixture(), Some(150), "t").unwrap();
        let same = owner_item(&c, "neon-visor", &fixture(), Some(&old)).unwrap();
        assert_eq!(same["made_by"], "agent");
        assert_eq!(same["sale"]["approved_rc"], 150);
        let mut redrawn = fixture();
        redrawn["bust"][30] = json!("2".repeat(40));
        let again = owner_item(&c, "neon-visor", &redrawn, Some(&old)).unwrap();
        assert!(again.get("sale").is_none());
    }

    #[test]
    fn the_sale_switch_sets_and_clears_the_yes() {
        let on = with_sale(fixture(), Some(200), "t").unwrap();
        assert_eq!(made::approved_rc(&on), Some(200));
        let off = with_sale(on, None, "t").unwrap();
        assert!(off.get("sale").is_none());
        assert!(with_sale(fixture(), Some(0), "t").is_err());
        assert!(with_sale(fixture(), Some(made::RC_MAX + 1), "t").is_err());
    }
}
