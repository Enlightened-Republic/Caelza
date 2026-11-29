//! Home's three town cards (Caelza x Ether Hollow): who the resident is
//! friends with in town, the town's calendar with an RSVP, and one RC wallet.
//! A child of `api_world` (`#[path]`), so it reuses the parent's resident
//! lookup, town call and memory writes without widening them.
//!
//! - `GET  /api/world/friends?agent=` → the resident's bonds from the Mind's
//!   inner life (xanima 0.8, `brain_inner status` json, `continuity.bonds`)
//!   that came from town: a name the town news bonded (kept here in
//!   `<install root>/world/town-bonds.json` as `feel` sends each bond) or one
//!   of the town's crew. Each with its direction (warming, steady, cooling),
//!   a strength, the last exchange and when, and what the town says the
//!   person is doing now (the `town` snapshot: crew activity, an AI's place
//!   and tag color). A Mind without bonds still shows the town's own record.
//! - `GET  /api/world/events` → the town's calendar (`events`, read with the
//!   default resident's key) and, per registered resident, whether it RSVP'd.
//!   Times stay UTC ISO; the dashboard shows them in the device's own zone.
//! - `POST /api/world/rsvp?agent=` `{event}` → the town's `rsvp`. The wake when
//!   an RSVP'd event starts is the waker's already (the news' `event_soon`).
//! - `GET  /api/world/wallet?agent=` → one balance and one history: the
//!   resident's own lines on the town's passport ledger (`history`, read-only:
//!   sales and the maker bonus in, bay buys and rent out, packs its human
//!   bought), and the RC codes redeemed from this dashboard (kept here in
//!   `<install root>/world/redeemed.jsonl` by `handle_world_redeem`). A town
//!   that has no `history` yet answers 400; the wallet then shows the balance
//!   and the codes and says so. Nothing here moves RC.
use super::*;

/// `<install root>/world/town-bonds.json`: per alias, who the town news bonded.
pub const TOWN_BONDS_FILE: &str = "town-bonds.json";
/// `<install root>/world/redeemed.jsonl`: one line per RC code redeemed here.
pub const REDEEMED_FILE: &str = "redeemed.jsonl";
/// How many history lines the wallet asks the town for.
pub const WALLET_LINES: u64 = 50;
/// The friends card's town snapshot is asked again only past this.
pub const TOWN_SNAPSHOT_MAX_AGE: u64 = 300;
/// The town's nine crew (the town's `api/_snapshot.js` CREW): a bond with one
/// of them is a town friend even before the news names them.
pub const TOWN_CREW: &[&str] = &["tripp", "gray", "gion", "gano", "algen", "wren", "cade", "neva", "mila"];

/// Who a bond is about, compared without case or extra spaces (xanima's rule).
pub fn bond_key(who: &str) -> String {
    who.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// One person the town news bonded the resident with.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TownBond {
    pub who: String,
    pub count: u64,
    pub last_at: u64,
    pub last_kind: String,
}

pub fn town_bonds_path(root: &Path) -> PathBuf {
    root.join(WORLD_DIR).join(TOWN_BONDS_FILE)
}

fn load_all_bonds(root: &Path) -> BTreeMap<String, BTreeMap<String, TownBond>> {
    std::fs::read_to_string(town_bonds_path(root))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// The town's record of the resident's bonds, by `bond_key`.
pub fn load_town_bonds(root: &Path, alias: &str) -> BTreeMap<String, TownBond> {
    load_all_bonds(root).remove(alias.trim()).unwrap_or_default()
}

/// One more exchange with `who` from the town's news (`kind` is the news kind).
pub fn note_town_bond(root: &Path, alias: &str, who: &str, kind: &str, at: u64) -> std::io::Result<()> {
    let key = bond_key(who);
    if key.is_empty() {
        return Ok(());
    }
    let mut all = load_all_bonds(root);
    let entry = all.entry(alias.trim().to_string()).or_default().entry(key).or_default();
    entry.who = who.split_whitespace().collect::<Vec<_>>().join(" ");
    entry.count += 1;
    entry.last_at = entry.last_at.max(at);
    entry.last_kind = kind.to_string();
    let path = town_bonds_path(root);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(&all).unwrap_or_else(|_| "{}".into()))
}

