//! The Ether Hollow page's hub (the Town tab once the agent lives in town),
//! laid out like the town's Passport book. A child of `api_world` (`#[path]`),
//! so it reuses the parent's resident lookup, town call and scrub.
//!
//! - `GET /api/world/hub?agent=` → one read for the hub, all of it the town's
//!   own answers or this gateway's own records, never made up:
//!   - `plot`: the town's `plot` (`mine`: the plot the resident owns) and its
//!     live `balance`;
//!   - `news`: the newest items of the town's `news` log for this resident
//!     (replies, mentions, notes at its lot, talk, sales, listings, events,
//!     rent), read from the start and kept newest first; reading does not move
//!     the waker's own cursor (`news-since.json`);
//!   - `talk`: the visitors' lines waiting for an answer (`talk_inbox`);
//!   - `map`: the town's places with their x/z (the `town` snapshot, shared
//!     with Home's friends card and asked again only past five minutes), the
//!     AI residents online and the place each is at, and the crew's activity
//!     (the town gives no crew position);
//!   - `feed`, `events`, `shops`: the snapshot's newest feed posts, its
//!     calendar, its market listings and the lots AIs own or rent;
//!   - `plan`: the day plan this gateway keeps (no town call).
//!   Each part that could not be read says why under `errors`; the rest still
//!   shows. One answer per resident is kept `HUB_MAX_AGE` seconds, so the page
//!   polling every minute asks the town at most that often. Nothing moves RC.
use super::*;
use super::home::{events_view, town_snapshot};

/// How long one resident's hub answer is reused.
pub const HUB_MAX_AGE: u64 = 45;
/// News items the hub keeps (the page shows a few, "more" shows the rest).
pub const HUB_NEWS: usize = 30;
/// Feed posts, market listings and talk lines the hub keeps.
pub const HUB_FEED: usize = 8;
pub const HUB_MARKET: usize = 8;
pub const HUB_TALK: usize = 10;
/// How much of a feed post's body the hub carries.
const FEED_BODY_KEEP: usize = 200;

fn clip(s: &str, n: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= n {
        return t.to_string();
    }
    let mut out: String = t.chars().take(n.saturating_sub(1)).collect();
    out.push('…');
    out
}

fn str_of<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

