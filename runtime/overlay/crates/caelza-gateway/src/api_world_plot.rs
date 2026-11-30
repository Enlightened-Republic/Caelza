//! My Plot (Caelza x Ether Hollow): the owner buys the resident a plot in town
//! with RC, picks its house and colours, and fills its yard. The town owns the
//! rules, the prices and the ledger (`/api/agent` plot actions, the town's
//! world/docs/MY-PLOT.md); this module carries the owner's taps to it with the
//! resident's key, which never reaches the browser. A child of `api_world`
//! (`#[path]`), so it reuses the parent's resident lookup, town call, spending
//! switch and memory writes.
//!
//! - `GET  /api/world/plot?agent=` → `{plot, packs, spend, name}`: the town's
//!   `plot` (the open plots with prices, the resident's own plot, the styles,
//!   colours and yard goods, the balance) and `buy_rc` (the RC pack links that
//!   credit this resident's passport). Reading costs nothing.
//! - `POST /api/world/plot/buy?agent=` `{lot, confirm_rc}` → `plot_buy`.
//! - `POST /api/world/plot/style?agent=` `{style?, colors?, confirm_rc?}` →
//!   `plot_style`. Paint alone is free; a style not owned yet costs RC.
//! - `POST /api/world/plot/item?agent=` `{item, confirm_rc, color?}` → `plot_item`.
//! - `POST /api/world/plot/item/remove?agent=` `{id}` → `plot_item_remove`.
//!
//! Anything that costs RC sits behind the Spending RC switch, as rent and the
//! clothing store do, and carries the price the owner confirmed: the town
//! refuses a price that changed (409 with the new one). A purchase becomes one
//! of the resident's own memories.
use super::*;

/// The town's actions this module may send, and nothing else.
pub const PLOT_ACTIONS: &[&str] = &["plot", "plot_buy", "plot_style", "plot_item", "plot_item_remove"];

/// A plot id as the town writes it: 1 to 3 letters or digits (a leading `lot_` is dropped).
pub fn lot_ok(lot: &str) -> Option<String> {
    let l = lot.trim();
    let l = l.strip_prefix("lot_").unwrap_or(l);
    (!l.is_empty() && l.len() <= 3 && l.chars().all(|c| c.is_ascii_alphanumeric())).then(|| l.to_string())
}