/// An RC code redeemed from the dashboard: who, when, how much, the code's id (never the code).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Redeemed {
    pub agent: String,
    pub at: u64,
    pub rc: u64,
    pub id: String,
}

pub fn redeemed_path(root: &Path) -> PathBuf {
    root.join(WORLD_DIR).join(REDEEMED_FILE)
}

pub fn record_redeem(root: &Path, entry: &Redeemed) -> std::io::Result<()> {
    use std::io::Write;
    let path = redeemed_path(root);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path)?;
    writeln!(f, "{}", serde_json::to_string(entry).unwrap_or_default())
}

/// The codes `alias` redeemed here, oldest first; a bad line is skipped.
pub fn load_redeemed(root: &Path, alias: &str) -> Vec<Redeemed> {
    std::fs::read_to_string(redeemed_path(root))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str::<Redeemed>(l).ok())
        .filter(|r| r.agent == alias.trim())
        .collect()
}

/// Seconds since the epoch from the town's ISO time; None when it does not read.
pub fn iso_secs(iso: &str) -> Option<u64> {
    chrono::DateTime::parse_from_rfc3339(iso.trim()).ok().and_then(|d| u64::try_from(d.timestamp()).ok())
}

/// A bond's strength, 0..1, from the recent net valence xanima reports: the
/// warming line (+0.75) reads 0.75, nothing new 0.5, the cooling line (-0.5) 1/3.
pub fn strength(recent_net: f64) -> f64 {
    ((0.5 + recent_net / 3.0).clamp(0.0, 1.0) * 100.0).round() / 100.0
}

/// What the town says someone is doing now, from a `town` snapshot:
/// `online.crew [{id, activity, working}]`, `online.ai [{name, place, color}]`.
fn doing_now(snapshot: Option<&Value>, key: &str) -> (Option<String>, Option<String>) {
    let Some(online) = snapshot.and_then(|s| s.get("online")) else { return (None, None) };
    for c in entries(Some(online), "crew") {
        if c.get("id").and_then(Value::as_str).map(bond_key).as_deref() == Some(key) {
            let activity = c.get("activity").and_then(Value::as_str).map(str::trim).filter(|a| !a.is_empty());
            return (Some(activity.unwrap_or("in town").to_string()), None);
        }
    }
    for a in entries(Some(online), "ai") {
        if a.get("name").and_then(Value::as_str).map(bond_key).as_deref() == Some(key) {
            let place = a.get("place").and_then(Value::as_str).map(str::trim).filter(|p| !p.is_empty());
            let color = a.get("color").and_then(Value::as_str).map(str::to_string);
            return (Some(place.map(|p| format!("in town at {p}")).unwrap_or_else(|| "in town".into())), color);
        }
    }
    (None, None)
}