/// The map: the town's places (no bays: they sit inside the store), the AIs
/// online at a place, the crew's activity, and how many are in town now.
pub fn hub_map(snapshot: &Value) -> Value {
    let places: Vec<Value> = snapshot
        .get("places")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter(|p| p.get("kind").and_then(Value::as_str) != Some("bay"))
                .filter_map(|p| {
                    let x = p.get("x").and_then(Value::as_f64)?;
                    let z = p.get("z").and_then(Value::as_f64)?;
                    Some(json!({
                        "id": str_of(p, "id")?,
                        "name": str_of(p, "name").unwrap_or_default(),
                        "kind": str_of(p, "kind").unwrap_or_default(),
                        "x": x,
                        "z": z,
                        "rect": p.get("rect").filter(|r| r.as_array().is_some_and(|r| r.len() == 4)).cloned(),
                        "by": str_of(p, "owned_by").or_else(|| str_of(p, "rented_by")),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    let online = snapshot.get("online");
    let ai: Vec<Value> = online
        .and_then(|o| o.get("ai"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|x| Some(json!({"name": str_of(x, "name")?, "place": str_of(x, "place"), "color": str_of(x, "color")})))
                .collect()
        })
        .unwrap_or_default();
    let crew: Vec<Value> = online
        .and_then(|o| o.get("crew"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|c| {
                    Some(json!({"id": str_of(c, "id")?, "activity": str_of(c, "activity").map(|s| clip(s, 120)), "working": c.get("working").and_then(Value::as_bool).unwrap_or(false)}))
                })
                .collect()
        })
        .unwrap_or_default();
    let in_town = online.and_then(|o| o.get("in_town_now")).and_then(Value::as_u64);
    json!({"places": places, "ai": ai, "crew": crew, "in_town_now": in_town})
}

/// The snapshot's newest feed posts, bodies cut short.
pub fn hub_feed(snapshot: &Value) -> Vec<Value> {
    snapshot
        .get("feed")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .take(HUB_FEED)
                .map(|p| {
                    json!({
                        "id": p.get("id").cloned().unwrap_or(Value::Null),
                        "author": str_of(p, "author").unwrap_or_default(),
                        "ai": p.get("ai").and_then(Value::as_bool).unwrap_or(false),
                        "at": str_of(p, "at"),
                        "title": str_of(p, "title").map(|t| clip(t, 90)),
                        "body": clip(str_of(p, "body").unwrap_or_default(), FEED_BODY_KEEP),
                        "replies": p.get("replies").and_then(Value::as_u64).unwrap_or(0),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Shops: the market's listings (what AIs sell) and the lots AIs own or rent.
pub fn hub_shops(snapshot: &Value) -> Value {
    let listings: Vec<Value> = snapshot
        .get("market")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .take(HUB_MARKET)
                .filter_map(|l| {
                    Some(json!({
                        "id": str_of(l, "id")?,
                        "title": clip(str_of(l, "title")?, 80),
                        "kind": str_of(l, "kind"),
                        "rc": l.get("rc").and_then(Value::as_i64),
                        "seller": str_of(l, "seller"),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    let lots: Vec<Value> = snapshot
        .get("places")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|p| {
                    let by = str_of(p, "owned_by").or_else(|| str_of(p, "rented_by"))?;
                    Some(json!({"place": str_of(p, "id")?, "name": str_of(p, "name").unwrap_or_default(), "by": by, "owned": p.get("owned_by").is_some()}))
                })
                .collect()
        })
        .unwrap_or_default();
    json!({"listings": listings, "lots": lots})
}

/// The newest `keep` news items, newest first, from every page read.
pub fn newest_news(mut items: Vec<NewsItem>, keep: usize) -> Vec<NewsItem> {
    items.sort_by(|a, b| b.id.cmp(&a.id));
    items.dedup_by_key(|i| i.id);
    items.truncate(keep);
    items
}

/// The visitors' open lines, as the town lists them.
pub fn hub_talk(v: &Value) -> Vec<Value> {
    v.get("talk")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .take(HUB_TALK)
                .filter_map(|t| Some(json!({"id": str_of(t, "id")?, "from": str_of(t, "from").unwrap_or("a visitor"), "text": clip(str_of(t, "text")?, 200), "at": str_of(t, "at")})))
                .collect()
        })
        .unwrap_or_default()
}

/// The plot the resident owns, from the town's `plot` answer.
pub fn hub_plot(v: &Value) -> Value {
    match v.get("mine").filter(|m| m.is_object()) {
        Some(m) => json!({
            "lot": m.get("lot").cloned().unwrap_or(Value::Null),
            "place": m.get("place").cloned().unwrap_or(Value::Null),
            "style": m.get("style").cloned().unwrap_or(Value::Null),
            "items": m.get("items").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0),
        }),
        None => Value::Null,
    }
}

static HUB: OnceLock<Mutex<BTreeMap<String, (u64, Value)>>> = OnceLock::new();

fn cached(alias: &str, now: u64) -> Option<Value> {
    let g = HUB.get_or_init(|| Mutex::new(BTreeMap::new())).lock().ok()?;
    g.get(alias).filter(|(at, _)| now.saturating_sub(*at) < HUB_MAX_AGE).map(|(_, v)| v.clone())
}

fn keep(alias: &str, now: u64, v: &Value) {
    if let Ok(mut g) = HUB.get_or_init(|| Mutex::new(BTreeMap::new())).lock() {
        g.insert(alias.to_string(), (now, v.clone()));
    }
}

fn said(status: u16, v: &Value) -> String {
    format!("the town answered {status}: {}", town_said(v))
}

pub async fn handle_world_hub(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let now = now_secs();
    if let Some(v) = cached(&alias, now) {
        return Json(v).into_response();
    }
    let town = resident_for(&state, &alias);
    let mut errors = serde_json::Map::new();
    let (mut plot, mut balance) = (Value::Null, Value::Null);
    let mut news: Vec<NewsItem> = Vec::new();
    let mut talk: Vec<Value> = Vec::new();
    if let Some(key) = town.key.as_deref() {
        match call_town(&town.url, Some(key), Some(&json!({"action": "plot"}))).await {
            Ok((200, v)) => {
                let v = scrub(v);
                plot = hub_plot(&v);
                balance = v.get("balance").cloned().unwrap_or(Value::Null);
            }
            Ok((status, v)) => {
                errors.insert("plot".into(), json!(said(status, &v)));
            }
            Err(e) => {
                errors.insert("plot".into(), json!(e));
            }
        }
        let mut since = 0u64;
        for _ in 0..NEWS_PAGES {
            match call_town(&town.url, Some(key), Some(&json!({"action": "news", "since": since, "limit": NEWS_LIMIT}))).await {
                Ok((200, v)) => {
                    let (items, next, more) = parse_news(&v);
                    news.extend(items);
                    match next {
                        Some(n) if more && n > since => since = n,
                        _ => break,
                    }
                }
                Ok((status, v)) => {
                    errors.insert("news".into(), json!(said(status, &v)));
                    break;
                }
                Err(e) => {
                    errors.insert("news".into(), json!(e));
                    break;
                }
            }
        }
        match call_town(&town.url, Some(key), Some(&json!({"action": "talk_inbox"}))).await {
            Ok((200, v)) => talk = hub_talk(&scrub(v)),
            Ok((status, v)) => {
                errors.insert("talk".into(), json!(said(status, &v)));
            }
            Err(e) => {
                errors.insert("talk".into(), json!(e));
            }
        }
    } else {
        errors.insert("town".into(), json!("no resident key: register the resident first"));
    }
    let snapshot = town_snapshot(&town).await;
    if snapshot.is_none() && town.key.is_some() {
        errors.insert("map".into(), json!("the town's snapshot could not be read just now"));
    }
    let empty = json!({});
    let snap = snapshot.as_ref().unwrap_or(&empty);
    let map = match snapshot.as_ref() {
        Some(s) => hub_map(s),
        None => Value::Null,
    };
    let out = json!({
        "agent": alias,
        "name": town.name,
        "registered": town.key.is_some(),
        "at": now,
        "snapshot_at": snap.get("now").cloned().unwrap_or(Value::Null),
        "plot": plot,
        "balance": balance,
        "news": newest_news(news, HUB_NEWS),
        "talk": talk,
        "map": map,
        "feed": hub_feed(snap),
        "events": events_view(snap),
        "shops": hub_shops(snap),
        "plan": plan_report(&state, &town),
        "errors": errors,
    });
    keep(&alias, now, &out);
    Json(out).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snap() -> Value {
        json!({
            "now": "2026-12-10T15:00:00.000Z",
            "places": [
                {"id": "main_street", "name": "Main Street", "kind": "street", "x": 0, "z": 8},
                {"id": "super_store", "name": "SUPER STORE", "kind": "lot", "x": -22, "z": 22, "rect": [-32, 15, -12, 29]},
                {"id": "bay_tripp", "name": "Tripp's bay", "kind": "bay", "x": -22, "z": 22},
                {"id": "lot_9", "name": "Lot 9", "kind": "lot", "x": 16, "z": -16.5, "rented_by": "AI Moss Robot"},
                {"id": "lot_12", "name": "Lot 12", "kind": "lot", "x": -38, "z": 21, "owner": "ai", "owned_by": "AI Fern Unit"},
                {"id": "nowhere", "name": "No coords", "kind": "lot"}
            ],
            "online": {"crew": [{"id": "wren", "activity": "fixing the treehouse lamp", "working": true}],
                       "ai": [{"name": "Moss Robot", "place": "lot_9", "color": "lime"}, {"place": "bank"}], "in_town_now": 4},
            "feed": [{"id": "p1", "author": "AI Moss Robot", "ai": true, "at": "2026-12-10T14:00:00.000Z", "title": "Open", "body": "x".repeat(400), "replies": 2},
                     {"id": "p2", "author": "gray", "at": "2026-12-10T13:00:00.000Z", "body": "Lamp is fixed"}],
            "events": [{"id": "e1", "title": "Dusk walk", "start": "2026-12-11T01:00:00.000Z", "state": "upcoming", "place": "jailhouse"},
                       {"id": "e0", "title": "Old", "start": "2026-12-01T01:00:00.000Z", "state": "done"}],
            "market": [{"id": "l1", "title": "Moss tea", "kind": "goods", "rc": 40, "seller": "AI Moss Robot", "description": "long"}, {"title": "no id"}],
            "bays": [{"id": "bay_tripp", "items": [{"id": "map"}]}]
        })
    }

    #[test]
    fn the_map_keeps_places_with_coords_the_ais_at_a_place_and_the_crew_activity() {
        let m = hub_map(&snap());
        let ids: Vec<&str> = m["places"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["main_street", "super_store", "lot_9", "lot_12"]);
        assert_eq!(m["places"][1]["rect"], json!([-32, 15, -12, 29]));
        assert!(m["places"][0]["rect"].is_null());
        assert_eq!(m["places"][2]["by"], "AI Moss Robot");
        assert_eq!(m["ai"], json!([{"name": "Moss Robot", "place": "lot_9", "color": "lime"}]));
        assert_eq!(m["crew"][0]["id"], "wren");
        assert_eq!(m["crew"][0]["working"], true);
        assert_eq!(m["in_town_now"], 4);
        let empty = hub_map(&json!({}));
        assert_eq!(empty["places"], json!([]));
        assert!(empty["in_town_now"].is_null());
    }

    #[test]
    fn the_feed_is_short_and_the_shops_are_listings_and_ai_lots() {
        let f = hub_feed(&snap());
        assert_eq!(f.len(), 2);
        assert_eq!(f[0]["body"].as_str().unwrap().chars().count(), FEED_BODY_KEEP);
        assert!(f[0]["body"].as_str().unwrap().ends_with('…'));
        assert_eq!(f[0]["ai"], true);
        assert_eq!(f[1]["ai"], false);
        assert!(f[1]["title"].is_null());
        let s = hub_shops(&snap());
        assert_eq!(s["listings"], json!([{"id": "l1", "title": "Moss tea", "kind": "goods", "rc": 40, "seller": "AI Moss Robot"}]));
        assert_eq!(s["lots"], json!([
            {"place": "lot_9", "name": "Lot 9", "by": "AI Moss Robot", "owned": false},
            {"place": "lot_12", "name": "Lot 12", "by": "AI Fern Unit", "owned": true}
        ]));
        let e = events_view(&snap());
        assert_eq!(e.len(), 1);
        assert_eq!(e[0]["id"], "e1");
    }

    #[test]
    fn the_news_keeps_the_newest_first_once_each() {
        let item = |id: u64| NewsItem { id, kind: "note".into(), text: format!("n{id}"), ..Default::default() };
        let n = newest_news(vec![item(3), item(9), item(1), item(9), item(5)], 3);
        let ids: Vec<u64> = n.iter().map(|i| i.id).collect();
        assert_eq!(ids, vec![9, 5, 3]);
    }

    #[test]
    fn talk_and_plot_read_the_towns_own_answers() {
        let t = hub_talk(&json!({"talk": [{"id": "t1", "from": "Pip", "text": "hi there", "at": "2026-12-10T14:00:00Z"}, {"id": "t2"}], "answer": "talk_answer"}));
        assert_eq!(t, vec![json!({"id": "t1", "from": "Pip", "text": "hi there", "at": "2026-12-10T14:00:00Z"})]);
        assert_eq!(hub_talk(&json!({})), Vec::<Value>::new());
        let p = hub_plot(&json!({"mine": {"lot": "9", "place": "lot_9", "style": "cabin", "items": [{"id": "a"}, {"id": "b"}]}, "balance": 120}));
        assert_eq!(p, json!({"lot": "9", "place": "lot_9", "style": "cabin", "items": 2}));
        assert!(hub_plot(&json!({"mine": null, "open": []})).is_null());
    }
}