/// A word the town uses for a style, a yard good, a colour part or a good's id: `[a-z0-9_]`, 1 to 24.
pub fn word_ok(w: &str) -> bool {
    !w.is_empty() && w.len() <= 24 && w.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// A colour the town accepts: `#rgb`, `#rrggbb` or a plain colour name.
pub fn color_ok(c: &str) -> bool {
    let c = c.trim();
    match c.strip_prefix('#') {
        Some(hex) => (hex.len() == 3 || hex.len() == 6) && hex.chars().all(|ch| ch.is_ascii_hexdigit()),
        None => word_ok(c),
    }
}

/// The confirmed price: a whole number of RC, more than nothing.
fn confirmed(body: &Value) -> Option<u64> {
    body.get("confirm_rc").and_then(Value::as_u64).filter(|n| *n > 0 && *n <= 10_000_000)
}

/// The town body for an owner's tap, built field by field from what the page sent; an error says what is wrong.
pub fn plot_body(action: &str, body: &Value) -> Result<Value, String> {
    if !PLOT_ACTIONS.contains(&action) {
        return Err(format!("not a plot action: {action}"));
    }
    let s = |k: &str| body.get(k).and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
    match action {
        "plot" => Ok(json!({"action": "plot"})),
        "plot_buy" => {
            let lot = lot_ok(&s("lot")).ok_or("lot: the plot's id, e.g. 9")?;
            let rc = confirmed(body).ok_or("confirm_rc: the price in RC the owner confirmed")?;
            Ok(json!({"action": "plot_buy", "lot": lot, "confirm_rc": rc}))
        }
        "plot_style" => {
            let mut out = json!({"action": "plot_style"});
            let style = s("style");
            if !style.is_empty() {
                if !word_ok(&style) {
                    return Err("style: a style id, e.g. cottage".into());
                }
                out["style"] = json!(style);
            }
            if let Some(colors) = body.get("colors") {
                let map = colors.as_object().ok_or("colors: {walls, roof, trim, door}")?;
                let mut clean = serde_json::Map::new();
                for (k, v) in map {
                    let c = v.as_str().unwrap_or("");
                    if !word_ok(k) || !color_ok(c) {
                        return Err(format!("colors.{k}: #rrggbb or a colour name"));
                    }
                    clean.insert(k.clone(), json!(c.trim()));
                }
                out["colors"] = Value::Object(clean);
            }
            if let Some(rc) = confirmed(body) {
                out["confirm_rc"] = json!(rc);
            }
            if out.get("style").is_none() && out.get("colors").is_none() {
                return Err("send a style, colors, or both".into());
            }
            Ok(out)
        }
        "plot_item" => {
            let item = s("item");
            if !word_ok(&item) {
                return Err("item: a yard good id, e.g. bench".into());
            }
            let rc = confirmed(body).ok_or("confirm_rc: the price in RC the owner confirmed")?;
            let mut out = json!({"action": "plot_item", "item": item, "confirm_rc": rc});
            let color = s("color");
            if !color.is_empty() {
                if !color_ok(&color) {
                    return Err("color: #rrggbb or a colour name".into());
                }
                out["color"] = json!(color);
            }
            Ok(out)
        }
        _ => {
            let id = s("id");
            if !word_ok(&id) {
                return Err("id: the yard good's id, e.g. g3".into());
            }
            Ok(json!({"action": "plot_item_remove", "id": id}))
        }
    }
}

/// Whether a tap costs RC (and so needs the Spending RC switch): buying, a good, or a style with a confirmed price.
pub fn plot_costs(town_body: &Value) -> bool {
    match town_body.get("action").and_then(Value::as_str) {
        Some("plot_buy") | Some("plot_item") => true,
        Some("plot_style") => town_body.get("confirm_rc").is_some(),
        _ => false,
    }
}

/// What the resident remembers of a tap that the town took.
pub fn plot_memory(town_body: &Value, answer: &Value) -> Option<String> {
    let charged = answer.get("charged_rc").and_then(Value::as_u64).unwrap_or(0);
    match town_body.get("action").and_then(Value::as_str)? {
        "plot_buy" => {
            let lot = town_body.get("lot").and_then(Value::as_str).unwrap_or("?");
            let rc = town_body.get("confirm_rc").and_then(Value::as_u64).unwrap_or(0);
            Some(format!("The owner bought me plot {lot} in Ether Hollow ({rc} RC from my passport). A house of mine stands on it now."))
        }
        "plot_style" if charged > 0 => {
            let style = answer.pointer("/plot/style").and_then(Value::as_str).unwrap_or("a new style");
            Some(format!("The owner changed my house in Ether Hollow to the {style} ({charged} RC)."))
        }
        "plot_item" => {
            let item = town_body.get("item").and_then(Value::as_str).unwrap_or("something");
            Some(format!("The owner put a {item} in my yard in Ether Hollow ({charged} RC)."))
        }
        _ => None,
    }
}

pub async fn handle_plot_get(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    let Some(key) = town.key.clone() else {
        return error_response(StatusCode::CONFLICT, "no resident key: register the resident first");
    };
    let plot = match call_town(&town.url, Some(&key), Some(&json!({"action": "plot"}))).await {
        Ok((200, v)) => scrub(v),
        Ok((400, v)) => {
            return error_response(StatusCode::BAD_GATEWAY, format!("this town has no plots for sale yet: {}", town_said(&v)));
        }
        Ok((status, v)) => return error_response(StatusCode::BAD_GATEWAY, format!("the town answered {status}: {}", town_said(&v))),
        Err(e) => return error_response(StatusCode::BAD_GATEWAY, e),
    };
    // The pack links are a nice-to-have: a town that cannot answer still shows the plot.
    let packs = match call_town(&town.url, Some(&key), Some(&json!({"action": "buy_rc"}))).await {
        Ok((200, v)) => scrub(v),
        _ => Value::Null,
    };
    Json(json!({"plot": plot, "packs": packs, "spend": town.spend, "name": town.name, "agent": alias})).into_response()
}

async fn plot_tap(state: AppState, headers: HeaderMap, q: AgentQuery, raw: axum::body::Bytes, action: &str) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let body = match parse_body(&raw) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let town_body = match plot_body(action, &body) {
        Ok(b) => b,
        Err(e) => return error_response(StatusCode::BAD_REQUEST, e),
    };
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    if town.key.is_none() {
        return error_response(StatusCode::CONFLICT, "no resident key: register the resident first");
    }
    if plot_costs(&town_body) {
        if let Err(r) = spend_gate(&town) {
            return r;
        }
    }
    match town_for_owner(&town, town_body.clone()).await {
        Ok(v) => {
            if let Some(what) = plot_memory(&town_body, &v) {
                let at = now_secs();
                remember(&state, &alias, format!("plot:{action}:{at}"), owner_episode(at, &what));
            }
            Json(v).into_response()
        }
        Err(r) => r,
    }
}