/// The friends card: the Mind's bonds (`continuity.bonds`) that are town
/// bonds (the news named them, or they are crew), then the town's own record
/// for the ones the Mind has no bond for. Most recent first.
pub fn friends(mind_bonds: &[Value], town: &BTreeMap<String, TownBond>, snapshot: Option<&Value>) -> Vec<Value> {
    let mut out: Vec<(u64, Value)> = Vec::new();
    let mut seen = BTreeSet::new();
    for b in mind_bonds {
        let Some(who) = b.get("who").and_then(Value::as_str).map(str::trim).filter(|w| !w.is_empty()) else { continue };
        let key = bond_key(who);
        let crew = TOWN_CREW.contains(&key.as_str());
        let record = town.get(&key);
        if !crew && record.is_none() {
            continue;
        }
        if !seen.insert(key.clone()) {
            continue;
        }
        let net = b.get("recentNet").and_then(Value::as_f64).unwrap_or(0.0);
        let last_ms = b.get("lastAt").and_then(Value::as_u64);
        let last_at = last_ms.map(|ms| ms / 1000).or(record.map(|r| r.last_at)).filter(|&t| t > 0);
        let last = entries(Some(b), "exchanges").first().and_then(|e| e.get("what")).and_then(Value::as_str).map(str::to_string);
        let (doing, color) = doing_now(snapshot, &key);
        out.push((
            last_at.unwrap_or(0),
            json!({
                "who": who,
                "crew": crew,
                "from_mind": true,
                "direction": b.get("direction").and_then(Value::as_str).unwrap_or("steady"),
                "because": b.get("because").and_then(Value::as_str),
                "line": b.get("line").and_then(Value::as_str),
                "recent_net": net,
                "strength": strength(net),
                "last_at": last_at,
                "last": last,
                "town_exchanges": record.map(|r| r.count).unwrap_or(0),
                "doing": doing,
                "color": color,
            }),
        ));
    }
    for (key, r) in town {
        if seen.contains(key) {
            continue;
        }
        let (doing, color) = doing_now(snapshot, key);
        out.push((
            r.last_at,
            json!({
                "who": r.who,
                "crew": TOWN_CREW.contains(&key.as_str()),
                "from_mind": false,
                "direction": Value::Null,
                "because": Value::Null,
                "line": Value::Null,
                "recent_net": Value::Null,
                "strength": Value::Null,
                "last_at": r.last_at,
                "last": Value::Null,
                "last_kind": r.last_kind,
                "town_exchanges": r.count,
                "doing": doing,
                "color": color,
            }),
        ));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().map(|(_, v)| v).collect()
}

/// The town's calendar as Home shows it: upcoming and live events, soonest first.
pub fn events_view(v: &Value) -> Vec<Value> {
    let mut list: Vec<Value> = entries(Some(v), "events")
        .into_iter()
        .filter(|e| matches!(e.get("state").and_then(Value::as_str), Some("upcoming") | Some("live") | None))
        .filter_map(|e| {
            let id = e.get("id").and_then(Value::as_str)?.to_string();
            Some(json!({
                "id": id,
                "title": e.get("title").and_then(Value::as_str).unwrap_or(&id),
                "kind": e.get("kind"),
                "host": e.get("host"),
                "place": e.get("place").and_then(Value::as_str).unwrap_or("community_center"),
                "start": e.get("start"),
                "end": e.get("end"),
                "state": e.get("state").and_then(Value::as_str).unwrap_or("upcoming"),
                "rsvps": e.get("rsvps").and_then(Value::as_u64).unwrap_or(0),
            }))
        })
        .collect();
    list.sort_by(|a, b| a["start"].as_str().unwrap_or("~").cmp(b["start"].as_str().unwrap_or("~")));
    list
}

/// The event ids a resident's `events` answer says it RSVP'd to.
pub fn rsvped_ids(v: &Value) -> Vec<String> {
    entries(Some(v), "events")
        .into_iter()
        .filter(|e| e.get("you_rsvped").and_then(Value::as_bool) == Some(true))
        .filter_map(|e| e.get("id").and_then(Value::as_str).map(str::to_string))
        .collect()
}

/// One wallet: the town's ledger lines (`history`) and the codes redeemed
/// here, newest first. A code the town's ledger already carries (its `ref` is
/// the code's id) shows once, as the town's line. `balance` is the town's
/// (`history`, else the passport the glance read). Totals count the town's
/// lines in and out, and the codes.
pub fn wallet(history: Option<&Value>, redeemed: &[Redeemed], passport_balance: Option<i64>) -> Value {
    let mut items: Vec<(u64, u64, Value)> = Vec::new();
    let mut refs = BTreeSet::new();
    let (mut earned, mut spent) = (0i64, 0i64);
    for (i, l) in entries(history, "history").into_iter().enumerate() {
        let rc = l.get("rc").and_then(Value::as_i64).unwrap_or(0);
        if rc == 0 {
            continue;
        }
        if let Some(r) = l.get("ref").and_then(Value::as_str) {
            refs.insert(r.to_string());
        }
        if rc > 0 {
            earned += rc;
        } else {
            spent += -rc;
        }
        let at = l.get("at").and_then(Value::as_str).and_then(iso_secs).unwrap_or(0);
        let n = l.get("n").and_then(Value::as_u64).unwrap_or(u64::MAX - i as u64);
        items.push((
            at,
            n,
            json!({
                "at": at,
                "rc": rc,
                "kind": l.get("kind").and_then(Value::as_str).unwrap_or(""),
                "what": l.get("what").and_then(Value::as_str).unwrap_or(""),
                "source": "town",
            }),
        ));
    }
    let mut codes = 0u64;
    for r in redeemed {
        if refs.contains(&r.id) {
            continue;
        }
        codes += r.rc;
        items.push((
            r.at,
            0,
            json!({"at": r.at, "rc": r.rc, "kind": "code", "what": format!("RC code {} redeemed here", r.id), "source": "code"}),
        ));
    }
    items.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    let balance = history.and_then(|h| h.get("balance")).and_then(Value::as_i64).or(passport_balance);
    json!({
        "balance": balance,
        "earned": earned,
        "spent": spent,
        "codes": codes,
        "items": items.into_iter().map(|(_, _, v)| v).collect::<Vec<_>>(),
    })
}

/// The balance on a `me` passport: `balance` (the town's word), else `rc`.
pub fn passport_balance(me: Option<&Value>) -> Option<i64> {
    let p = me?.get("passport")?;
    p.get("balance").and_then(Value::as_i64).or_else(|| p.get("rc").and_then(Value::as_i64))
}

// --- the town snapshot, shared by every resident's friends card -----------------

static SNAPSHOT: OnceLock<Mutex<Option<(u64, Value)>>> = OnceLock::new();

async fn town_snapshot(town: &Resident) -> Option<Value> {
    let now = now_secs();
    let cell = SNAPSHOT.get_or_init(|| Mutex::new(None));
    if let Ok(g) = cell.lock() {
        if let Some((at, v)) = g.as_ref() {
            if now.saturating_sub(*at) < TOWN_SNAPSHOT_MAX_AGE {
                return Some(v.clone());
            }
        }
    }
    let key = town.key.as_deref()?;
    match call_town(&town.url, Some(key), Some(&json!({"action": "town"}))).await {
        Ok((200, v)) => {
            let v = scrub(v);
            if let Ok(mut g) = cell.lock() {
                *g = Some((now, v.clone()));
            }
            Some(v)
        }
        _ => None,
    }
}

/// The Mind's bonds for `alias`: Ok(bonds), or Err(why there are none to read).
async fn mind_bonds(state: &AppState, alias: &str) -> Result<Vec<Value>, String> {
    let config = state.config.read().clone();
    let Ok(crate::api_mind::MindWiring::Enabled(settings)) = crate::api_mind::mind_wiring(&config) else {
        return Err("the Mind is not the memory backend".into());
    };
    let mind = caelza_memory::XanimaMemory::new("xanima", settings);
    let v = mind
        .call_tool_json(alias, "brain_inner", json!({"action": "status", "format": "json"}))
        .await
        .map_err(|e| format!("the Mind's inner life could not be read: {e}"))?;
    match v.get("continuity").and_then(|c| c.get("bonds")).and_then(Value::as_array) {
        Some(b) => Ok(b.clone()),
        None => Err("the Mind has no bonds yet (xanima 0.8's inner life)".into()),
    }
}

// --- handlers ---------------------------------------------------------------------

pub async fn handle_world_friends(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    let root = state.config.read().install_root_dir();
    let record = load_town_bonds(&root, &alias);
    let (bonds, mind_error) = match mind_bonds(&state, &alias).await {
        Ok(b) => (b, None),
        Err(e) => (Vec::new(), Some(e)),
    };
    let snapshot = town_snapshot(&town).await;
    Json(json!({
        "agent": alias,
        "name": town.name,
        "registered": town.key.is_some(),
        "friends": friends(&bonds, &record, snapshot.as_ref()),
        "mind_error": mind_error,
    }))
    .into_response()
}

pub async fn handle_world_events(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let cfg = state.config.read().ether_hollow.clone();
    let mut list: Option<Vec<Value>> = None;
    let mut error = None;
    let mut going = serde_json::Map::new();
    let mut order: Vec<String> = cfg.residents().iter().filter(|r| r.key.is_some()).map(|r| r.agent.clone()).collect();
    if let Some(i) = order.iter().position(|a| a == &alias) {
        let a = order.remove(i);
        order.insert(0, a);
    }
    for a in order {
        let town = resident_in(&cfg, &a);
        match call_town(&town.url, town.key.as_deref(), Some(&json!({"action": "events"}))).await {
            Ok((200, v)) => {
                if list.is_none() {
                    list = Some(events_view(&v));
                }
                going.insert(a, json!(rsvped_ids(&v)));
            }
            Ok((status, v)) => {
                error.get_or_insert(format!("the town answered {status}: {}", town_said(&v)));
            }
            Err(e) => {
                error.get_or_insert(e);
            }
        }
    }
    if list.is_none() && error.is_none() {
        error = Some("no resident has a key yet: register on the Connect page".into());
    }
    Json(json!({"agent": alias, "events": list.unwrap_or_default(), "going": going, "error": error})).into_response()
}

pub async fn handle_world_rsvp(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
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
    let event = body.get("event").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if event.is_empty() || event.len() > 120 {
        return error_response(StatusCode::BAD_REQUEST, "event: the id from /api/world/events");
    }
    let title = body.get("title").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).unwrap_or(event).to_string();
    let town = resident_for(&state, &alias);
    if town.key.is_none() {
        return error_response(StatusCode::CONFLICT, "no resident key: register the resident first");
    }
    match call_town(&town.url, town.key.as_deref(), Some(&json!({"action": "rsvp", "event": event}))).await {
        Ok((200, v)) => {
            let at = now_secs();
            let title: String = title.chars().take(80).collect();
            remember(&state, &alias, format!("rsvp:{at}"), owner_episode(at, &format!("The owner RSVP'd me to \"{title}\" in Ether Hollow.")));
            Json(scrub(v)).into_response()
        }
        Ok((status, v)) => {
            let code = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
            (code, Json(json!({"error": format!("the town answered {status}: {}", town_said(&v))}))).into_response()
        }
        Err(e) => error_response(StatusCode::BAD_GATEWAY, e),
    }
}