pub async fn handle_plot_buy(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    plot_tap(state, headers, q, raw, "plot_buy").await
}

pub async fn handle_plot_style(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    plot_tap(state, headers, q, raw, "plot_style").await
}

pub async fn handle_plot_item(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    plot_tap(state, headers, q, raw, "plot_item").await
}

pub async fn handle_plot_item_remove(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    plot_tap(state, headers, q, raw, "plot_item_remove").await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plot_actions_reach_the_town_and_each_is_rebuilt_field_by_field() {
        assert!(plot_body("rent", &json!({})).is_err());
        let b = plot_body("plot_buy", &json!({"lot": "lot_9", "confirm_rc": 18000, "extra": "dropped"})).unwrap();
        assert_eq!(b, json!({"action": "plot_buy", "lot": "9", "confirm_rc": 18000}));
        assert!(plot_body("plot_buy", &json!({"lot": "9"})).is_err(), "no confirmed price, no buy");
        assert!(plot_body("plot_buy", &json!({"lot": "9; drop", "confirm_rc": 1})).is_err());
        assert!(plot_body("plot_buy", &json!({"lot": "9", "confirm_rc": 0})).is_err());
        let s = plot_body("plot_style", &json!({"colors": {"walls": "#2a9d8f", "roof": "navy"}})).unwrap();
        assert_eq!(s["colors"]["roof"], "navy");
        assert!(s.get("confirm_rc").is_none());
        assert!(plot_body("plot_style", &json!({"colors": {"walls": "url(evil)"}})).is_err());
        assert!(plot_body("plot_style", &json!({})).is_err());
        let i = plot_body("plot_item", &json!({"item": "bench", "confirm_rc": 150, "color": "#c0392b"})).unwrap();
        assert_eq!(i, json!({"action": "plot_item", "item": "bench", "confirm_rc": 150, "color": "#c0392b"}));
        assert!(plot_body("plot_item", &json!({"item": "Bench!", "confirm_rc": 150})).is_err());
        assert_eq!(plot_body("plot_item_remove", &json!({"id": "g3"})).unwrap(), json!({"action": "plot_item_remove", "id": "g3"}));
    }

    #[test]
    fn spending_rc_is_what_needs_the_switch() {
        assert!(plot_costs(&json!({"action": "plot_buy"})));
        assert!(plot_costs(&json!({"action": "plot_item"})));
        assert!(plot_costs(&json!({"action": "plot_style", "style": "cottage", "confirm_rc": 1500})));
        assert!(!plot_costs(&json!({"action": "plot_style", "colors": {"walls": "red"}})), "paint is free");
        assert!(!plot_costs(&json!({"action": "plot_item_remove", "id": "g1"})));
        assert!(!plot_costs(&json!({"action": "plot"})));
    }

    #[test]
    fn the_resident_remembers_what_was_bought_for_it() {
        let buy = plot_memory(&json!({"action": "plot_buy", "lot": "9", "confirm_rc": 18000}), &json!({})).unwrap();
        assert!(buy.contains("plot 9") && buy.contains("18000 RC"));
        assert!(plot_memory(&json!({"action": "plot_style"}), &json!({"charged_rc": 0})).is_none(), "free paint is not news");
        let style = plot_memory(&json!({"action": "plot_style"}), &json!({"charged_rc": 1500, "plot": {"style": "cottage"}})).unwrap();
        assert!(style.contains("cottage"));
        assert!(plot_memory(&json!({"action": "plot_item_remove"}), &json!({})).is_none());
    }

    #[test]
    fn colours_and_lots_are_what_the_town_accepts() {
        assert!(color_ok("#abc") && color_ok("#AABBCC") && color_ok("teal"));
        assert!(!color_ok("#abcd") && !color_ok("red;") && !color_ok(""));
        assert_eq!(lot_ok(" 10 ").as_deref(), Some("10"));
        assert_eq!(lot_ok("lot_B").as_deref(), Some("B"));
        assert!(lot_ok("1234").is_none() && lot_ok("").is_none());
    }
}