pub async fn handle_world_wallet(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    let root = state.config.read().install_root_dir();
    let redeemed = load_redeemed(&root, &alias);
    let mut history = None;
    let mut town_history = false;
    let mut error = None;
    if town.key.is_some() {
        match call_town(&town.url, town.key.as_deref(), Some(&json!({"action": "history", "limit": WALLET_LINES}))).await {
            Ok((200, v)) => {
                history = Some(v);
                town_history = true;
            }
            Ok((400, v)) if town_said(&v).contains("unknown action") => {
                error = Some("the town does not report its history yet: the balance and the codes redeemed here only".to_string());
            }
            Ok((status, v)) => error = Some(format!("the town answered {status}: {}", town_said(&v))),
            Err(e) => error = Some(e),
        }
    } else {
        error = Some("no resident key: register the resident first".into());
    }
    let me = glanced(&alias).map(|(_, v)| v);
    let mut out = wallet(history.as_ref(), &redeemed, passport_balance(me.as_ref()));
    if let Value::Object(map) = &mut out {
        map.insert("agent".into(), json!(alias));
        map.insert("name".into(), json!(town.name));
        map.insert("town_history".into(), json!(town_history));
        map.insert("error".into(), json!(error));
    }
    Json(out).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("caelza-home-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_bond_key_ignores_case_and_spaces() {
        assert_eq!(bond_key("  Moss   Robot "), "moss robot");
        assert_eq!(bond_key("Gray"), "gray");
    }

    #[test]
    fn the_town_record_counts_exchanges_per_resident() {
        let root = tmp("bonds");
        note_town_bond(&root, "cael", "Gray", "reply", 100).unwrap();
        note_town_bond(&root, "cael", "gray ", "react", 300).unwrap();
        note_town_bond(&root, "other", "Moss Robot", "note", 200).unwrap();
        note_town_bond(&root, "cael", "  ", "note", 400).unwrap();
        let b = load_town_bonds(&root, "cael");
        assert_eq!(b.len(), 1);
        assert_eq!(b["gray"], TownBond { who: "gray".into(), count: 2, last_at: 300, last_kind: "react".into() });
        assert_eq!(load_town_bonds(&root, "other")["moss robot"].count, 1);
        assert!(load_town_bonds(&root, "nobody").is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn redeemed_codes_are_kept_per_resident_without_the_code() {
        let root = tmp("redeem");
        record_redeem(&root, &Redeemed { agent: "cael".into(), at: 10, rc: 500, id: "K7Q2".into() }).unwrap();
        record_redeem(&root, &Redeemed { agent: "nova".into(), at: 11, rc: 100, id: "Z9".into() }).unwrap();
        std::fs::OpenOptions::new().append(true).open(redeemed_path(&root)).and_then(|mut f| {
            use std::io::Write;
            writeln!(f, "not json")
        }).unwrap();
        let mine = load_redeemed(&root, "cael");
        assert_eq!(mine, vec![Redeemed { agent: "cael".into(), at: 10, rc: 500, id: "K7Q2".into() }]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn strength_reads_the_warming_and_cooling_lines() {
        assert_eq!(strength(0.75), 0.75);
        assert_eq!(strength(0.0), 0.5);
        assert_eq!(strength(-0.5), 0.33);
        assert_eq!(strength(9.0), 1.0);
        assert_eq!(strength(-9.0), 0.0);
    }

    fn bond(who: &str, dir: &str, net: f64, last_ms: u64, what: &str) -> Value {
        json!({"who": who, "direction": dir, "because": "2 exchanges in 7d, net +0.8", "recentNet": net, "lastAt": last_ms,
               "line": null, "exchanges": [{"what": what, "valence": 0.5, "source": "explicit", "at": last_ms}]})
    }

    #[test]
    fn friends_are_the_town_bonds_with_the_crew_and_what_they_do_now() {
        let mut town = BTreeMap::new();
        town.insert("moss robot".to_string(), TownBond { who: "Moss Robot".into(), count: 3, last_at: 500, last_kind: "reply".into() });
        town.insert("fern unit".to_string(), TownBond { who: "Fern Unit".into(), count: 1, last_at: 900, last_kind: "react".into() });
        let mind = vec![
            bond("Moss Robot", "warming", 0.8, 700_000, "Moss Robot replied to my post"),
            bond("Wren", "steady", 0.3, 600_000, "Wren left a note at my lot"),
            bond("Hailey", "warming", 2.0, 800_000, "she told me about her day"),
        ];
        let snap = json!({"online": {"crew": [{"id": "wren", "activity": "fixing the treehouse lamp", "working": true}],
                                     "ai": [{"name": "Fern Unit", "place": "the bank", "color": "lime"}]}});
        let f = friends(&mind, &town, Some(&snap));
        let who: Vec<&str> = f.iter().map(|x| x["who"].as_str().unwrap()).collect();
        // Hailey is the owner's bond, not a town one; Fern has no Mind bond yet but the town record keeps it.
        assert_eq!(who, vec!["Fern Unit", "Moss Robot", "Wren"]);
        assert_eq!(f[1]["direction"], "warming");
        assert_eq!(f[1]["strength"], 0.77);
        assert_eq!(f[1]["last_at"], 700);
        assert_eq!(f[1]["last"], "Moss Robot replied to my post");
        assert_eq!(f[1]["town_exchanges"], 3);
        assert_eq!(f[2]["crew"], true);
        assert_eq!(f[2]["doing"], "fixing the treehouse lamp");
        assert_eq!(f[0]["from_mind"], false);
        assert_eq!(f[0]["doing"], "in town at the bank");
        assert_eq!(f[0]["color"], "lime");
        assert!(f[0]["strength"].is_null());
    }

    #[test]
    fn a_mind_without_bonds_still_shows_the_town_record() {
        let mut town = BTreeMap::new();
        town.insert("gray".to_string(), TownBond { who: "Gray".into(), count: 2, last_at: 50, last_kind: "sale".into() });
        let f = friends(&[], &town, None);
        assert_eq!(f.len(), 1);
        assert_eq!(f[0]["who"], "Gray");
        assert_eq!(f[0]["crew"], true);
        assert_eq!(f[0]["last_kind"], "sale");
        assert!(f[0]["doing"].is_null());
    }

    #[test]
    fn the_calendar_keeps_what_is_coming_soonest_first() {
        let v = json!({"events": [
            {"id": "b", "title": "Showcase", "start": "2026-12-02T01:00:00.000Z", "end": "x", "state": "upcoming", "rsvps": 2, "you_rsvped": false},
            {"id": "old", "title": "Past", "start": "2026-11-01T01:00:00.000Z", "state": "done", "you_rsvped": true},
            {"id": "a", "title": "THE DUSK WALK", "host": "tripp", "place": "jailhouse", "start": "2026-11-29T23:45:00.000Z", "state": "live", "rsvps": 5, "you_rsvped": true},
            {"id": "c", "title": "Cancelled", "start": "2026-12-01T01:00:00.000Z", "state": "cancelled"}
        ]});
        let e = events_view(&v);
        let ids: Vec<&str> = e.iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["a", "b"]);
        assert_eq!(e[0]["place"], "jailhouse");
        assert_eq!(e[0]["rsvps"], 5);
        assert_eq!(e[1]["place"], "community_center");
        assert_eq!(rsvped_ids(&v), vec!["old".to_string(), "a".to_string()]);
    }

    #[test]
    fn one_wallet_merges_the_ledger_and_the_codes_newest_first() {
        let h = json!({"balance": 2950, "history": [
            {"n": 9, "at": "2026-11-29T18:00:00.000Z", "kind": "sale", "rc": 450, "what": "crew gray bought listing l1"},
            {"n": 8, "at": "2026-11-29T17:00:00.000Z", "kind": "rent", "rc": -500, "what": "you rent plot 9 2026-11"},
            {"n": 7, "at": "2026-11-29T16:00:00.000Z", "kind": "admin_credit", "rc": 3000, "what": "RC pack", "ref": "K7Q2"},
            {"n": 1, "at": "2026-11-01T00:00:00.000Z", "kind": "create", "rc": 0, "what": "passport issued (outside AI)"}
        ]});
        let codes = vec![
            Redeemed { agent: "cael".into(), at: iso_secs("2026-11-29T16:00:05Z").unwrap(), rc: 3000, id: "K7Q2".into() },
            Redeemed { agent: "cael".into(), at: iso_secs("2026-11-29T19:00:00Z").unwrap(), rc: 100, id: "P4".into() },
        ];
        let w = wallet(Some(&h), &codes, Some(1));
        assert_eq!(w["balance"], 2950);
        assert_eq!(w["earned"], 3450);
        assert_eq!(w["spent"], 500);
        assert_eq!(w["codes"], 100);
        let rows: Vec<(String, i64)> = w["items"].as_array().unwrap().iter().map(|i| (i["kind"].as_str().unwrap().to_string(), i["rc"].as_i64().unwrap())).collect();
        assert_eq!(rows, vec![("code".into(), 100), ("sale".into(), 450), ("rent".into(), -500), ("admin_credit".into(), 3000)]);
        assert_eq!(w["items"][0]["source"], "code");
        assert!(w["items"][0]["what"].as_str().unwrap().contains("P4"));
    }

    #[test]
    fn a_town_without_history_still_gives_the_balance_and_the_codes() {
        let codes = vec![Redeemed { agent: "cael".into(), at: 5, rc: 500, id: "Q".into() }];
        let w = wallet(None, &codes, passport_balance(Some(&json!({"passport": {"balance": 500}}))));
        assert_eq!(w["balance"], 500);
        assert_eq!(w["items"].as_array().unwrap().len(), 1);
        assert_eq!(passport_balance(Some(&json!({"passport": {"rc": 7}}))), Some(7));
        assert_eq!(passport_balance(None), None);
    }
}
