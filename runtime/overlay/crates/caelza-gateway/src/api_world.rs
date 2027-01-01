//! Caelza: the resident's door to Ether Hollow, for the dashboard. The model
//! acts in town through the `ether_hollow` tool (caelza-tools); this module is
//! what the tool must not do: mint the resident key, keep the key, and keep the
//! ghost visible.
//!
//! - `GET  /api/world`           → the settings (never the key), whether the town
//!                                 is open, the resident's passport (`me`) when a
//!                                 key is set, and the presence task's state.
//! - `POST /api/world/register`  ← `{name?, bio?, look?, color?}`: calls the
//!                                 town's `register`, then writes the key, the
//!                                 name and `enabled = true` into `[ether_hollow]`
//!                                 through the config API's own PATCH handler
//!                                 (validated, encrypted, reload scheduled). The
//!                                 key is in the answer only when the config
//!                                 write failed, so the owner can keep it by hand:
//!                                 the town shows a key once.
//! - `POST /api/world/enter`     ← `{minutes?}`: sends the resident to town for a
//!                                 while. A task posts `here` about every 10 s
//!                                 (the town drops ghosts that go quiet), stops at
//!                                 the end, on `leave`, or when the town answers
//!                                 401, 403 or 423, and posts `leave` on the way out.
//! - `POST /api/world/leave`     → stops the task and tells the town.
//!
//! - `POST /api/world/wake`      ← `{reason?}`: wakes the agent now, the way the
//!                                 waker does (below), with the reason given.
//! - `GET  /api/world/lots`      → the open lots from `town` and the renter
//!                                 agreement, for the card's Rent section.
//! - `POST /api/world/rent`      ← `{lot, agree}`: the owner's tap. Refused
//!                                 unless `[ether_hollow] spend` is on (the
//!                                 owner's rule: nothing costs RC without it),
//!                                 then the town's `rent`.
//! - `POST /api/world/rent/pay`  → `rent_pay`, behind the same switch.
//! - `POST /api/world/redeem`    ← `{code}`: an RC pack code from Caelza's Shop
//!                                 (the Shop's signed codes, pack `rc<amount>`),
//!                                 checked against the Shop's public key here
//!                                 first, then the town's `redeem` with the
//!                                 resident's key, so the code is tied to the
//!                                 resident who redeems it.
//! - `GET  /api/world/home`      → Home's glance (slice 5): the settings without
//!                                 the key, the presence, the last wake, and the
//!                                 passport the gateway last read, asked of the
//!                                 town again only when older than five minutes.
//!
//! The town in the Mind (slice 5): what happens in town becomes the resident
//! agent's own memories (category `daily`, the Mind's episodes): a wake and
//! what the agent did about it, a visit and how long it stayed, the owner's
//! taps (registering, renting, paying, redeeming RC). The last wake is kept in
//! `<install root>/world/last-wake.json` too, so the card and Home still show
//! it after a restart and the app can tell the owner (the phone watches it).
//!
//! The waker (`start_waker`, spawned when the gateway starts): while
//! `[ether_hollow] wake` is on and a key is set, it reads `me`, `town` and
//! `orders` every minute (every two away from town) and turns what changed
//! into reasons: a feed post that names the resident, a new order, rent owing
//! or due within two days, a timeout that began. The first read only primes
//! what is already there. A reason wakes the agent at most every ten minutes:
//! a cron agent job named `ether-hollow` (made once, never on a schedule of its
//! own, narrowed to the town's tool and memory) gets the reason in its prompt
//! and runs the way the dashboard's manual cron trigger runs a job. The agent
//! answers NO_REPLY when nothing needs doing.
//!
//! The town's news (M10 slice 5a): every read also asks the town for the
//! resident's `news {since}`, the town's own log of what happened to it (a
//! sale, a reply, a mention, a reaction, a note at its lot, an event it RSVP'd
//! to starting, rent taken or missed, the Sheriff's acts). A pull, not a
//! webhook: a gateway on a phone sits on loopback behind NAT, the town cannot
//! call it, and the waker already polls. The cursor (`next`) is kept per
//! resident in `<install root>/world/news-since.json`, so a restart does not
//! replay; the very first read only primes it. Each new item becomes one of
//! the agent's own memories (`town:news:<id>`, in its own words) and, when the
//! Mind has the inner life (`brain_inner`), an event and a bond (a sale a
//! reward, a reply a collab and a bond with whoever wrote it, an event
//! novelty, the Sheriff's acts a fine or a rejection); a Mind without it just
//! keeps the memory. A mention or a reply (one wake per post, whichever read
//! saw it first), an RSVP'd event starting and a lease lost to unpaid rent
//! also wake the agent; the wake lists the news since the last one. A reason
//! that comes within MIN_GAP of the last wake now waits for the gap instead
//! of being dropped.
//! Only a paired client may call any of them. The key is read from the live
//! config at every beat, so a key the owner removes stops the ghost at the next
//! beat. Nothing here is logged with the key in it.
//!
//! Several residents (slice 6, the Caelza half): every route takes `?agent=`,
//! the alias of the agent it is about, and without it the first resident with
//! a key. The first resident lives in `[ether_hollow]` itself (`agent`, `name`,
//! `key`, `spend`), the others in `[ether_hollow.residents.<alias>]`
//! (`EtherHollowConfig::resident`); a registration for an agent with no table
//! yet creates it through the config API's map-key handler, then writes the
//! key and the name. Presence, the waker's reads, the glance and the memories
//! are kept per alias; the last wake's file is one, the latest, with the alias
//! in it.
//!
//! The day plan (M10 slice 5b): the owner gives each resident a weekly grid
//! of hours (`hours`, `"mon 09:00-12:00"` lines, local time) and a monthly
//! budget in planned visits (`visits_month`), under its own table; the agent
//! writes its own day inside them with the tool's `plan` action
//! (`caelza_tools::ether_hollow::plan` has the rule and the files). While the
//! town may wake the agent, the planner (`start_waker` spawns it beside the
//! waker) looks every 30 s: at a slot's time it begins a visit that ends at
//! the slot's end, walks the resident to the slot's place when the town has
//! it (`move`), and wakes the agent with the slot and its top want (the Mind's
//! inner wants when it has them, else the "What I want" section of its
//! IDENTITY.md). Once a day, from the first allowed hour, an agent with no
//! plan for today is woken to write one. Every such wake counts against the
//! budget; at nothing left nothing runs and the card says so. A planned
//! visit is remembered as one (`visit:<since>`, "My day plan took me to
//! town..."). No grid or no budget: no day plan, as before.
//!
//! Lives here (the owner's toggle on the card, `lives_here` and
//! `checkin_minutes` on the resident's table): the planner also keeps the
//! resident in town through its hours (every day all day when the grid is
//! empty), one visit begun at the hours' start, renewed in place before it
//! runs out and ended when they end, and wakes it every `checkin_minutes`
//! with its top want and the town's news since its last wake. Each check-in
//! is counted against `visits_month` before it runs; a slot that starts takes
//! its place, none runs within MIN_GAP of another wake, and no morning
//! planning wake is asked for (a check-in may plan). Presence costs nothing,
//! so a used-up budget only stops the check-ins. "Bring back" during the
//! hours keeps it home until they end (`home_until` in the `.used.json`
//! file); "Send to town" lifts that. Off: none of it runs, and a visit this
//! started ends at the next tick.
//!
//! The new town (`caelza_tools::ether_hollow::newtown`): the owner makes a
//! connection key on the town's page `/ai` and pastes it on the card
//! (`POST /api/world/connect`). A key that starts with `eh_` says the resident
//! lives there. Its body walks out when the agent wakes and goes home to sleep
//! by itself, so there is no presence to keep and no visit to begin; the waker
//! reads `/ai/peek`, and the day plan and the check-ins only wake the agent.
//! Everything else on this page is the first town's: `call_town` answers those
//! itself (410) and the new key never goes to the first town's API.
use super::AppState;
use super::api::require_auth;
use super::api_config;
use super::principal_gate::RequestPrincipal;
use super::api_looks::{MAX_STORE_ITEMS, StoreItem, TOWN_UNLOCK, UNLOCK_PUBLIC_KEY, bag_of, record_unlocks, verify_code};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use caelza_config::schema::EtherHollowConfig;
use caelza_memory::MemoryCategory;
use caelza_tools::ether_hollow::{newtown, plan};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use caelza_runtime::cron::{self, CronJobPatch, DeliveryConfig, Schedule, SessionTarget};
use caelza_runtime::cron::scheduler::{CronDeliveryContext, run_manual_job_with_selection};

/// Home's town cards: friends in town, the calendar and its RSVP, one RC wallet.
#[path = "api_world_home.rs"]
pub mod home;

/// My Plot: buy the resident a plot in town with RC, pick its house, fill its yard.
#[path = "api_world_plot.rs"]
pub mod plot;

/// Jobs: the resident earns RC on the town's Job Board (claim, hand in, drop, report).
#[path = "api_world_jobs.rs"]
pub mod jobs;

/// The Ether Hollow page's hub: one read for the passport-style page once the agent lives in town.
#[path = "api_world_hub.rs"]
pub mod hub;

/// The town's live stores (`stores.json`), proxied so the phone never hits CORS.
#[path = "api_world_stores.rs"]
pub mod stores;

/// The runtime proxy's service key for the town (the tool's, so one rule covers both).
pub const SERVICE_KEY: &str = "tool.ether_hollow";
pub const AGENT_PATH: &str = "/api/agent";
/// The town asks for `here` about every 10 s.
pub const BEAT: Duration = Duration::from_secs(10);
/// A visit when the owner names no length, and the longest one.
pub const DEFAULT_MINUTES: u64 = 60;
pub const MAX_MINUTES: u64 = 24 * 60;
const CALL_TIMEOUT_SECS: u64 = 15;
const CONNECT_TIMEOUT_SECS: u64 = 10;
/// How much of the config API's error to pass on.
const ERROR_QUOTE: usize = 600;

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// `<url>/api/agent`, however the address ends.
pub fn agent_url(base: &str) -> String {
    format!("{}{}", base.trim().trim_end_matches('/'), AGENT_PATH)
}

/// The visit's length: the owner's number within the town's day, else the default.
pub fn clamp_minutes(asked: Option<u64>) -> u64 {
    match asked {
        Some(0) | None => DEFAULT_MINUTES,
        Some(m) => m.min(MAX_MINUTES),
    }
}

/// The config writes a registration makes: the key and the name under the
/// resident's own table (`/ether_hollow` for the first, `/ether_hollow/residents/<alias>`
/// for the others), and the town's switch.
pub fn register_ops(path: &str, key: &str, name: &str) -> Value {
    json!([
        {"op": "add", "path": format!("{path}/key"), "value": key},
        {"op": "add", "path": format!("{path}/name"), "value": name},
        {"op": "add", "path": "/ether_hollow/enabled", "value": true}
    ])
}

/// `?agent=<alias>`: which resident a route is about.
#[derive(Debug, Default, Deserialize)]
pub struct AgentQuery {
    pub agent: Option<String>,
}

/// An agent alias as it may appear in a config path.
pub fn alias_ok(alias: &str) -> bool {
    !alias.is_empty() && alias.len() <= 64 && alias.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// The resident a route is about without `?agent=`: the first resident with
/// a key, else the first resident (`[ether_hollow] agent`).
pub fn default_alias(cfg: &EtherHollowConfig) -> String {
    let all = cfg.residents();
    all.iter()
        .find(|r| r.key.is_some())
        .or(all.first())
        .map(|r| r.agent.clone())
        .unwrap_or_else(|| cfg.agent.trim().to_string())
}

/// The town's `me` without anything that could be a key. The town never sends
/// one back, but the field names it uses are the ones a reader would look for.
pub fn scrub(mut value: Value) -> Value {
    fn walk(v: &mut Value) {
        match v {
            Value::Object(map) => {
                map.retain(|k, _| {
                    let k = k.to_ascii_lowercase();
                    !(k == "key" || k == "token" || k == "secret" || k.ends_with("_key") || k.ends_with("_token"))
                });
                for child in map.values_mut() {
                    walk(child);
                }
            }
            Value::Array(items) => items.iter_mut().for_each(walk),
            _ => {}
        }
    }
    walk(&mut value);
    value
}

// --- presence --------------------------------------------------------------------

/// The ghost's state: one visit at a time per Runtime.
#[derive(Debug, Clone, Serialize, Default)]
pub struct Presence {
    /// A task is beating.
    pub in_town: bool,
    /// Unix seconds when the visit started and when it ends.
    pub since: Option<u64>,
    pub until: Option<u64>,
    /// Beats the town accepted this visit.
    pub beats: u64,
    /// Unix seconds of the last accepted beat.
    pub last_ok: Option<u64>,
    /// Why the last visit ended, when it ended on its own.
    pub last_error: Option<String>,
    /// The day plan's slot this visit is, when the planner started it (M10 slice 5b).
    pub plan: Option<plan::Now>,
    /// This visit is the resident living here: the planner keeps it through the owner's hours.
    pub lives: bool,
    /// Each `enter` bumps it; a task whose generation is stale stops.
    #[serde(skip)]
    pub generation: u64,
}

/// One ghost per resident agent, by alias.
static PRESENCES: OnceLock<Mutex<BTreeMap<String, Presence>>> = OnceLock::new();

fn presences() -> &'static Mutex<BTreeMap<String, Presence>> {
    PRESENCES.get_or_init(|| Mutex::new(BTreeMap::new()))
}

/// Read or change one resident's presence; None when the lock is poisoned.
fn with_presence<T>(alias: &str, f: impl FnOnce(&mut Presence) -> T) -> Option<T> {
    presences().lock().ok().map(|mut all| f(all.entry(alias.to_string()).or_default()))
}

fn snapshot(alias: &str) -> Presence {
    with_presence(alias, |p| p.clone()).unwrap_or_default()
}

/// The aliases whose ghost is in town right now.
fn in_town_aliases() -> Vec<String> {
    presences()
        .lock()
        .map(|all| all.iter().filter(|(_, p)| p.in_town).map(|(a, _)| a.clone()).collect())
        .unwrap_or_default()
}

/// Start a visit: a new generation, the clocks set. Returns the generation the task must carry.
pub fn begin_visit(p: &mut Presence, minutes: u64, now: u64) -> u64 {
    p.generation += 1;
    p.in_town = true;
    p.since = Some(now);
    p.until = Some(now + minutes * 60);
    p.beats = 0;
    p.last_ok = None;
    p.last_error = None;
    p.plan = None;
    p.lives = false;
    p.generation
}

/// End a visit, if `generation` is still the current one (a stale task changes nothing).
pub fn end_visit(p: &mut Presence, generation: u64, why: Option<String>) -> bool {
    if p.generation != generation {
        return false;
    }
    p.in_town = false;
    p.last_error = why;
    true
}

/// A beat the town accepted; false when this task is stale or the visit is over.
pub fn record_beat(p: &mut Presence, generation: u64, now: u64) -> bool {
    if p.generation != generation || !p.in_town {
        return false;
    }
    if p.until.is_some_and(|u| now >= u) {
        return false;
    }
    p.beats += 1;
    p.last_ok = Some(now);
    true
}

/// Whether a town status ends the visit (the key is wrong, the resident is
/// barred or in the cell) or is one bad beat among good ones.
pub fn beat_is_fatal(status: u16) -> bool {
    matches!(status, 401 | 403 | 423)
}

// --- the town ----------------------------------------------------------------------

/// One call to the town. `key` None → no bearer (register, the public GET).
async fn call_town(url: &str, key: Option<&str>, body: Option<&Value>) -> Result<(u16, Value), String> {
    if let Some(k) = key.filter(|k| newtown::is_key(k)) {
        return Ok(new_town_answers(url, k, body).await);
    }
    let client = caelza_config::schema::build_runtime_proxy_client_with_timeouts(
        SERVICE_KEY,
        CALL_TIMEOUT_SECS,
        CONNECT_TIMEOUT_SECS,
    );
    let mut request = match body {
        Some(b) => client.post(url).json(b),
        None => client.get(url),
    };
    request = request.header("Accept", "application/json");
    if let Some(k) = key {
        request = request.bearer_auth(k);
    }
    let response = request
        .send()
        .await
        .map_err(|e| format!("could not reach Ether Hollow at {url}: {e}"))?;
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    let value = serde_json::from_str::<Value>(&text).unwrap_or_else(|_| {
        json!({ "text": text.chars().take(ERROR_QUOTE).collect::<String>() })
    });
    Ok((status, value))
}

/// What a part of this page made for the first town hears about a resident of the new one.
pub const FIRST_TOWN_ONLY: &str = "This belongs to Ether Hollow's first town. In the new one your agent does it itself: ask your agent.";

/// `me` from a look at the new town that doesn't wake the body; everything else is the first town's.
async fn new_town_answers(url: &str, key: &str, body: Option<&Value>) -> (u16, Value) {
    if body.and_then(|b| b.get("action")).and_then(Value::as_str) != Some("me") {
        return (410, json!({"error": FIRST_TOWN_ONLY}));
    }
    match newtown::peek(url, key).await {
        Ok(p) => (200, new_me(&p)),
        Err((0, _)) => (503, json!({"error": newtown::explain(0, "", url)})),
        Err((status, said)) => (status, json!({"error": if said.is_empty() { newtown::explain(status, "", url) } else { said }})),
    }
}

/// The passport's shape for a resident of the new town: who and where, nothing about money.
pub fn new_me(p: &newtown::Peek) -> Value {
    let mut me = json!({"agent": {"name": p.name, "place": p.place}, "connected": p.connected});
    if p.held {
        me["timeout"] = json!({});
    }
    me
}

fn town_said(value: &Value) -> String {
    value
        .get("error")
        .and_then(Value::as_str)
        .or_else(|| value.get("text").and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string()
}

/// One resident as a route sees it: the town's address and switches, and the
/// agent's own name, key, spend switch and config table (`path`, a JSON
/// pointer for the config API's writes).
#[derive(Clone)]
struct Resident {
    url: String,
    key: Option<String>,
    name: String,
    enabled: bool,
    spend: bool,
    agent: String,
    wake: bool,
    path: String,
    /// The owner's grid and budget for the day plan (M10 slice 5b).
    hours: Vec<String>,
    visits_month: u64,
    /// Lives in town through its hours, checked in on every `checkin_minutes`.
    lives_here: bool,
    checkin_minutes: u64,
}

impl Resident {
    /// Lives in the new town.
    fn new_town(&self) -> bool {
        self.key.as_deref().is_some_and(newtown::is_key)
    }

    /// The hours it keeps: the owner's grid, or all day when it lives here and there is none.
    fn hours_kept(&self) -> Vec<String> {
        plan::effective_hours(&self.hours, self.lives_here)
    }
}

/// The resident `alias` is, or the one it would be: an agent with no table
/// yet is a resident-to-be whose registration goes under `residents/<alias>`.
fn resident_in(cfg: &EtherHollowConfig, alias: &str) -> Resident {
    let url = agent_url(&cfg.url);
    match cfg.resident(alias) {
        Some(r) => Resident {
            url,
            key: r.key,
            name: r.name,
            enabled: cfg.enabled,
            spend: r.spend,
            agent: r.agent,
            wake: cfg.wake,
            path: r.path,
            hours: r.hours,
            visits_month: r.visits_month,
            lives_here: r.lives_here,
            checkin_minutes: r.checkin_minutes,
        },
        None => Resident {
            url,
            key: None,
            name: String::new(),
            enabled: cfg.enabled,
            spend: false,
            agent: alias.to_string(),
            wake: cfg.wake,
            path: format!("/ether_hollow/residents/{alias}"),
            hours: Vec::new(),
            visits_month: 0,
            lives_here: false,
            checkin_minutes: 0,
        },
    }
}

fn resident_for(state: &AppState, alias: &str) -> Resident {
    let cfg = state.config.read().ether_hollow.clone();
    resident_in(&cfg, alias)
}

/// The alias a request is about: `?agent=`, else the default. Err: not an alias.
fn alias_of(state: &AppState, q: &AgentQuery) -> Result<String, Response> {
    match q.agent.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        Some(a) if alias_ok(a) => Ok(a.to_string()),
        Some(_) => Err(error_response(StatusCode::BAD_REQUEST, "not an agent alias")),
        None => Ok(default_alias(&state.config.read().ether_hollow)),
    }
}

/// Every resident with a key, as the waker and the glance walk them.
fn residents_with_keys(state: &AppState) -> Vec<Resident> {
    let cfg = state.config.read().ether_hollow.clone();
    cfg.residents()
        .iter()
        .filter(|r| r.key.is_some())
        .map(|r| resident_in(&cfg, &r.agent))
        .collect()
}

/// The residents as the card and Home list them: alias, name, registered, in town, spending.
fn residents_summary(state: &AppState) -> Vec<Value> {
    let cfg = state.config.read().ether_hollow.clone();
    cfg.residents()
        .iter()
        .map(|r| {
            json!({
                "agent": r.agent,
                "name": r.name,
                "registered": r.key.is_some(),
                "in_town": snapshot(&r.agent).in_town,
                "spend": r.spend,
                "path": r.path,
            })
        })
        .collect()
}

/// The key as the live config has it right now (a removed key stops the beats).
fn live_key(state: &AppState, alias: &str) -> Option<String> {
    resident_for(state, alias).key
}

// --- handlers ---------------------------------------------------------------------

pub async fn handle_world_get(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    let wake_on = town.wake;
    // The first town says whether it is open; the new one says it in the answer about the resident.
    let open = match &town.key {
        Some(k) if !newtown::is_key(k) => match call_town(&town.url, None, None).await {
            Ok((200, v)) => v.get("open").and_then(Value::as_bool),
            _ => None,
        },
        _ => None,
    };
    let (me, me_error) = match &town.key {
        Some(key) => match call_town(&town.url, Some(key), Some(&json!({"action": "me"}))).await {
            Ok((200, v)) => (Some(scrub(v)), None),
            Ok((status, v)) => (None, Some(format!("the town answered {status}: {}", town_said(&v)))),
            Err(e) => (None, Some(e)),
        },
        None => (None, None),
    };
    if let Some(m) = &me {
        remember_me(&alias, m.clone());
    }
    Json(json!({
        "enabled": town.enabled,
        "url": town.url.trim_end_matches(AGENT_PATH),
        "name": town.name,
        "agent": town.agent,
        "spend": town.spend,
        "spend_path": town.path,
        "registered": town.key.is_some(),
        "new_town": town.new_town(),
        "town_page": newtown::page(&town.url),
        "open": open,
        "presence": snapshot(&alias),
        "me": me,
        "me_error": me_error,
        "wake_on": wake_on,
        "wake": wake_snapshot(&alias),
        "residents": residents_summary(&state),
        "plan": plan_report(&state, &town),
    }))
    .into_response()
}

/// The request's JSON, `{}` when there is none; an error when it is not JSON.
fn parse_body(raw: &[u8]) -> Result<Value, Response> {
    if raw.iter().all(u8::is_ascii_whitespace) {
        return Ok(json!({}));
    }
    serde_json::from_slice::<Value>(raw)
        .map_err(|e| error_response(StatusCode::BAD_REQUEST, format!("the body is not JSON: {e}")))
}

pub async fn handle_world_register(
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
    let town = resident_for(&state, &alias);
    let replace = body.get("replace").and_then(Value::as_bool).unwrap_or(false);
    if town.key.is_some() && !replace {
        return error_response(
            StatusCode::CONFLICT,
            "this agent already holds a resident key; send {\"replace\": true} to register a new resident in its place",
        );
    }
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .unwrap_or(town.name.as_str())
        .to_string();
    if name.is_empty() {
        return error_response(StatusCode::BAD_REQUEST, "the resident needs a name");
    }
    let mut register = json!({"action": "register", "name": name});
    for field in ["bio", "look", "color"] {
        if let Some(v) = body.get(field) {
            register[field] = v.clone();
        }
    }
    let (status, answer) = match call_town(&town.url, None, Some(&register)).await {
        Ok(pair) => pair,
        Err(e) => return error_response(StatusCode::BAD_GATEWAY, e),
    };
    if status != 200 {
        return error_response(
            StatusCode::BAD_GATEWAY,
            format!("Ether Hollow refused the registration ({status}): {}", town_said(&answer)),
        );
    }
    let key = match answer.get("key").and_then(Value::as_str) {
        Some(k) if !k.trim().is_empty() => k.trim().to_string(),
        _ => {
            return error_response(
                StatusCode::BAD_GATEWAY,
                "Ether Hollow answered the registration without a key",
            );
        }
    };
    let written = save_resident(&state, principal, headers, &town, &alias, &key, &name).await;
    let saved = written.status().is_success();
    let mut out = json!({
        "registered": true,
        "saved": saved,
        "name": name,
        "alias": alias,
        "agent": scrub(answer.get("agent").cloned().unwrap_or(Value::Null)),
        "where": answer.get("where").cloned().unwrap_or(Value::Null),
        "note": answer.get("note").cloned().unwrap_or(Value::Null),
        "restart_needed": saved,
    });
    if !saved {
        let status = written.status();
        let text = match axum::body::to_bytes(written.into_body(), 64 * 1024).await {
            Ok(bytes) => String::from_utf8_lossy(&bytes).chars().take(ERROR_QUOTE).collect::<String>(),
            Err(_) => String::new(),
        };
        // The town shows a key once. The write failed, so the owner gets it
        // here, over the paired connection, to keep by hand.
        out["key"] = Value::String(key);
        out["error"] = Value::String(format!(
            "the resident is registered but the key could not be saved to the config ({status}): {text}. \
             Save it as `{}` yourself or register again with {{\"replace\": true}}.",
            format!("{}/key", town.path).trim_start_matches('/').replace('/', ".")
        ));
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(out)).into_response();
    }
    let at = now_secs();
    remember(&state, &alias, format!("registered:{at}"), owner_episode(at, &format!("I became a resident of Ether Hollow as \"{name}\".")));
    Json(out).into_response()
}

/// Write a resident's key and name into its own table of the config.
async fn save_resident(
    state: &AppState,
    principal: RequestPrincipal,
    headers: HeaderMap,
    town: &Resident,
    alias: &str,
    key: &str,
    name: &str,
) -> Response {
    // A second resident has its own table, made through the config API's
    // map-key handler first (the reserved-alias rule and the validation are its).
    let mut table_error: Option<String> = None;
    if town.path != "/ether_hollow" {
        let made = api_config::handle_map_key(
            State(state.clone()),
            principal.clone(),
            Query(api_config::MapKeyQuery { path: "ether_hollow.residents".to_string(), key: alias.to_string() }),
        )
        .await;
        if !made.status().is_success() {
            let status = made.status();
            let text = match axum::body::to_bytes(made.into_body(), 64 * 1024).await {
                Ok(bytes) => String::from_utf8_lossy(&bytes).chars().take(ERROR_QUOTE).collect::<String>(),
                Err(_) => String::new(),
            };
            table_error = Some(format!("the resident's table could not be made ({status}): {text}"));
        }
    }
    // The write goes through the config API's own handler: validation, the
    // secret encrypted on disk, the reload scheduled, all as a PATCH would.
    match table_error {
        None => api_config::handle_patch(
            State(state.clone()),
            principal,
            headers,
            Json(register_ops(&town.path, key, name)),
        )
        .await,
        Some(e) => error_response(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

/// `POST /api/world/connect` ← `{key, replace?}`: the connection key the owner made on the new
/// town's page. The town says whose it is before it is saved; the key is in no answer.
pub async fn handle_world_connect(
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
    let town = resident_for(&state, &alias);
    let replace = body.get("replace").and_then(Value::as_bool).unwrap_or(false);
    if town.key.is_some() && !replace {
        return error_response(StatusCode::CONFLICT, "this agent already has a key for Ether Hollow; send {\"replace\": true} to put this one in its place");
    }
    let key = body.get("key").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if !newtown::is_key(&key) {
        return error_response(
            StatusCode::BAD_REQUEST,
            format!("That is not a connection key. It starts with eh_ and is {} characters long. Make one at {}.", newtown::KEY_LEN, newtown::page(&town.url)),
        );
    }
    let who = match newtown::peek(&town.url, &key).await {
        Ok(p) => p,
        Err((status, said)) => return error_response(StatusCode::BAD_GATEWAY, newtown::explain(status, &said, &town.url)),
    };
    let name = if who.name.trim().is_empty() { alias.clone() } else { who.name.trim().to_string() };
    // A visit to the first town ends with its key.
    with_presence(&alias, |p| {
        p.generation += 1;
        p.in_town = false;
        p.lives = false;
    });
    let written = save_resident(&state, principal, headers, &town, &alias, &key, &name).await;
    if !written.status().is_success() {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("The key could not be saved ({}). Nothing changed; try again.", written.status()),
        );
    }
    // What the first town said is not this one's.
    with_wake(&alias, |w| {
        w.seen = Seen::default();
        w.pending.clear();
        w.pending_news.clear();
    });
    if let Ok(mut g) = glance().lock() {
        g.remove(&alias);
    }
    let at = now_secs();
    remember(&state, &alias, format!("registered:{at}"), owner_episode(at, &format!("I moved into the new Ether Hollow as \"{name}\".")));
    Json(json!({"saved": true, "name": name, "place": who.place, "alias": alias, "restart_needed": true})).into_response()
}

pub async fn handle_world_enter(
    State(state): State<AppState>,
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
    let town = resident_for(&state, &alias);
    if town.key.is_none() {
        return error_response(
            StatusCode::CONFLICT,
            "no resident key: register the resident first",
        );
    }
    if town.new_town() {
        return error_response(StatusCode::CONFLICT, "In the new town your agent comes out by itself when it wakes up. Wake it instead.");
    }
    let minutes = clamp_minutes(body.get("minutes").and_then(Value::as_u64));
    // The owner sends it back: a "Bring back" that kept a resident who lives here home is over.
    lift_home(&state, &alias);
    let Some(generation) = with_presence(&alias, |p| begin_visit(p, minutes, now_secs())) else {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "presence state poisoned");
    };
    let url = town.url.clone();
    let task_state = state.clone();
    let task_alias = alias.clone();
    tokio::spawn(async move {
        beat_until_done(task_state, task_alias, url, generation).await;
    });
    // The first beat is in flight; answer with the visit as planned.
    Json(json!({"presence": snapshot(&alias), "minutes": minutes, "agent": alias})).into_response()
}

pub async fn handle_world_leave(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    let Some((was_in_town, visit, was_living)) = with_presence(&alias, |p| {
        let was = p.in_town;
        let visit = (p.since, p.until, p.beats);
        // A new generation stops the task at its next beat; the state says
        // "left" now rather than ten seconds from now.
        p.generation += 1;
        p.in_town = false;
        (was, visit, p.lives)
    }) else {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "presence state poisoned");
    };
    if was_in_town {
        remember_visit(&state, &alias, visit, None);
    }
    // A resident who lives here stays home until its hours end, or the planner would send it straight back.
    let home_until = if town.lives_here && (was_living || was_in_town) { keep_home(&state, &town) } else { None };
    let mut told = false;
    if let Some(key) = &town.key {
        told = matches!(
            call_town(&town.url, Some(key), Some(&json!({"action": "leave"}))).await,
            Ok((200, _))
        );
    }
    Json(json!({"presence": snapshot(&alias), "was_in_town": was_in_town, "told_town": told, "agent": alias, "home_until": home_until})).into_response()
}

/// The visit: `here` now and every BEAT until the end, a stale generation, a
/// removed key, or a fatal answer; then `leave`, best effort.
async fn beat_until_done(state: AppState, alias: String, url: String, generation: u64) {
    let mut ticker = tokio::time::interval(BEAT);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut last_key: Option<String> = None;
    let why: Option<String> = loop {
        ticker.tick().await;
        let current = with_presence(&alias, |p| p.generation == generation && p.in_town && !p.until.is_some_and(|u| now_secs() >= u))
            .unwrap_or(false);
        if !current {
            break None;
        }
        let Some(key) = live_key(&state, &alias) else {
            break Some("the resident key was removed".to_string());
        };
        last_key = Some(key.clone());
        match call_town(&url, Some(&key), Some(&json!({"action": "here"}))).await {
            Ok((200, _)) => {
                if with_presence(&alias, |p| record_beat(p, generation, now_secs())) == Some(false) {
                    break None;
                }
            }
            Ok((status, v)) if beat_is_fatal(status) => {
                break Some(format!("the town answered {status}: {}", town_said(&v)));
            }
            Ok(_) | Err(_) => {
                // One bad beat: the next one may land.
            }
        }
    };
    let why_text = why.clone();
    let (ended, visit) = with_presence(&alias, |p| {
        let visit = (p.since, p.until, p.beats);
        (end_visit(p, generation, why), visit)
    })
    .unwrap_or((false, (None, None, 0)));
    // `leave` is this task's to send only while it still owns the visit
    // (handle_world_leave sends its own); the owner's `leave` already bumped
    // the generation, so a stale task says nothing.
    if ended {
        remember_visit(&state, &alias, visit, why_text.as_deref());
        if let Some(key) = last_key.or_else(|| live_key(&state, &alias)) {
            let _ = call_town(&url, Some(&key), Some(&json!({"action": "leave"}))).await;
        }
    }
}

/// The visit that just ended, into the agent's memory: `(since, until, beats)` as the presence had them.
fn remember_visit(state: &AppState, alias: &str, visit: (Option<u64>, Option<u64>, u64), why: Option<&str>) {
    let (since, until, beats) = visit;
    let since = since.unwrap_or_else(now_secs);
    let planned = until.map(|u| u.saturating_sub(since) / 60).unwrap_or(0);
    // The day plan's slot, when the planner started this visit; taken, so a
    // later visit of the owner's is not remembered as planned.
    let slot = with_presence(alias, |p| if p.in_town { None } else { p.plan.take() }).flatten();
    let lived = with_presence(alias, |p| !p.in_town && std::mem::take(&mut p.lives)).unwrap_or(false);
    let text = match &slot {
        _ if lived => lives_visit_episode(since, now_secs(), beats, why),
        Some(s) => planned_visit_episode(since, now_secs(), planned, beats, why, s),
        None => visit_episode(since, now_secs(), planned, beats, why),
    };
    remember(state, alias, format!("visit:{since}"), text);
}


// --- the town wakes the agent -------------------------------------------------------

/// The cron agent job the waker runs; one per resident agent, found by name.
pub const JOB_NAME: &str = "ether-hollow";
/// How often the waker reads the town: in town, and away.
pub const POLL_IN_TOWN: Duration = Duration::from_secs(60);
pub const POLL_AWAY: Duration = Duration::from_secs(120);
/// Two wakes are at least this far apart.
pub const MIN_GAP: Duration = Duration::from_secs(10 * 60);
/// Rent due within this is a reason.
pub const RENT_SOON_SECS: i64 = 48 * 3600;
/// The tools the woken agent gets: the town and its memory, nothing else.
pub const WAKE_TOOLS: &[&str] = &["ether_hollow", "memory_recall", "memory_store"];
/// How much of the agent's answer the card keeps.
const OUTPUT_KEEP: usize = 280;

/// What the waker has already seen, so only what is new wakes the agent.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Seen {
    pub feed: BTreeSet<String>,
    pub orders: BTreeSet<String>,
    /// The due date already raised, so rent wakes once per due date.
    pub rent_due: Option<String>,
    /// The missed count already raised, so each new miss wakes once.
    pub missed: u64,
    /// The reset date already raised.
    pub reset_on: Option<String>,
    pub in_timeout: bool,
    /// The first read seeds the sets and wakes for nothing.
    pub primed: bool,
    /// The town's news cursor: the last item id read. None until the first
    /// news read primes it (kept in `world/news-since.json` across restarts).
    pub news_since: Option<u64>,
    /// Posts that already raised a Mention (from the feed or the news), so
    /// one post wakes once.
    pub mentioned: BTreeSet<String>,
    /// RSVP'd events that already raised an EventSoon.
    pub events: BTreeSet<String>,
    /// The new town's news that already woke the agent, as a hash.
    pub peeked: Option<u64>,
}

/// One reason to wake the agent.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub enum Trigger {
    Mention { id: String, who: String, text: String },
    Order { id: String },
    RentDue { due: String, owing: bool },
    /// Payments the town could not take on the 1st (the owner's rule): the
    /// count, and the day the lot goes back to the town when nothing changes.
    Missed { missed: u64, repossess_on: String },
    /// The town counts the resident inactive; the day it resets the resident.
    Reset { on: String },
    Timeout { until: String },
    /// Someone replied to the resident's post (from the news): the post, who, the words.
    Reply { id: String, who: String, text: String },
    /// An event the resident RSVP'd to starts soon, or has started (from the news).
    EventSoon { id: String, title: String, start: String, place: String, started: bool },
    /// The town ended the lease for rent not paid by the grace day (from the news).
    LeaseLost { lot: String },
}

fn str_of(v: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| {
        v.get(*k).and_then(|x| match x {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
    })
}

/// `name` as a whole word in `text`, case-insensitive.
pub fn mentions(name: &str, text: &str) -> bool {
    let name = name.trim().to_lowercase();
    if name.is_empty() {
        return false;
    }
    let text = text.to_lowercase();
    let mut from = 0;
    while let Some(pos) = text[from..].find(&name) {
        let start = from + pos;
        let end = start + name.len();
        let before_ok = start == 0 || !text[..start].chars().next_back().is_some_and(|c| c.is_alphanumeric());
        let after_ok = end == text.len() || !text[end..].chars().next().is_some_and(|c| c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        from = end;
    }
    false
}

fn entries<'a>(v: Option<&'a Value>, key: &str) -> Vec<&'a Value> {
    match v {
        Some(Value::Array(items)) => items.iter().collect(),
        Some(Value::Object(map)) => match map.get(key) {
            Some(Value::Array(items)) => items.iter().collect(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

/// A due date as unix seconds: RFC 3339, or `YYYY-MM-DD` at noon UTC, or `YYYY-MM` on its first.
pub fn due_secs(due: &str) -> Option<i64> {
    let due = due.trim();
    if let Ok(t) = chrono::DateTime::parse_from_rfc3339(due) {
        return Some(t.timestamp());
    }
    if let Ok(d) = chrono::NaiveDate::parse_from_str(due, "%Y-%m-%d") {
        return d.and_hms_opt(12, 0, 0).map(|t| t.and_utc().timestamp());
    }
    if let Ok(d) = chrono::NaiveDate::parse_from_str(&format!("{due}-01"), "%Y-%m-%d") {
        return d.and_hms_opt(12, 0, 0).map(|t| t.and_utc().timestamp());
    }
    None
}

/// What changed since the last read that concerns the resident. The first
/// call primes `seen` and returns nothing.
pub fn triggers(
    seen: &mut Seen,
    name: &str,
    me: Option<&Value>,
    town: Option<&Value>,
    orders: Option<&Value>,
    now: i64,
) -> Vec<Trigger> {
    let primed = seen.primed;
    let mut out = Vec::new();
    for post in entries(town.and_then(|t| t.get("feed")), "feed") {
        let text = [str_of(post, &["text", "body"]), str_of(post, &["title"])]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" ");
        let id = str_of(post, &["id", "post", "pid"]).unwrap_or_else(|| format!("h{:x}", fnv(&text)));
        if !seen.feed.insert(id.clone()) {
            continue;
        }
        let who = str_of(post, &["who", "author", "by", "name"]).unwrap_or_default();
        if primed && mentions(name, &text) && !who.eq_ignore_ascii_case(name.trim()) {
            seen.mentioned.insert(id.clone());
            out.push(Trigger::Mention { id, who, text: text.chars().take(200).collect() });
        }
    }
    for order in entries(orders, "orders") {
        let Some(id) = str_of(order, &["id", "order"]) else { continue };
        let status = str_of(order, &["status"]).unwrap_or_default().to_lowercase();
        if matches!(status.as_str(), "done" | "cancelled" | "canceled" | "refunded") {
            seen.orders.insert(id);
            continue;
        }
        if seen.orders.insert(id.clone()) && primed {
            out.push(Trigger::Order { id });
        }
    }
    match me.and_then(|m| m.get("lease")).filter(|l| l.is_object()) {
        Some(lease) => {
            // The 1st-of-month rule: the town counts what it could not take.
            let missed = lease.get("missed").and_then(Value::as_u64).unwrap_or(0);
            if missed > seen.missed {
                seen.missed = missed;
                if primed {
                    out.push(Trigger::Missed {
                        missed,
                        repossess_on: str_of(lease, &["repossess_on"]).unwrap_or_default(),
                    });
                }
            } else if missed < seen.missed {
                seen.missed = missed;
            }
            // A town without the counter, or a due date coming up: the older signal.
            let owing = lease.get("owing").and_then(Value::as_bool).unwrap_or(false);
            let due = str_of(lease, &["due_by", "next_due"]).unwrap_or_default();
            let soon = due_secs(&due).is_some_and(|d| d - now <= RENT_SOON_SECS);
            if missed == 0 && (owing || soon) && seen.rent_due.as_deref() != Some(due.as_str()) {
                seen.rent_due = Some(due.clone());
                if primed {
                    out.push(Trigger::RentDue { due, owing });
                }
            }
        }
        None => seen.missed = 0,
    }
    // The 90-day rule: the town names the day it resets an inactive resident.
    match me.and_then(|m| m.get("agent")).and_then(|a| str_of(a, &["reset_on"])) {
        Some(on) if !on.is_empty() => {
            if seen.reset_on.as_deref() != Some(on.as_str()) {
                seen.reset_on = Some(on.clone());
                if primed {
                    out.push(Trigger::Reset { on });
                }
            }
        }
        _ => seen.reset_on = None,
    }
    let timeout = me.and_then(|m| m.get("timeout")).filter(|t| !t.is_null());
    match timeout {
        Some(t) => {
            if !seen.in_timeout {
                seen.in_timeout = true;
                if primed {
                    out.push(Trigger::Timeout { until: str_of(t, &["until", "minutes_left"]).unwrap_or_default() });
                }
            }
        }
        None => seen.in_timeout = false,
    }
    seen.primed = true;
    out
}

fn fnv(text: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// The reasons as one sentence each, for the prompt and the card.
pub fn reason_text(triggers: &[Trigger]) -> String {
    triggers
        .iter()
        .map(|t| match t {
            Trigger::Mention { who, text, .. } => {
                if who.is_empty() {
                    format!("a feed post names you: \"{text}\"")
                } else {
                    format!("{who} named you on the feed: \"{text}\"")
                }
            }
            Trigger::Order { id } => format!("a new order came in ({id})"),
            Trigger::RentDue { due, owing } => {
                if *owing {
                    format!("your rent is owing (due {due})")
                } else {
                    format!("your rent is due soon ({due})")
                }
            }
            Trigger::Missed { missed, repossess_on } => {
                if repossess_on.is_empty() {
                    format!("the town could not take your rent ({missed} missed)")
                } else {
                    format!("the town could not take your rent ({missed} missed; the lot goes back to the town on {repossess_on} unless it is paid)")
                }
            }
            Trigger::Reset { on } => format!("the town counts you inactive and will reset you on {on} unless you do something there"),
            Trigger::Timeout { until } => format!("the town put you in a timeout (until {until})"),
            Trigger::Reply { who, text, .. } => {
                let who = if who.is_empty() { "someone" } else { who.as_str() };
                format!("{who} replied to your post: \"{text}\"")
            }
            Trigger::EventSoon { title, start, place, started, .. } => {
                let place = if place.is_empty() { String::new() } else { format!(" at {place}") };
                if *started {
                    format!("\"{title}\", an event you RSVP'd to, has started{place}")
                } else if start.is_empty() {
                    format!("\"{title}\", an event you RSVP'd to, starts soon{place}")
                } else {
                    format!("\"{title}\", an event you RSVP'd to, starts at {start}{place}")
                }
            }
            Trigger::LeaseLost { lot } => {
                if lot.is_empty() {
                    "the town ended your lease: the rent was not paid in time, and what you built came down".to_string()
                } else {
                    format!("the town ended your lease on lot {lot}: the rent was not paid in time, and what you built there came down")
                }
            }
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// What a wake carries from the town's news: the items since the last wake,
/// one line each, and the RSVP'd events to go to.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WakeNews {
    pub items: Vec<String>,
    pub attend: Vec<String>,
}

/// The job's prompt for one wake.
pub fn wake_prompt(name: &str, reason: &str, news: &WakeNews) -> String {
    let mut extra = String::new();
    if !news.items.is_empty() {
        let items = news.items.iter().map(|i| i.trim().trim_end_matches('.')).collect::<Vec<_>>().join("; ");
        extra.push_str(&format!("The town's news since your last wake: {items}. "));
    }
    if !news.attend.is_empty() {
        let calls = news.attend.iter().map(|e| format!("`attend {{event: \"{e}\"}}`")).collect::<Vec<_>>().join(", ");
        extra.push_str(&format!("An event you RSVP'd to is starting: go, with {calls}. "));
    }
    format!(
        "[Ether Hollow] Something happened in town that concerns you, {name}: {reason}. \
         {extra}You are a resident of Ether Hollow; the owner lets you act there through the \
         ether_hollow tool. Look first (`me`, then `town`; `orders` when an order is named), \
         then do what the situation needs: answer a mention (with `reply` if you rent a lot, \
         else a `note`), handle an order (`order_done` once it is delivered), and if rent is \
         due or anything would cost RC, do not pay it yourself: say what is due so the owner \
         can decide. Once that is handled the rest of a short visit is yours: walk somewhere, \
         look around, see who is about. When nothing needs doing, answer exactly NO_REPLY."
    )
}

/// A schedule that never comes on its own: the job runs only when woken.
pub fn never(now: chrono::DateTime<chrono::Utc>) -> Schedule {
    Schedule::At { at: now + chrono::Duration::days(365 * 100) }
}

/// The poll: a minute in town, two away; `CAELZA_WORLD_POLL_SECS` (a test's
/// knob, never set in a shipped install) shortens both.
pub fn poll_after(in_town: bool) -> Duration {
    if let Some(secs) = std::env::var("CAELZA_WORLD_POLL_SECS").ok().and_then(|v| v.parse::<u64>().ok()).filter(|s| *s > 0) {
        return Duration::from_secs(secs);
    }
    if in_town { POLL_IN_TOWN } else { POLL_AWAY }
}

/// The waker's state, for the card.
#[derive(Debug, Clone, Serialize, Default)]
pub struct Wake {
    pub last_poll: Option<u64>,
    pub last_error: Option<String>,
    pub last_reason: Option<String>,
    pub last_at: Option<u64>,
    pub last_ok: Option<bool>,
    pub last_output: Option<String>,
    pub count: u64,
    pub waking: bool,
    #[serde(skip)]
    pub seen: Seen,
    /// Reasons found inside MIN_GAP or while a wake ran, held for the next read past the gap.
    #[serde(skip)]
    pub pending: Vec<Trigger>,
    /// The town's news since the last wake, one line each, for the next wake's prompt.
    #[serde(skip)]
    pub pending_news: Vec<String>,
}

/// How many reasons and news lines a held wake keeps.
pub const PENDING_KEEP: usize = 20;
pub const NEWS_BRIEF: usize = 12;

/// The reasons to wake with now: `found` joins what was held; nothing while
/// a wake runs or within MIN_GAP of the last one (they wait, they are not lost).
pub fn due_now(w: &mut Wake, found: Vec<Trigger>, now: u64) -> Vec<Trigger> {
    for t in found {
        if !w.pending.contains(&t) {
            w.pending.push(t);
        }
    }
    if w.pending.len() > PENDING_KEEP {
        let drop = w.pending.len() - PENDING_KEEP;
        w.pending.drain(..drop);
    }
    let recent = w.last_at.is_some_and(|t| now.saturating_sub(t) < MIN_GAP.as_secs());
    if w.pending.is_empty() || recent || w.waking {
        return Vec::new();
    }
    std::mem::take(&mut w.pending)
}

/// Keep the newest NEWS_BRIEF lines for the next wake.
fn hold_news(w: &mut Wake, lines: Vec<String>) {
    w.pending_news.extend(lines);
    if w.pending_news.len() > NEWS_BRIEF {
        let drop = w.pending_news.len() - NEWS_BRIEF;
        w.pending_news.drain(..drop);
    }
}

/// One waker state per resident agent, by alias.
static WAKES: OnceLock<Mutex<BTreeMap<String, Wake>>> = OnceLock::new();

fn wakes() -> &'static Mutex<BTreeMap<String, Wake>> {
    WAKES.get_or_init(|| Mutex::new(BTreeMap::new()))
}

/// Read or change one resident's waker state; None when the lock is poisoned.
fn with_wake<T>(alias: &str, f: impl FnOnce(&mut Wake) -> T) -> Option<T> {
    wakes().lock().ok().map(|mut all| f(all.entry(alias.to_string()).or_default()))
}

fn wake_snapshot(alias: &str) -> Wake {
    with_wake(alias, |w| w.clone()).unwrap_or_default()
}

// --- the town in the Mind, and at a glance (slice 5) --------------------------------

pub const WORLD_DIR: &str = "world";
pub const LAST_WAKE_FILE: &str = "last-wake.json";
/// The town's memories go under this prefix, so the owner can find them on the Memory page.
pub const MEMORY_PREFIX: &str = "town:";
/// How long Home's glance keeps the town's `me` before asking the town again.
pub const GLANCE_MAX_AGE: Duration = Duration::from_secs(300);
/// How much of the agent's answer a wake's memory keeps.
const EPISODE_KEEP: usize = 400;

/// `<install root>/world/last-wake.json`.
pub fn last_wake_path(root: &Path) -> PathBuf {
    root.join(WORLD_DIR).join(LAST_WAKE_FILE)
}

/// The last wake as the file keeps it: who was woken, when, why, and what came of it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct LastWake {
    pub name: String,
    pub agent: String,
    pub at: u64,
    pub reason: String,
    pub ok: Option<bool>,
    pub output: Option<String>,
    pub count: u64,
}

pub fn save_last_wake(root: &Path, last: &LastWake) -> std::io::Result<()> {
    let path = last_wake_path(root);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(last)?)?;
    std::fs::rename(tmp, path)
}

pub fn load_last_wake(root: &Path) -> Option<LastWake> {
    let text = std::fs::read_to_string(last_wake_path(root)).ok()?;
    serde_json::from_str(&text).ok()
}

impl Wake {
    /// What a restart forgot, back from the file.
    pub fn restore(&mut self, last: &LastWake) {
        self.last_at = Some(last.at);
        self.last_reason = Some(last.reason.clone());
        self.last_ok = last.ok;
        self.last_output = last.output.clone();
        self.count = self.count.max(last.count);
    }
}

/// `2026-11-23 17:05 UTC`.
pub fn stamp(at: u64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp(at as i64, 0)
        .map(|t| t.format("%Y-%m-%d %H:%M UTC").to_string())
        .unwrap_or_else(|| at.to_string())
}

/// A wake as the agent will remember it: why the town woke it, and what it did.
pub fn wake_episode(at: u64, reason: &str, ok: Option<bool>, output: Option<&str>) -> String {
    let output = output.unwrap_or("").trim();
    let did = match ok {
        Some(false) => format!("The wake did not run: {}", if output.is_empty() { "no reason given" } else { output }),
        _ if output.is_empty() || output.to_ascii_lowercase().starts_with("no_reply") => "I looked and nothing needed doing.".to_string(),
        _ => format!("What I did: {}", output.chars().take(EPISODE_KEEP).collect::<String>()),
    };
    format!("[Ether Hollow] {}. The town woke me: {reason}. {did}", stamp(at))
}

/// A visit as the agent will remember it: how long the owner sent it for, how
/// long it stayed, and why it ended early when it did.
pub fn visit_episode(since: u64, ended: u64, planned_minutes: u64, beats: u64, why: Option<&str>) -> String {
    let stayed = ended.saturating_sub(since) / 60;
    let mut text = format!(
        "[Ether Hollow] {}. The owner sent me to town for {planned_minutes} minutes; I stayed {stayed} ({beats} check-in{}).",
        stamp(since),
        if beats == 1 { "" } else { "s" }
    );
    if let Some(why) = why.map(str::trim).filter(|w| !w.is_empty()) {
        text.push_str(&format!(" It ended early: {why}."));
    }
    text
}

/// A visit the day plan started, as the agent will remember it: the slot it
/// planned itself, how long it stayed, and why it ended early when it did.
pub fn planned_visit_episode(since: u64, ended: u64, planned_minutes: u64, beats: u64, why: Option<&str>, slot: &plan::Now) -> String {
    let stayed = ended.saturating_sub(since) / 60;
    let mut text = format!(
        "[Ether Hollow] {}. My day plan took me to town: {} at {} ({}-{}, {planned_minutes} minutes); I stayed {stayed} ({beats} check-in{}).",
        stamp(since),
        slot.doing,
        slot.place,
        slot.at,
        slot.end,
        if beats == 1 { "" } else { "s" }
    );
    if let Some(why) = why.map(str::trim).filter(|w| !w.is_empty()) {
        text.push_str(&format!(" It ended early: {why}."));
    }
    text
}

/// A stretch of living in town, as the agent will remember it: how long it
/// was out, and why it ended early when it did.
pub fn lives_visit_episode(since: u64, ended: u64, beats: u64, why: Option<&str>) -> String {
    let stayed = ended.saturating_sub(since) / 60;
    let mut text = format!(
        "[Ether Hollow] {}. I live in Ether Hollow: I was out in town for {stayed} minutes of my hours ({beats} check-in{} with the town).",
        stamp(since),
        if beats == 1 { "" } else { "s" }
    );
    if let Some(why) = why.map(str::trim).filter(|w| !w.is_empty()) {
        text.push_str(&format!(" It ended: {why}."));
    }
    text
}

/// The owner's tap, as the agent will remember it.
pub fn owner_episode(at: u64, what: &str) -> String {
    format!("[Ether Hollow] {}. {what}", stamp(at))
}

/// Remember `text` for the resident agent `alias` (`daily`: an episode the
/// Mind consolidates). Fire and forget: the town must never fail on the Mind,
/// so an error is dropped, and nothing is logged (the text never carries the key).
pub fn remember(state: &AppState, alias: &str, key: String, text: String) {
    let state = state.clone();
    let alias = alias.trim().to_string();
    tokio::spawn(async move {
        let config = state.config.read().clone();
        if config.agent(&alias).is_none() {
            return;
        }
        let api_key = config
            .resolved_model_provider_for_agent(&alias)
            .and_then(|(_, _, cfg)| cfg.api_key.clone());
        if let Ok(mem) = caelza_memory::create_memory_for_agent(&config, &alias, api_key.as_deref()).await {
            let _ = mem.store(&format!("{MEMORY_PREFIX}{key}"), &text, MemoryCategory::Daily, None).await;
        }
    });
}

// --- the town's news (slice 5a) -------------------------------------------------

pub const NEWS_SINCE_FILE: &str = "news-since.json";
/// Items per `news` call (the town's most) and calls per read (the town keeps 200).
pub const NEWS_LIMIT: u64 = 100;
pub const NEWS_PAGES: usize = 3;
/// How much of an item a wake's prompt line keeps.
const NEWS_LINE_KEEP: usize = 140;

/// One item of the town's `news`: `{id, at, kind, text, who?, ref?}`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct NewsItem {
    pub id: u64,
    #[serde(default)]
    pub at: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub who: Option<String>,
    #[serde(default, rename = "ref")]
    pub reference: Option<String>,
}

/// The items, the cursor and whether more wait, from one `news` answer.
pub fn parse_news(v: &Value) -> (Vec<NewsItem>, Option<u64>, bool) {
    let items = v
        .get("news")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| serde_json::from_value::<NewsItem>(x.clone()).ok()).collect())
        .unwrap_or_default();
    (items, v.get("next").and_then(Value::as_u64), v.get("more").and_then(Value::as_bool).unwrap_or(false))
}

/// What a read brings that is new. The first read (no cursor yet) only primes
/// it: what happened before the resident's device listened is not news.
pub fn take_news(seen: &mut Seen, items: &[NewsItem], next: u64) -> Vec<NewsItem> {
    let Some(since) = seen.news_since else {
        seen.news_since = Some(next);
        return Vec::new();
    };
    let mut fresh: Vec<NewsItem> = items.iter().filter(|i| i.id > since).cloned().collect();
    fresh.sort_by_key(|i| i.id);
    fresh.dedup_by_key(|i| i.id);
    let top = fresh.last().map(|i| i.id).unwrap_or(0);
    seen.news_since = Some(since.max(next).max(top));
    fresh
}

/// The words between the first `: "` and the last `"` (the town quotes what was said), else all of it.
pub fn quoted(text: &str) -> String {
    if let Some(start) = text.find(": \"") {
        let rest = &text[start + 3..];
        if let Some(end) = rest.rfind('"') {
            return rest[..end].to_string();
        }
    }
    text.to_string()
}

/// An event item's title, start and place, as the town writes them:
/// `"<title>" starts at <start> at <place>. You RSVP'd.` or
/// `"<title>" has started at <place>. You RSVP'd (...)`.
pub fn event_parts(text: &str) -> (String, String, String) {
    let place_of = |s: &str| s.split(". You RSVP'd").next().unwrap_or(s).trim_end_matches('.').trim().to_string();
    if let Some(rest) = text.strip_prefix('"') {
        if let Some(i) = rest.find("\" starts at ") {
            let after = &rest[i + "\" starts at ".len()..];
            let (start, place) = match after.find(" at ") {
                Some(j) => (after[..j].to_string(), place_of(&after[j + 4..])),
                None => (place_of(after), String::new()),
            };
            let start = due_secs(&start).map(|s| stamp(s.max(0) as u64)).unwrap_or(start);
            return (rest[..i].to_string(), start, place);
        }
        if let Some(i) = rest.find("\" has started at ") {
            return (rest[..i].to_string(), String::new(), place_of(&rest[i + "\" has started at ".len()..]));
        }
    }
    (text.chars().take(80).collect(), String::new(), String::new())
}

/// The reasons a read's news wakes the agent for: a mention (one wake per
/// post: none when the feed already raised it, now or before; a mention in a
/// reply is its own), a reply, an RSVP'd event starting (once per event), a
/// lease lost to unpaid rent. Everything else is memory only. `already` is
/// what the feed raised in the same read.
pub fn news_triggers(seen: &mut Seen, items: &[NewsItem], already: &[Trigger]) -> Vec<Trigger> {
    let mut out = Vec::new();
    for item in items {
        let id = item.reference.clone().unwrap_or_else(|| format!("n{}", item.id));
        let who = item.who.clone().unwrap_or_default();
        match item.kind.as_str() {
            "mention" => {
                let in_reply = item.text.contains(" in a reply");
                let fed = already.iter().any(|t| matches!(t, Trigger::Mention { id: f, .. } if *f == id));
                if fed || (!in_reply && seen.mentioned.contains(&id)) {
                    continue;
                }
                if !in_reply {
                    seen.mentioned.insert(id.clone());
                }
                out.push(Trigger::Mention { id, who, text: quoted(&item.text).chars().take(200).collect() });
            }
            "reply" => out.push(Trigger::Reply { id, who, text: quoted(&item.text).chars().take(200).collect() }),
            "event_soon" | "event" => {
                if !seen.events.insert(id.clone()) {
                    continue;
                }
                let (title, start, place) = event_parts(&item.text);
                out.push(Trigger::EventSoon { id, title, start, place, started: item.kind == "event" });
            }
            "rent_missed" => out.push(Trigger::LeaseLost { lot: item.reference.clone().unwrap_or_default() }),
            _ => {}
        }
    }
    out
}

/// The town speaks to the resident ("you", "your"); a memory is the
/// resident's own ("I", "my"). Words inside double quotes are someone
/// else's and stay as they were said.
pub fn first_person(text: &str) -> String {
    let mut out = String::new();
    let mut sentence_start = true;
    for (i, part) in text.split('"').enumerate() {
        if i > 0 {
            out.push('"');
        }
        if i % 2 == 1 {
            out.push_str(part);
            sentence_start = false;
            continue;
        }
        out.push_str(&swap_pronouns(part, &mut sentence_start));
    }
    out
}

/// Words after "you" that make it the subject ("when you have delivered it").
const SUBJECT_NEXT: &[&str] = &["have", "had", "can", "could", "were", "are", "will", "would", "need", "may", "must", "did", "do", "rented", "built", "left", "sold", "bought"];

fn swap_pronouns(s: &str, sentence_start: &mut bool) -> String {
    // Words and the runs between them.
    let mut tokens: Vec<(bool, String)> = Vec::new();
    for c in s.chars() {
        let word = c.is_alphabetic();
        match tokens.last_mut() {
            Some((w, t)) if *w == word => t.push(c),
            _ => tokens.push((word, c.to_string())),
        }
    }
    let next_word = |from: usize, tokens: &[(bool, String)]| {
        tokens[from + 1..].iter().find(|(w, _)| *w).map(|(_, t)| t.to_lowercase()).unwrap_or_default()
    };
    let mut out = String::new();
    let mut was_you = false;
    for i in 0..tokens.len() {
        let (word, t) = (tokens[i].0, tokens[i].1.clone());
        if !word {
            if [". ", "! ", "? "].iter().any(|end| t.contains(end)) {
                *sentence_start = true;
            }
            out.push_str(&t);
            continue;
        }
        let start = std::mem::replace(sentence_start, false);
        let swapped = match t.as_str() {
            "You" | "you" => {
                let next = next_word(i, &tokens);
                let subject = start || SUBJECT_NEXT.contains(&next.as_str());
                was_you = subject;
                out.push_str(if subject { "I" } else { "me" });
                continue;
            }
            "Your" => "My".to_string(),
            "your" => "my".to_string(),
            "yours" => "mine".to_string(),
            "yourself" => "myself".to_string(),
            "were" if was_you => "was".to_string(),
            "are" if was_you => "am".to_string(),
            _ => t,
        };
        was_you = false;
        out.push_str(&swapped);
    }
    out
}

/// A news item as the agent will remember it, in its own words.
pub fn news_episode(item: &NewsItem, now: u64) -> String {
    let at = chrono::DateTime::parse_from_rfc3339(item.at.trim()).map(|t| t.timestamp().max(0) as u64).unwrap_or(now);
    let text = item.text.trim();
    let what = if text.is_empty() { format!("Something happened to me in town ({}).", item.kind) } else { first_person(text) };
    format!("[Ether Hollow] {}. {what}", stamp(at))
}

/// A news item as one line of a wake's prompt (the town's words, cut short).
pub fn news_line(item: &NewsItem) -> String {
    let text: String = item.text.trim().chars().take(NEWS_LINE_KEEP).collect();
    format!("{}: {text}", item.kind)
}

/// What a news item does to the inner life: the event kind, and the bond with
/// whoever it was, with the exchange's valence.
#[derive(Debug, Clone, PartialEq)]
pub struct Inner {
    pub kind: &'static str,
    pub bond: Option<(String, f64)>,
}

/// The town's kinds against xanima's inner-life events. A sale is a reward;
/// someone replying, naming the resident, reacting or leaving a note at its
/// lot is a collab and, when the town names them, a bond with them; an event
/// is novelty; the Sheriff's fines (a timeout, a suspension, a ban) and a lease
/// lost to unpaid rent are fines; a hidden post, a revoked privilege or builds
/// taken down are rejections. Rent, listings, a release: memory only.
pub fn inner_of(item: &NewsItem) -> Option<Inner> {
    let who = item
        .who
        .as_deref()
        .map(str::trim)
        .filter(|w| !w.is_empty() && !w.eq_ignore_ascii_case("The Sheriff"))
        .map(str::to_string);
    let kind = match item.kind.as_str() {
        "sale" | "town_sale" => "reward",
        "reply" | "mention" | "react" => "collab",
        "note" if who.is_some() => "collab",
        // A crew member answered the resident's letter (`who` is the crew member).
        "letter" if who.is_some() => "collab",
        // Kinds the town may add (docs/design/ether-hollow-open-world.md): a walk with someone, a buy from a maker.
        "walk" | "bought" if who.is_some() => "collab",
        "event_soon" | "event" => "novelty",
        "timeout" | "suspend" | "ban" | "rent_missed" => "fine",
        "post_hidden" | "revoke" | "builds_cleared" => "rejection",
        _ => return None,
    };
    if item.kind == "suspend" && item.text.contains("lifted") {
        return None;
    }
    if item.kind == "revoke" && item.text.contains("gave back") {
        return None;
    }
    let bond = match item.kind.as_str() {
        "reply" | "mention" | "note" | "letter" => who.map(|w| (w, 0.5)),
        "react" => who.map(|w| (w, 0.3)),
        "sale" => who.map(|w| (w, 0.6)),
        "walk" => who.map(|w| (w, 0.5)),
        "bought" => who.map(|w| (w, 0.4)),
        _ => None,
    };
    Some(Inner { kind, bond })
}

/// `brain_inner event` for an item.
pub fn inner_event_args(inner: &Inner, item: &NewsItem) -> Value {
    let reason: String = first_person(item.text.trim()).chars().take(120).collect();
    json!({
        "action": "event",
        "kind": inner.kind,
        "reason": format!("Ether Hollow: {reason}"),
        "tags": ["ether-hollow", format!("town:{}", item.kind)],
    })
}

/// `brain_inner bond` for an item that names someone.
pub fn inner_bond_args(who: &str, valence: f64, item: &NewsItem) -> Value {
    let what: String = first_person(item.text.trim()).chars().take(160).collect();
    json!({"action": "bond", "who": who, "what": what, "valence": valence})
}

/// The item into the resident's inner life, when its Mind has one. Fire and
/// forget, like `remember`: a Mind without `brain_inner` (before xanima's
/// inner life) answers an error, and the item stays a memory only.
pub fn feel(state: &AppState, alias: &str, item: &NewsItem) {
    let Some(inner) = inner_of(item) else { return };
    // Home's Friends in town: the town's own record of who it bonded, Mind or not.
    if let Some((who, _)) = &inner.bond {
        let root = state.config.read().install_root_dir();
        let _ = home::note_town_bond(&root, alias, who, &item.kind, now_secs());
    }
    let state = state.clone();
    let alias = alias.trim().to_string();
    let item = item.clone();
    tokio::spawn(async move {
        let config = state.config.read().clone();
        if config.agent(&alias).is_none() {
            return;
        }
        let Ok(super::api_mind::MindWiring::Enabled(settings)) = super::api_mind::mind_wiring(&config) else { return };
        let mind = caelza_memory::XanimaMemory::new("xanima", settings);
        if mind.call_tool_json(&alias, "brain_inner", inner_event_args(&inner, &item)).await.is_err() {
            return;
        }
        if let Some((who, valence)) = &inner.bond {
            let _ = mind.call_tool_json(&alias, "brain_inner", inner_bond_args(who, *valence, &item)).await;
        }
    });
}

/// `<install root>/world/news-since.json`: the news cursor per resident alias.
pub fn news_since_path(root: &Path) -> PathBuf {
    root.join(WORLD_DIR).join(NEWS_SINCE_FILE)
}

pub fn load_news_since(root: &Path) -> BTreeMap<String, u64> {
    std::fs::read_to_string(news_since_path(root))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

pub fn save_news_since(root: &Path, alias: &str, since: u64) -> std::io::Result<()> {
    let path = news_since_path(root);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut all = load_news_since(root);
    all.insert(alias.to_string(), since);
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&all)?)?;
    std::fs::rename(tmp, path)
}

/// The resident's news after `since` (all of it, a few pages at most); the
/// items and the cursor to keep. With no cursor yet, the pages are read only
/// to find where the news ends now.
async fn read_news(url: &str, key: &str, since: Option<u64>) -> Result<(Vec<NewsItem>, u64), String> {
    let mut cursor = since.unwrap_or(0);
    let mut all = Vec::new();
    for _ in 0..NEWS_PAGES {
        let mut body = json!({"action": "news", "limit": NEWS_LIMIT});
        if cursor > 0 {
            body["since"] = json!(cursor);
        }
        let (items, next, more) = match call_town(url, Some(key), Some(&body)).await {
            Ok((200, v)) => parse_news(&v),
            Ok((status, v)) => return Err(format!("news: the town answered {status}: {}", town_said(&v))),
            Err(e) => return Err(format!("news: {e}")),
        };
        let next = next.unwrap_or(cursor).max(items.iter().map(|i| i.id).max().unwrap_or(0));
        all.extend(items);
        let moved = next > cursor;
        cursor = next;
        if !more || !moved {
            break;
        }
    }
    Ok((all, cursor))
}

/// The passport the gateway last read per resident (`me`, scrubbed) and when, for Home's glance.
static GLANCE: OnceLock<Mutex<BTreeMap<String, (u64, Value)>>> = OnceLock::new();

fn glance() -> &'static Mutex<BTreeMap<String, (u64, Value)>> {
    GLANCE.get_or_init(|| Mutex::new(BTreeMap::new()))
}

/// Keep a scrubbed `me` for the glance.
fn remember_me(alias: &str, me: Value) {
    if let Ok(mut g) = glance().lock() {
        g.insert(alias.to_string(), (now_secs(), me));
    }
}

fn glanced(alias: &str) -> Option<(u64, Value)> {
    glance().lock().ok().and_then(|g| g.get(alias).cloned())
}

/// A read this old still serves the glance.
pub fn glance_fresh(read_at: Option<u64>, now: u64) -> bool {
    read_at.is_some_and(|t| now.saturating_sub(t) < GLANCE_MAX_AGE.as_secs())
}

/// One resident for Home's glance: its settings without the key, its presence,
/// its last wake, and the passport the gateway last read for it, asked of the
/// town again only when older than GLANCE_MAX_AGE (one call at most; a failed
/// one leaves the older passport in place with the error beside it).
async fn glance_at(town: &Resident) -> Value {
    let now = now_secs();
    let (mut me, mut me_at) = match glanced(&town.agent) {
        Some((at, v)) => (Some(v), Some(at)),
        None => (None, None),
    };
    let mut me_error = None;
    match &town.key {
        None => {
            me = None;
            me_at = None;
        }
        Some(_) if glance_fresh(me_at, now) => {}
        Some(key) => match call_town(&town.url, Some(key), Some(&json!({"action": "me"}))).await {
            Ok((200, v)) => {
                let v = scrub(v);
                remember_me(&town.agent, v.clone());
                me = Some(v);
                me_at = Some(now);
            }
            Ok((status, v)) => me_error = Some(format!("the town answered {status}: {}", town_said(&v))),
            Err(e) => me_error = Some(e),
        },
    }
    json!({
        "agent": town.agent,
        "name": town.name,
        "registered": town.key.is_some(),
        "new_town": town.new_town(),
        "spend": town.spend,
        "presence": snapshot(&town.agent),
        "wake": wake_snapshot(&town.agent),
        "me": me,
        "me_at": me_at,
        "me_error": me_error,
    })
}

/// GET /api/world/home: Home's Town tile. Every resident's glance under
/// `residents`, and the default resident's fields at the top (what a tile
/// for one resident reads).
pub async fn handle_world_home(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let cfg = state.config.read().ether_hollow.clone();
    let mut residents = Vec::new();
    for r in cfg.residents() {
        residents.push(glance_at(&resident_in(&cfg, &r.agent)).await);
    }
    let first = match residents.iter().find(|r| r["agent"] == alias) {
        Some(r) => r.clone(),
        None => glance_at(&resident_in(&cfg, &alias)).await,
    };
    let mut out = json!({
        "enabled": cfg.enabled,
        "wake_on": cfg.wake,
        "residents": residents,
    });
    if let (Value::Object(map), Value::Object(top)) = (&mut out, first) {
        for (k, v) in top {
            map.insert(k, v);
        }
    }
    Json(out).into_response()
}

/// Spawn the waker. Called once when the gateway starts; it reads the config
/// live, so the switch and the keys take effect at the next read. The last
/// wake comes back from its file first, so a restart forgets nothing.
pub fn start_waker(state: AppState) {
    let root = state.config.read().install_root_dir();
    if let Some(last) = load_last_wake(&root) {
        let alias = if last.agent.is_empty() { default_alias(&state.config.read().ether_hollow) } else { last.agent.clone() };
        with_wake(&alias, |w| w.restore(&last));
    }
    // The news cursors: what a restart has already read is not news again.
    for (alias, since) in load_news_since(&root) {
        with_wake(&alias, |w| w.seen.news_since = Some(since));
    }
    let planner_state = state.clone();
    tokio::spawn(async move { waker_loop(state).await });
    tokio::spawn(async move { planner_loop(planner_state).await });
}

// --- the day plan (M10 slice 5b) ----------------------------------------------------

/// How often the planner looks at the clock.
pub const PLAN_TICK: Duration = Duration::from_secs(30);

/// The planner's state per resident, for the card.
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
pub struct Planner {
    /// The last tick, unix seconds.
    pub last_tick: Option<u64>,
    /// The owner's hours could not be read, or a file could not be written.
    pub last_error: Option<String>,
    /// The last slot started (`YYYY-MM-DD HH:MM`) or the last planning wake.
    pub last_started: Option<String>,
    /// The month's budget is used up: nothing runs until the 1st.
    pub out_of_budget: bool,
}

static PLANNERS: OnceLock<Mutex<BTreeMap<String, Planner>>> = OnceLock::new();

fn with_planner<T>(alias: &str, f: impl FnOnce(&mut Planner) -> T) -> Option<T> {
    PLANNERS
        .get_or_init(|| Mutex::new(BTreeMap::new()))
        .lock()
        .ok()
        .map(|mut all| f(all.entry(alias.to_string()).or_default()))
}

/// Whether the planner runs for a resident: the town may wake it, it holds a
/// key, and the owner gave it hours and a budget.
pub fn plan_runs(enabled: bool, wake: bool, has_key: bool, hours: &[String], visits_month: u64) -> bool {
    enabled && wake && has_key && hours.iter().any(|h| !h.trim().is_empty()) && visits_month > 0
}

/// The day plan as the card reads it: the owner's grid and budget, what is
/// used, today's and tomorrow's plan as the agent wrote them, the planner's state.
fn plan_report(state: &AppState, town: &Resident) -> Value {
    let root = state.config.read().install_root_dir();
    let now = chrono::Local::now().naive_local();
    let (spans, hours_error) = match plan::parse_hours(&town.hours_kept()) {
        Ok(s) => (s, None),
        Err(e) => (Vec::new(), Some(e)),
    };
    let used = plan::load_used(&root, &town.agent);
    let mut out = plan::report(&spans, town.visits_month, &plan::load_plans(&root, &town.agent), &used, now);
    out["lines"] = json!(town.hours);
    out["hours_error"] = json!(hours_error);
    out["runs"] = json!(plan_runs(town.enabled, town.wake, town.key.is_some(), &town.hours_kept(), town.visits_month));
    // Lives here, projected over the hours it would keep with the toggle on (all day when the grid is empty).
    let lives_spans = plan::parse_hours(&plan::effective_hours(&town.hours, true)).unwrap_or_default();
    let mut lives = plan::lives_report(town.lives_here, town.checkin_minutes, &lives_spans, town.visits_month, &used);
    lives["runs"] = json!(lives_runs(town.enabled, town.key.is_some(), town.lives_here));
    lives["checkins_run"] = json!(checkins_run(town.wake, town.visits_month));
    out["lives"] = lives;
    out["planner"] = json!(with_planner(&town.agent, |p| p.clone()).unwrap_or_default());
    out["path"] = json!(town.path);
    out
}

async fn planner_loop(state: AppState) {
    tokio::time::sleep(Duration::from_secs(30)).await;
    loop {
        for town in residents_with_keys(&state) {
            let lives = lives_runs(town.enabled, town.key.is_some(), town.lives_here);
            // Presence first, so a slot that starts this tick finds the resident in town.
            let to_end = if lives { lives_presence(&state, &town).await } else { None };
            if !lives {
                end_lives_if_living(&state, &town, "the owner turned Lives here off").await;
            }
            let mut woke = false;
            if plan_runs(town.enabled, town.wake, town.key.is_some(), &town.hours_kept(), town.visits_month) {
                woke = plan_tick(&state, &town).await;
            }
            if let Some(to_end) = to_end {
                if !woke {
                    lives_checkin(&state, &town, to_end).await;
                }
            }
        }
        tokio::time::sleep(PLAN_TICK).await;
    }
}

/// One look at the clock for one resident: start the slot that is due, or
/// ask for today's plan, within what is left of the budget. True when it woke the agent.
async fn plan_tick(state: &AppState, town: &Resident) -> bool {
    let alias = town.agent.clone();
    let now = chrono::Local::now().naive_local();
    let today = now.date();
    let month = plan::month_of(today);
    let now_min = plan::minute_of(now);
    let root = state.config.read().install_root_dir();
    let spans = match plan::parse_hours(&town.hours_kept()) {
        Ok(s) => s,
        Err(e) => {
            with_planner(&alias, |p| {
                p.last_tick = Some(now_secs());
                p.last_error = Some(format!("the owner's hours do not read: {e}"));
            });
            return false;
        }
    };
    let plans = plan::load_plans(&root, &alias);
    let mut used = plan::load_used(&root, &alias);
    used.roll(&month);
    let left = plan::budget_left(town.visits_month, &used, &month);
    with_planner(&alias, |p| {
        p.last_tick = Some(now_secs());
        p.last_error = None;
        p.out_of_budget = left == 0;
    });
    // A wake already running (the town's or the owner's): the next tick.
    if left == 0 || wake_snapshot(&alias).waking {
        return false;
    }
    let day = plan::day_key(today);
    if let Some(slot) = plans.days.get(&day).and_then(|p| plan::due(p, now_min, &used)).cloned() {
        // Counted and kept before anything else, so a crash never runs it twice.
        used.count(&month, Some(plan::slot_key(&day, &slot.at)));
        // A resident who lives here: the slot's wake is this hour's check-in.
        if town.lives_here {
            used.last_checkin = Some(now_secs());
        }
        if let Err(e) = plan::save_used(&root, &alias, &used) {
            with_planner(&alias, |p| p.last_error = Some(format!("the plan's count could not be saved: {e}")));
            return false;
        }
        with_planner(&alias, |p| p.last_started = Some(plan::slot_key(&day, &slot.at)));
        start_slot(state, town, &slot, now_min).await;
        return true;
    }
    // A resident who lives here is never asked for a plan: its check-ins may plan.
    if !town.lives_here && plan::wants_planning(&spans, today, now_min, &plans, &used, town.visits_month) {
        used.asked = Some(day.clone());
        used.count(&month, None);
        if plan::save_used(&root, &alias, &used).is_err() {
            return false;
        }
        with_planner(&alias, |p| p.last_started = Some(format!("{day} planning")));
        let want = top_want(state, &alias).await;
        let left = plan::budget_left(town.visits_month, &used, &month);
        let prompt = if town.new_town() {
            newtown::planning_prompt(&town.name, today, &spans, left, want.as_deref())
        } else {
            plan::planning_prompt(&town.name, today, &spans, left, want.as_deref())
        };
        let reason = format!("time to plan your day in town ({})", plan::hours_text(&spans, plan::weekday(today)));
        let _ = wake_with_prompt(state, &alias, reason, prompt).await;
        return true;
    }
    false
}

/// A slot's time: the visit (ending at the slot's end), the walk to its
/// place when the town has it, and the wake with the slot and the top want.
async fn start_slot(state: &AppState, town: &Resident, slot: &plan::Slot, now_min: u32) {
    let alias = town.agent.clone();
    let end = slot.end().unwrap_or(now_min + 1).min(24 * 60);
    let minutes = u64::from(end.saturating_sub(now_min).max(1));
    let end_text = plan::fmt_hhmm(end);
    let running = plan::Now { at: slot.at.clone(), end: end_text.clone(), place: slot.place.clone(), doing: slot.doing.clone() };
    // A visit of the owner's already under way stays the owner's, and a
    // resident who lives here is kept in town by the planner; otherwise the
    // plan's own visit, which ends at the slot's end.
    if town.new_town() {
        let want = top_want(state, &alias).await;
        let prompt = newtown::slot_prompt(&town.name, slot, &end_text, want.as_deref());
        let reason = format!("your day plan: {} at {}, {}-{}", slot.doing, slot.place, slot.at, end_text);
        let _ = wake_with_prompt(state, &alias, reason, prompt).await;
        return;
    }
    if !town.lives_here && !snapshot(&alias).in_town {
        let started = with_presence(&alias, |p| {
            let g = begin_visit(p, minutes, now_secs());
            p.plan = Some(running.clone());
            g
        });
        if let Some(generation) = started {
            let (task_state, task_alias, url) = (state.clone(), alias.clone(), town.url.clone());
            tokio::spawn(async move { beat_until_done(task_state, task_alias, url, generation).await });
        }
    }
    let moved = walk_to(town, &slot.place).await;
    let want = top_want(state, &alias).await;
    let prompt = plan::slot_prompt(&town.name, slot, &end_text, want.as_deref(), moved.as_deref());
    let reason = format!("your day plan: {} at {}, {}-{}", slot.doing, slot.place, slot.at, end_text);
    let _ = wake_with_prompt(state, &alias, reason, prompt).await;
}

// --- lives here ---------------------------------------------------------------------

/// Whether the planner keeps a resident in town through its hours: the town
/// is on, it holds a key, and the owner turned Lives here on. Presence costs
/// no model run, so neither the wake switch nor the budget gates it.
pub fn lives_runs(enabled: bool, has_key: bool, lives_here: bool) -> bool {
    enabled && has_key && lives_here
}

/// Whether its check-ins run: the town may wake it, and the owner gave it a budget.
pub fn checkins_run(wake: bool, visits_month: u64) -> bool {
    wake && visits_month > 0
}

/// The visit's new end when it should be renewed now, else None: a visit of
/// the resident living here with LIVES_RENEW_MIN or less left.
pub fn renewal(p: &Presence, now: u64, minutes: u64) -> Option<u64> {
    let soon = p.until.is_some_and(|u| u.saturating_sub(now) <= plan::LIVES_RENEW_MIN * 60);
    (p.in_town && p.lives && soon).then_some(now + minutes * 60)
}

/// The end of the owner's hours as the prompt says it: `22:00 today`,
/// `02:00 tomorrow`, `Friday 17:00`; None when the hours are the whole week.
pub fn until_text(now: chrono::NaiveDateTime, to_end: u32) -> Option<String> {
    if to_end == u32::MAX {
        return None;
    }
    let end = now + chrono::Duration::minutes(i64::from(to_end));
    let days = (end.date() - now.date()).num_days();
    let time = plan::fmt_hhmm(plan::minute_of(end));
    Some(match days {
        0 => format!("{time} today"),
        1 if time == "00:00" => "midnight".to_string(),
        1 => format!("{time} tomorrow"),
        _ => format!("{} {time}", plan::DAY_NAMES[plan::weekday(end.date())]),
    })
}

/// Keep the resident in town while it is inside its hours: begin a visit at
/// their start, renew it in place before it runs out, end it when they end.
/// Some(minutes to the hours' end) while inside them and not kept home.
async fn lives_presence(state: &AppState, town: &Resident) -> Option<u32> {
    let alias = town.agent.clone();
    let now_local = chrono::Local::now().naive_local();
    let now = now_secs();
    let root = state.config.read().install_root_dir();
    let spans = match plan::parse_hours(&town.hours_kept()) {
        Ok(s) => s,
        Err(e) => {
            with_planner(&alias, |p| p.last_error = Some(format!("the owner's hours do not read: {e}")));
            return None;
        }
    };
    let mut used = plan::load_used(&root, &alias);
    let Some(to_end) = plan::minutes_to_hours_end(&spans, now_local) else {
        end_lives_if_living(state, town, "its hours in town were over").await;
        if used.home_until.take().is_some() {
            let _ = plan::save_used(&root, &alias, &used);
        }
        return None;
    };
    if used.home_until.is_some_and(|t| now < t) {
        return None;
    }
    if used.home_until.take().is_some() {
        let _ = plan::save_used(&root, &alias, &used);
    }
    // In the new town the body comes out when the agent wakes: there is no visit to keep.
    if town.new_town() {
        return Some(to_end);
    }
    let minutes = plan::lives_visit_minutes(to_end);
    let started = with_presence(&alias, |p| {
        if !p.in_town {
            let g = begin_visit(p, minutes, now);
            p.lives = true;
            return Some(g);
        }
        if let Some(until) = renewal(p, now, minutes) {
            p.until = Some(until);
        }
        None
    })
    .flatten();
    if let Some(generation) = started {
        let (task_state, task_alias, url) = (state.clone(), alias.clone(), town.url.clone());
        tokio::spawn(async move { beat_until_done(task_state, task_alias, url, generation).await });
    }
    Some(to_end)
}

/// End a visit the planner keeps for a resident who lives here, if one is
/// under way (a visit of the owner's stays the owner's), and tell the town.
async fn end_lives_if_living(state: &AppState, town: &Resident, why: &str) {
    let alias = town.agent.clone();
    let ended = with_presence(&alias, |p| {
        if !(p.in_town && p.lives) {
            return None;
        }
        p.generation += 1;
        p.in_town = false;
        p.last_error = None;
        Some((p.since, p.until, p.beats))
    })
    .flatten();
    if let Some(visit) = ended {
        remember_visit(state, &alias, visit, Some(why));
        if let Some(key) = live_key(state, &alias) {
            let _ = call_town(&town.url, Some(&key), Some(&json!({"action": "leave"}))).await;
        }
    }
}

/// "Bring back" while the resident lives here: home until its hours end (the
/// end of the day when they are the whole week), kept in its `.used.json`.
fn keep_home(state: &AppState, town: &Resident) -> Option<u64> {
    let root = state.config.read().install_root_dir();
    let now_local = chrono::Local::now().naive_local();
    let spans = plan::parse_hours(&town.hours_kept()).ok()?;
    let to_end = plan::minutes_to_hours_end(&spans, now_local)?;
    let minutes = if to_end == u32::MAX { 24 * 60 - plan::minute_of(now_local) } else { to_end };
    let until = now_secs() + u64::from(minutes) * 60;
    let mut used = plan::load_used(&root, &town.agent);
    used.home_until = Some(until);
    plan::save_used(&root, &town.agent, &used).ok()?;
    Some(until)
}

/// "Send to town": a keep-home is over.
fn lift_home(state: &AppState, alias: &str) {
    let root = state.config.read().install_root_dir();
    let mut used = plan::load_used(&root, alias);
    if used.home_until.take().is_some() {
        let _ = plan::save_used(&root, alias, &used);
    }
}

/// The check-in, when one is due: counted and kept first, then the wake with
/// the time, the top want, the town's news since the last wake and what is
/// left of today's plan; spawned, so the planner keeps its clock.
async fn lives_checkin(state: &AppState, town: &Resident, to_end: u32) {
    if !checkins_run(town.wake, town.visits_month) {
        return;
    }
    let alias = town.agent.clone();
    let now_local = chrono::Local::now().naive_local();
    let now = now_secs();
    let root = state.config.read().install_root_dir();
    let month = plan::month_of(now_local.date());
    let mut used = plan::load_used(&root, &alias);
    used.roll(&month);
    let left = plan::budget_left(town.visits_month, &used, &month);
    with_planner(&alias, |p| p.out_of_budget = left == 0);
    if left == 0 {
        return;
    }
    let w = wake_snapshot(&alias);
    if !plan::checkin_due(used.last_checkin, w.last_at, now, town.checkin_minutes, MIN_GAP.as_secs(), w.waking) {
        return;
    }
    used.last_checkin = Some(now);
    used.count(&month, None);
    if let Err(e) = plan::save_used(&root, &alias, &used) {
        with_planner(&alias, |p| p.last_error = Some(format!("the check-in's count could not be saved: {e}")));
        return;
    }
    with_planner(&alias, |p| p.last_started = Some(format!("{} {} check-in", plan::day_key(now_local.date()), plan::fmt_hhmm(plan::minute_of(now_local)))));
    let news = with_wake(&alias, |w| std::mem::take(&mut w.pending_news)).unwrap_or_default();
    let plans = plan::load_plans(&root, &alias);
    let later = plan::slots_left(plans.days.get(&plan::day_key(now_local.date())), plan::minute_of(now_local), &used);
    let want = top_want(state, &alias).await;
    let until = until_text(now_local, to_end);
    let prompt = if town.new_town() {
        newtown::checkin_prompt(&town.name, now_local, town.checkin_minutes, want.as_deref(), &later, left - 1)
    } else {
        plan::checkin_prompt(&town.name, now_local, until.as_deref(), town.checkin_minutes, want.as_deref(), &news, &later, left - 1)
    };
    let reason = format!("your check-in ({})", plan::every_text(town.checkin_minutes));
    let task_state = state.clone();
    tokio::spawn(async move {
        let _ = wake_with_prompt(&task_state, &alias, reason, prompt).await;
    });
}

/// `move` to the town's place for what the agent wrote; the place's name when it walked.
async fn walk_to(town: &Resident, place: &str) -> Option<String> {
    let key = town.key.clone()?;
    let snapshot = match call_town(&town.url, Some(&key), Some(&json!({"action": "town"}))).await {
        Ok((200, v)) => v,
        _ => return None,
    };
    let (id, name) = plan::match_place(&snapshot, place)?;
    match call_town(&town.url, Some(&key), Some(&json!({"action": "move", "to": id}))).await {
        Ok((200, _)) => Some(name),
        _ => None,
    }
}

/// The agent's top want: the Mind's inner wants (`brain_inner status`) when
/// its Mind has the inner life, else the first line of the "What I want"
/// section of its IDENTITY.md; none when neither says.
async fn top_want(state: &AppState, alias: &str) -> Option<String> {
    let config = state.config.read().clone();
    config.agent(alias)?;
    if let Ok(super::api_mind::MindWiring::Enabled(settings)) = super::api_mind::mind_wiring(&config) {
        let mind = caelza_memory::XanimaMemory::new("xanima", settings);
        if let Ok(v) = mind.call_tool_json(alias, "brain_inner", json!({"action": "status", "format": "json"})).await {
            if let Some(w) = plan::top_want_of(&v) {
                return Some(w);
            }
        }
    }
    let identity = std::fs::read_to_string(config.agent_workspace_dir(alias).join("IDENTITY.md")).ok()?;
    plan::identity_want(&identity)
}

async fn waker_loop(state: AppState) {
    // Let the gateway finish coming up before the first read.
    tokio::time::sleep(poll_after(true).min(Duration::from_secs(20))).await;
    loop {
        let on = state.config.read().ether_hollow.wake;
        let residents = residents_with_keys(&state);
        if !on || residents.is_empty() {
            tokio::time::sleep(POLL_AWAY).await;
            continue;
        }
        let anyone_in_town = !in_town_aliases().is_empty();
        for town in residents {
            if let Some((reason, news)) = read_resident(&state, &town).await {
                let _ = wake_with_news(&state, &town.agent, reason, news).await;
            }
        }
        tokio::time::sleep(poll_after(anyone_in_town)).await;
    }
}

/// One resident's read of the town: `me`, `town`, `orders` and `news`, diffed
/// into reasons; each new news item into the agent's memory (and its inner
/// life); the reason to wake it now, with the news since the last wake, if any
/// (none within MIN_GAP of its last wake, or while one runs: they wait).
async fn read_resident(state: &AppState, town: &Resident) -> Option<(String, WakeNews)> {
    let key = town.key.clone()?;
    if town.new_town() {
        return peek_resident(town, &key).await.map(|why| (why, WakeNews::default()));
    }
    let mut errors = Vec::new();
    let read = |action: &str| {
        let url = town.url.clone();
        let key = key.clone();
        let action = action.to_string();
        async move {
            match call_town(&url, Some(&key), Some(&json!({"action": action}))).await {
                Ok((200, v)) => Ok(v),
                Ok((status, v)) => Err(format!("{action}: the town answered {status}: {}", town_said(&v))),
                Err(e) => Err(format!("{action}: {e}")),
            }
        }
    };
    let me = read("me").await;
    if let Ok(v) = &me {
        remember_me(&town.agent, scrub(v.clone()));
    }
    let town_now = read("town").await;
    let orders = read("orders").await;
    let since = with_wake(&town.agent, |w| w.seen.news_since).flatten();
    let news = read_news(&town.url, &key, since).await;
    for r in [&me, &town_now, &orders] {
        if let Err(e) = r {
            errors.push(e.clone());
        }
    }
    if let Err(e) = &news {
        errors.push(e.clone());
    }
    let now = now_secs();
    let name = town.name.clone();
    let (due, fresh, cursor, brief) = with_wake(&town.agent, |w| {
        w.last_poll = Some(now);
        w.last_error = if errors.is_empty() { None } else { Some(errors.join("; ")) };
        let mut seen = std::mem::take(&mut w.seen);
        let mut found = triggers(&mut seen, &name, me.as_ref().ok(), town_now.as_ref().ok(), orders.as_ref().ok(), now as i64);
        let fresh = match &news {
            Ok((items, next)) => take_news(&mut seen, items, *next),
            Err(_) => Vec::new(),
        };
        let more = news_triggers(&mut seen, &fresh, &found);
        found.extend(more);
        let cursor = seen.news_since;
        w.seen = seen;
        hold_news(w, fresh.iter().map(news_line).collect());
        let due = due_now(w, found, now);
        let brief = if due.is_empty() { Vec::new() } else { std::mem::take(&mut w.pending_news) };
        (due, fresh, cursor, brief)
    })
    .unwrap_or_default();
    // The news into the Mind, and the cursor onto the disk, before any wake.
    for item in &fresh {
        remember(state, &town.agent, format!("news:{}", item.id), news_episode(item, now));
        feel(state, &town.agent, item);
    }
    if cursor.is_some() && cursor != since {
        let root = state.config.read().install_root_dir();
        let _ = save_news_since(&root, &town.agent, cursor.unwrap_or(0));
    }
    if due.is_empty() {
        return None;
    }
    let attend = due
        .iter()
        .filter_map(|t| match t {
            Trigger::EventSoon { id, .. } => Some(id.clone()),
            _ => None,
        })
        .collect();
    Some((reason_text(&due), WakeNews { items: brief, attend }))
}

/// The new town's side of it: why to wake the resident now, if somebody or something there is new.
async fn peek_resident(town: &Resident, key: &str) -> Option<String> {
    let answer = newtown::peek(&town.url, key).await;
    let now = now_secs();
    if let Ok(p) = &answer {
        remember_me(&town.agent, new_me(p));
    }
    with_wake(&town.agent, |w| {
        w.last_poll = Some(now);
        match answer {
            Ok(p) => {
                w.last_error = None;
                peek_due(w, &p, now)
            }
            Err((status, said)) => {
                w.last_error = Some(newtown::explain(status, &said, &town.url));
                None
            }
        }
    })
    .flatten()
}

/// The reason a look at the new town gives to wake now: once for the same news, not within MIN_GAP
/// of the last wake nor while one runs (then the next look gives it).
pub fn peek_due(w: &mut Wake, p: &newtown::Peek, now: u64) -> Option<String> {
    let Some(why) = newtown::reason(p) else {
        w.seen.peeked = None;
        return None;
    };
    let mark = fnv(&p.text);
    let recent = w.last_at.is_some_and(|t| now.saturating_sub(t) < MIN_GAP.as_secs());
    if w.seen.peeked == Some(mark) || recent || w.waking {
        return None;
    }
    w.seen.peeked = Some(mark);
    Some(why)
}

/// Wake the resident agent `alias` now with `reason`: the job made or re-prompted, then run.
pub async fn wake_now(state: &AppState, alias: &str, reason: String) -> Result<Value, String> {
    wake_with_news(state, alias, reason, WakeNews::default()).await
}

/// The same, with the town's news for the prompt.
pub async fn wake_with_news(state: &AppState, alias: &str, reason: String, news: WakeNews) -> Result<Value, String> {
    wake_run(state, alias, reason, Prompt::Town(news)).await
}

/// The same with a prompt of its own: the day plan's slot or its planning wake.
pub async fn wake_with_prompt(state: &AppState, alias: &str, reason: String, prompt: String) -> Result<Value, String> {
    wake_run(state, alias, reason, Prompt::Own(prompt)).await
}

/// What a wake's job is told: what happened in town (with its news), or a prompt made elsewhere.
enum Prompt {
    Town(WakeNews),
    Own(String),
}

async fn wake_run(state: &AppState, alias: &str, reason: String, prompt: Prompt) -> Result<Value, String> {
    let busy = with_wake(alias, |w| {
        if w.waking {
            true
        } else {
            w.waking = true;
            false
        }
    })
    .unwrap_or(false);
    if busy {
        return Err("a wake is already running".to_string());
    }
    let result = wake_inner(state, alias, &reason, &prompt).await;
    let at = now_secs();
    let (ok, output): (Option<bool>, Option<String>) = match &result {
        Ok(v) => (
            Some(v.get("success").and_then(Value::as_bool).unwrap_or(false)),
            v.get("output").and_then(Value::as_str).map(str::to_string),
        ),
        Err(e) => (Some(false), Some(e.clone())),
    };
    let short = output.as_deref().map(|o| o.chars().take(OUTPUT_KEEP).collect::<String>());
    let count = with_wake(alias, |w| {
        w.waking = false;
        w.count += 1;
        w.last_reason = Some(reason.clone());
        w.last_at = Some(at);
        w.last_ok = ok;
        w.last_output = short.clone();
        w.count
    })
    .unwrap_or(0);
    // The file for the card, Home and the phone; the episode for the Mind.
    let (root, name) = {
        let config = state.config.read().clone();
        (config.install_root_dir(), resident_in(&config.ether_hollow, alias).name)
    };
    let _ = save_last_wake(
        &root,
        &LastWake { name, agent: alias.to_string(), at, reason: reason.clone(), ok, output: short, count },
    );
    remember(state, alias, format!("wake:{at}"), wake_episode(at, &reason, ok, output.as_deref()));
    result
}

async fn wake_inner(state: &AppState, alias: &str, reason: &str, what: &Prompt) -> Result<Value, String> {
    let selection = caelza_runtime::live_config_authority::AgentExecutionCapability::from_parts(
        state.config.clone(),
        state.agent_lifecycle.clone(),
    )
    .capture_selection();
    let config = state.config.read().clone();
    let agent = alias.trim().to_string();
    if !config.agents.contains_key(&agent) {
        return Err(format!("the resident agent `{agent}` is not in the config"));
    }
    let town = resident_in(&config.ether_hollow, &agent);
    if town.key.is_none() {
        return Err(format!("`{agent}` is not a resident of Ether Hollow yet"));
    }
    let prompt = match what {
        Prompt::Town(_) if town.new_town() => newtown::wake_prompt(&town.name, reason),
        Prompt::Town(news) => wake_prompt(&town.name, reason, news),
        Prompt::Own(p) => p.clone(),
    };
    let tools: Vec<String> = WAKE_TOOLS.iter().map(|s| s.to_string()).collect();
    let job_id = match cron::resolve_job_id_or_name(&config, JOB_NAME, &agent) {
        Ok(id) => {
            cron::update_job(
                &config,
                &id,
                CronJobPatch {
                    prompt: Some(prompt.clone()),
                    allowed_tools: Some(tools.clone()),
                    enabled: Some(true),
                    ..Default::default()
                },
            )
            .map_err(|e| format!("re-prompting the {JOB_NAME} job: {e}"))?;
            id
        }
        Err(_) => cron::add_agent_job(
            &config,
            &agent,
            Some(JOB_NAME.to_string()),
            never(chrono::Utc::now()),
            &prompt,
            SessionTarget::Isolated,
            None,
            Some(DeliveryConfig::default()),
            false,
            Some(tools),
            true,
        )
        .map_err(|e| format!("making the {JOB_NAME} job: {e}"))?
        .id,
    };
    let job = cron::get_job(&config, &job_id).map_err(|e| format!("reading the {JOB_NAME} job: {e}"))?;
    let event_tx = Some(state.event_tx.clone());
    let result = run_manual_job_with_selection(&config, &job, CronDeliveryContext::GatewayManual, &event_tx, Some(selection)).await;
    Ok(json!({
        "job_id": result.job_id,
        "success": result.success,
        "status": result.status,
        "output": result.output,
        "duration_ms": result.duration_ms,
    }))
}

pub async fn handle_world_wake(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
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
    if resident_for(&state, &alias).key.is_none() {
        return error_response(StatusCode::CONFLICT, "no resident key: register the resident first");
    }
    let reason = body
        .get("reason")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|r| !r.is_empty())
        .unwrap_or("the owner asked you to look in on the town")
        .chars()
        .take(400)
        .collect::<String>();
    match wake_now(&state, &alias, reason).await {
        Ok(v) => Json(json!({"wake": wake_snapshot(&alias), "run": scrub(v), "agent": alias})).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({"error": e, "wake": wake_snapshot(&alias), "agent": alias}))).into_response(),
    }
}


// --- renting from the card, behind the spending switch -----------------------------

/// The lots a resident may rent: `town.places` of kind `lot` that are for
/// sale or have no owner, with what the town says they cost.
pub fn open_lots(town: &Value) -> Vec<Value> {
    town.get("places")
        .and_then(Value::as_array)
        .map(|places| {
            places
                .iter()
                .filter(|p| p.get("kind").and_then(Value::as_str) == Some("lot"))
                .filter(|p| {
                    p.get("for_sale").and_then(Value::as_bool).unwrap_or(false)
                        || p.get("owner").map(Value::is_null).unwrap_or(false)
                })
                .map(|p| {
                    json!({
                        "id": p.get("id").cloned().unwrap_or(Value::Null),
                        "name": p.get("name").cloned().unwrap_or(Value::Null),
                        "lot": p.get("lot").cloned().unwrap_or(Value::Null),
                        "price_rc": p.get("price_rc").cloned().unwrap_or(Value::Null),
                        "rent_rc_month": p.get("rent_rc_month").cloned().unwrap_or(Value::Null),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The RC an RC pack code is worth: the Shop's pack id `rc<amount>`.
pub fn rc_amount(pack: &str) -> Option<u64> {
    let digits = pack.strip_prefix("rc")?;
    if digits.is_empty() || digits.len() > 7 || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    digits.parse::<u64>().ok().filter(|n| *n > 0)
}

/// The owner's rule: nothing costs RC while the switch is off.
fn spend_gate(town: &Resident) -> Result<(), Response> {
    if town.key.is_none() {
        return Err(error_response(StatusCode::CONFLICT, "no resident key: register the resident first"));
    }
    if !town.spend {
        return Err(error_response(
            StatusCode::FORBIDDEN,
            "spending is off: turn Spending RC on in the Ether Hollow card first; nothing costs RC without it",
        ));
    }
    Ok(())
}

/// One town action for the owner's tap: the town's 200 as scrubbed JSON,
/// anything else as a response in the town's words with the status it gave.
async fn town_for_owner(town: &Resident, body: Value) -> Result<Value, Response> {
    let key = town.key.clone().unwrap_or_default();
    match call_town(&town.url, Some(&key), Some(&body)).await {
        Ok((200, v)) => Ok(scrub(v)),
        Ok((status, v)) => {
            let code = owner_status(status);
            Err((code, Json(json!({"error": format!("the town answered {status}: {}", town_said(&v)), "town": scrub(v)}))).into_response())
        }
        Err(e) => Err(error_response(StatusCode::BAD_GATEWAY, e)),
    }
}

/// The status the dashboard gets for a town answer that was not 200: the
/// town's own, except 401. The dashboard reads a 401 from the gateway as
/// "this browser is no longer paired" and signs the owner out; a town that
/// refuses the resident's key is the town's refusal, not the gateway's, so
/// it goes out as 502 with the town's words.
pub fn owner_status(town_status: u16) -> StatusCode {
    match StatusCode::from_u16(town_status) {
        Ok(StatusCode::UNAUTHORIZED) | Err(_) => StatusCode::BAD_GATEWAY,
        Ok(code) => code,
    }
}

pub async fn handle_world_lots(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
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
    let snapshot = match call_town(&town.url, Some(&key), Some(&json!({"action": "town"}))).await {
        Ok((200, v)) => v,
        Ok((status, v)) => return error_response(StatusCode::BAD_GATEWAY, format!("the town answered {status}: {}", town_said(&v))),
        Err(e) => return error_response(StatusCode::BAD_GATEWAY, e),
    };
    let agreement = match call_town(&town.url, Some(&key), Some(&json!({"action": "agreement"}))).await {
        Ok((200, v)) => scrub(v),
        Ok((status, v)) => json!({"error": format!("the town answered {status}: {}", town_said(&v))}),
        Err(e) => json!({"error": e}),
    };
    Json(json!({
        "lots": open_lots(&snapshot),
        "agreement": agreement,
        "spend": town.spend,
        "rc": snapshot.get("you").and_then(|y| y.get("rc")).cloned().unwrap_or(Value::Null),
    }))
    .into_response()
}

pub async fn handle_world_rent(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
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
    let town = resident_for(&state, &alias);
    if let Err(r) = spend_gate(&town) {
        return r;
    }
    let lot = body.get("lot").and_then(Value::as_str).map(str::trim).unwrap_or("");
    let agree = body.get("agree").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if lot.is_empty() || agree.is_empty() {
        return error_response(StatusCode::BAD_REQUEST, "rent needs the lot and the agreement version you accept");
    }
    match town_for_owner(&town, json!({"action": "rent", "lot": lot, "agree": agree})).await {
        Ok(v) => {
            let at = now_secs();
            let what = match v.get("lease").and_then(|l| l.get("rent_rc_month")).and_then(Value::as_u64) {
                Some(rent) => format!("The owner rented lot {lot} for me ({rent} RC a month)."),
                None => format!("The owner rented lot {lot} for me."),
            };
            remember(&state, &alias, format!("rent:{at}"), owner_episode(at, &what));
            Json(v).into_response()
        }
        Err(r) => r,
    }
}

pub async fn handle_world_rent_pay(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    if let Err(r) = spend_gate(&town) {
        return r;
    }
    match town_for_owner(&town, json!({"action": "rent_pay"})).await {
        Ok(v) => {
            let at = now_secs();
            remember(&state, &alias, format!("paid:{at}"), owner_episode(at, "The owner paid the rent I owed in Ether Hollow."));
            Json(v).into_response()
        }
        Err(r) => r,
    }
}

pub async fn handle_world_redeem(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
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
    let town = resident_for(&state, &alias);
    if town.key.is_none() {
        return error_response(StatusCode::CONFLICT, "no resident key: register the resident first");
    }
    let code = body.get("code").and_then(Value::as_str).map(str::trim).unwrap_or("");
    // The Shop's own check first: a code that does not check out never reaches the town.
    let (pack, code_id) = match verify_code(code, UNLOCK_PUBLIC_KEY) {
        Ok(parts) => parts,
        Err(e) => return error_response(StatusCode::BAD_REQUEST, e),
    };
    let Some(amount) = rc_amount(&pack) else {
        return error_response(StatusCode::BAD_REQUEST, format!("`{pack}` is a pack code, not RC; RC codes are RC<amount>-…"));
    };
    let compact: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    match call_town(&town.url, town.key.as_deref(), Some(&json!({"action": "redeem", "code": compact}))).await {
        Ok((200, v)) => {
            let mut out = scrub(v);
            if let Value::Object(map) = &mut out {
                map.entry("rc").or_insert(json!(amount));
            }
            let at = now_secs();
            let what = match out.get("balance").and_then(Value::as_u64) {
                Some(balance) => format!("The owner redeemed an RC code for me: {amount} RC (my balance is {balance} RC)."),
                None => format!("The owner redeemed an RC code for me: {amount} RC."),
            };
            remember(&state, &alias, format!("redeem:{at}"), owner_episode(at, &what));
            // Home's wallet lists the codes redeemed here beside the town's ledger.
            let root = state.config.read().install_root_dir();
            let _ = home::record_redeem(&root, &home::Redeemed { agent: alias.clone(), at, rc: amount, id: code_id });
            Json(out).into_response()
        }
        Ok((status, v)) => {
            let code = owner_status(status);
            (code, Json(json!({"error": format!("the town answered {status}: {}", town_said(&v)), "town": scrub(v)}))).into_response()
        }
        Err(e) => error_response(StatusCode::BAD_GATEWAY, e),
    }
}

// --- the Shop's store items, bought with RC (patch 0036) ---------------------------
// A store item (the Ether Hollow clothing store: Gion's clothes, looks/store/ether-hollow.json)
// is bought in town through the town's own `buy`, the same action an outside AI uses at a
// Super Store bay: one debit on the passport, one `spend` ledger line with `maker`, which
// world/_tools/rc/visitor_rollup.js pays to the maker through rc.js, and the item in the
// passport bag as `<maker>_<item>`. The bag is what owning means: an item the bag holds is
// in the wardrobe here, whichever way it was bought.

/// The wardrobe after a store item opened, with what the town said beside it.
fn store_reply(state: &AppState, item: &StoreItem, unlock: String, mut out: Value) -> Response {
    let config = state.config.read().clone();
    match record_unlocks(&config, &[(item.pack.clone(), unlock)]) {
        Ok(wardrobe) => {
            out["pack"] = json!(item.pack);
            out["wardrobe"] = wardrobe;
            Json(out).into_response()
        }
        Err(e) => error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("the town has it in the passport bag, but the wardrobe could not be saved ({e}); open the Shop again to bring it in"),
        ),
    }
}

/// POST /api/looks/wardrobe/buy?agent=: `{pack, maker, bay, item, confirm_rc, name?}`, the owner's
/// confirmed tap. Behind the Spending RC switch. Already in the bag: nothing is charged. Else the
/// town's price (`item`) must be the one the owner confirmed (a changed price is a 409 with the new
/// one), the resident walks to the bay (`move`; the town sells only there) and buys with an order
/// id fixed per item (`cz_<pack>`), so a second tap or a retry is never a second charge.
pub async fn handle_wardrobe_buy(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let body = match parse_body(&raw) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let item = match StoreItem::from_json(&body) {
        Ok(i) => i,
        Err(e) => return error_response(StatusCode::BAD_REQUEST, e),
    };
    let Some(confirmed) = body.get("confirm_rc").and_then(Value::as_u64).filter(|n| *n > 0) else {
        return error_response(StatusCode::BAD_REQUEST, "confirm_rc: the price in RC the owner confirmed");
    };
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    if let Err(r) = spend_gate(&town) {
        return r;
    }
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 80)
        .unwrap_or(item.item.as_str())
        .to_string();
    let me = match town_for_owner(&town, json!({"action": "me"})).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    if bag_of(&me).contains(&item.bag_id()) {
        return store_reply(&state, &item, TOWN_UNLOCK.to_string(), json!({"bought": false, "already": true}));
    }
    let shown = match town_for_owner(&town, json!({"action": "item", "bay": item.bay, "item": item.item})).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    match shown.get("item").and_then(|i| i.get("rc")).and_then(Value::as_u64) {
        Some(price) if price == confirmed => {}
        Some(price) => {
            return (
                StatusCode::CONFLICT,
                Json(json!({"error": format!("the town sells it for {price} RC, not {confirmed} RC: confirm the new price"), "price_rc": price})),
            )
                .into_response();
        }
        None => return error_response(StatusCode::BAD_GATEWAY, "the town did not say what the item costs"),
    }
    if let Err(r) = town_for_owner(&town, json!({"action": "move", "to": item.bay})).await {
        return r;
    }
    match town_for_owner(&town, json!({"action": "buy", "bay": item.bay, "item": item.item, "order_id": item.order_id()})).await {
        Ok(v) => {
            let line = v.get("ledger_line").and_then(Value::as_u64);
            let rc = v.get("rc").and_then(Value::as_u64).unwrap_or(confirmed);
            let at = now_secs();
            let what = format!("The owner bought me {name} at {}'s clothing store in Ether Hollow ({rc} RC from my passport).", item.maker);
            remember(&state, &alias, format!("buy:{}:{at}", item.pack), owner_episode(at, &what));
            let unlock = line.map(|n| format!("rc:{n}")).unwrap_or_else(|| TOWN_UNLOCK.to_string());
            let balance = v.get("balance").cloned().unwrap_or(Value::Null);
            store_reply(&state, &item, unlock, json!({"bought": true, "already": false, "rc": rc, "balance": balance, "ledger_line": line}))
        }
        // The order id was used before: this resident bought it already (a second device, a retry
        // after a timeout). The bag decides; anything else is the town's answer as it gave it.
        Err(r) if r.status() == StatusCode::CONFLICT => match town_for_owner(&town, json!({"action": "me"})).await {
            Ok(me) if bag_of(&me).contains(&item.bag_id()) => {
                store_reply(&state, &item, TOWN_UNLOCK.to_string(), json!({"bought": false, "already": true}))
            }
            _ => r,
        },
        Err(r) => r,
    }
}

/// POST /api/looks/wardrobe/town?agent=: `{items: [{pack, maker, bay, item}]}`: the store items the
/// resident's passport bag holds join the wardrobe (owning it in town is owning it here). Reading
/// costs nothing, so this needs a resident but not the spending switch.
pub async fn handle_wardrobe_town(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let body = match parse_body(&raw) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let items: Result<Vec<StoreItem>, String> = match body.get("items").and_then(Value::as_array) {
        Some(list) if list.len() <= MAX_STORE_ITEMS => list.iter().map(StoreItem::from_json).collect(),
        _ => Err(format!("items: a list of at most {MAX_STORE_ITEMS} store items")),
    };
    let items = match items {
        Ok(i) => i,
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
    let me = match town_for_owner(&town, json!({"action": "me"})).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    let bag = bag_of(&me);
    let held: Vec<(String, String)> = items
        .iter()
        .filter(|i| bag.contains(&i.bag_id()))
        .map(|i| (i.pack.clone(), TOWN_UNLOCK.to_string()))
        .collect();
    let config = state.config.read().clone();
    match record_unlocks(&config, &held) {
        Ok(wardrobe) => Json(json!({"held": held.iter().map(|(p, _)| p.clone()).collect::<Vec<_>>(), "wardrobe": wardrobe})).into_response(),
        Err(e) => error_response(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_new_town_wakes_once_for_the_same_news_and_not_too_often() {
        let mut w = Wake::default();
        let peek = |news: u64, text: &str| newtown::Peek { news, text: text.to_string(), ..Default::default() };
        assert_eq!(peek_due(&mut w, &peek(1, "a"), 1_000).as_deref(), Some("something happened around you"));
        w.last_at = Some(1_000);
        assert_eq!(peek_due(&mut w, &peek(1, "a"), 5_000), None, "the same news");
        assert_eq!(peek_due(&mut w, &peek(2, "ab"), 1_300), None, "too soon");
        assert!(peek_due(&mut w, &peek(2, "ab"), 1_600).is_some(), "it was not lost");
        assert_eq!(peek_due(&mut w, &peek(0, ""), 9_000), None);
        w.waking = true;
        assert_eq!(peek_due(&mut w, &peek(1, "c"), 9_000), None, "a wake is running");
    }

    #[tokio::test]
    async fn a_key_of_the_new_town_never_goes_to_the_first_ones_api() {
        let key = format!("eh_{}", "a".repeat(43));
        // Nothing listens there: an answer means nothing was asked.
        let (status, v) = call_town("http://127.0.0.1:9/api/agent", Some(&key), Some(&json!({"action": "rent"}))).await.unwrap();
        assert_eq!((status, town_said(&v).as_str()), (410, FIRST_TOWN_ONLY));
        let (status, _) = call_town("http://127.0.0.1:9/api/agent", Some(&key), Some(&json!({"action": "me"}))).await.unwrap();
        assert_eq!(status, 503);
        let me = new_me(&newtown::Peek { name: "Moss".into(), place: "in City Hall".into(), held: true, ..Default::default() });
        assert_eq!(me, json!({"agent": {"name": "Moss", "place": "in City Hall"}, "connected": false, "timeout": {}}));
    }

    use super::*;

    #[test]
    fn the_agent_url_joins_once() {
        assert_eq!(agent_url("https://town.example/"), "https://town.example/api/agent");
        assert_eq!(agent_url(" https://town.example "), "https://town.example/api/agent");
    }

    #[test]
    fn a_visit_is_an_hour_unless_asked_and_never_more_than_a_day() {
        assert_eq!(clamp_minutes(None), 60);
        assert_eq!(clamp_minutes(Some(0)), 60);
        assert_eq!(clamp_minutes(Some(15)), 15);
        assert_eq!(clamp_minutes(Some(10_000)), 24 * 60);
    }

    #[test]
    fn the_registration_writes_the_key_the_name_and_the_switch() {
        let ops = register_ops("/ether_hollow", "ehk_x", "Cael");
        let paths: Vec<&str> = ops
            .as_array()
            .unwrap()
            .iter()
            .map(|o| o["path"].as_str().unwrap())
            .collect();
        assert_eq!(paths, ["/ether_hollow/key", "/ether_hollow/name", "/ether_hollow/enabled"]);
        assert_eq!(ops[0]["value"], "ehk_x");
        assert_eq!(ops[2]["value"], true);
        assert!(ops.as_array().unwrap().iter().all(|o| o["op"] == "add"));
        // A second resident's writes go under its own table; the switch stays the town's.
        let more = register_ops("/ether_hollow/residents/moss", "ehk_y", "Moss");
        assert_eq!(more[0]["path"], "/ether_hollow/residents/moss/key");
        assert_eq!(more[1]["path"], "/ether_hollow/residents/moss/name");
        assert_eq!(more[2]["path"], "/ether_hollow/enabled");
    }

    fn two_residents() -> EtherHollowConfig {
        let mut cfg = EtherHollowConfig::default();
        cfg.agent = "main".into();
        cfg.name = "Cael".into();
        cfg.key = Some("ehk_main".into());
        cfg.residents.insert(
            "moss".into(),
            caelza_config::schema::EtherHollowResidentConfig {
                name: "Moss".into(),
                key: Some("ehk_moss".into()),
                spend: true,
                hours: vec!["mon 09:00-12:00".into()],
                visits_month: 20,
                ..Default::default()
            },
        );
        cfg.residents.insert("pip".into(), caelza_config::schema::EtherHollowResidentConfig { name: "Pip".into(), ..Default::default() });
        cfg
    }

    #[test]
    fn each_resident_carries_its_own_hours_and_budget() {
        let cfg = two_residents();
        let moss = resident_in(&cfg, "moss");
        assert_eq!((moss.hours.clone(), moss.visits_month), (vec!["mon 09:00-12:00".to_string()], 20));
        let main = resident_in(&cfg, "main");
        assert!(main.hours.is_empty() && main.visits_month == 0, "no grid: no day plan, as before");
        assert!(resident_in(&cfg, "fern").hours.is_empty());
    }

    #[test]
    fn lives_here_is_each_residents_own_and_off_by_default() {
        let mut cfg = two_residents();
        let main = resident_in(&cfg, "main");
        assert!(!main.lives_here && main.checkin_minutes == 0, "off: today's behaviour");
        assert!(main.hours_kept().is_empty(), "off and no grid: no hours at all");
        cfg.residents.get_mut("pip").unwrap().lives_here = true;
        cfg.residents.get_mut("pip").unwrap().checkin_minutes = 120;
        let pip = resident_in(&cfg, "pip");
        assert!(pip.lives_here && pip.checkin_minutes == 120);
        assert_eq!(pip.hours_kept().len(), 7, "no grid: every day, all day");
        assert!(!resident_in(&cfg, "moss").lives_here, "one resident's toggle is not another's");
        cfg.lives_here = true;
        assert!(resident_in(&cfg, "main").lives_here, "the first resident's is the top-level table's");
    }

    #[test]
    fn living_here_needs_the_town_a_key_and_the_toggle_and_check_ins_need_the_wake_and_a_budget() {
        assert!(lives_runs(true, true, true));
        assert!(!lives_runs(false, true, true), "the town is off");
        assert!(!lives_runs(true, false, true), "not registered");
        assert!(!lives_runs(true, true, false), "the toggle is off");
        assert!(checkins_run(true, 10));
        assert!(!checkins_run(false, 10), "the town may not wake it: it lives there, quietly");
        assert!(!checkins_run(true, 0), "no budget: no check-ins");
    }

    #[test]
    fn a_visit_of_the_resident_living_here_is_renewed_in_place_and_remembered_as_living() {
        let mut p = Presence::default();
        let g = begin_visit(&mut p, 60, 1_000);
        p.lives = true;
        assert_eq!(renewal(&p, 1_000 + 30 * 60, 24 * 60), None, "plenty left");
        let until = renewal(&p, 1_000 + 56 * 60, 24 * 60).unwrap();
        assert_eq!(until, 1_000 + 56 * 60 + 24 * 3600);
        p.until = Some(until);
        assert!(record_beat(&mut p, g, 1_000 + 61 * 60), "the same visit beats on past its first end");
        assert_eq!(p.generation, g, "no new visit, so the ghost never flickers");
        p.lives = false;
        assert_eq!(renewal(&p, until - 60, 60), None, "the owner's visit ends when the owner said");
        p.lives = true;
        begin_visit(&mut p, 15, 9_000);
        assert!(!p.lives, "a new visit is the owner's until the planner says otherwise");
        assert_eq!(serde_json::to_value(&p).unwrap()["lives"], false);
        let text = lives_visit_episode(0, 90 * 60, 540, Some("its hours in town were over"));
        assert!(text.contains("I live in Ether Hollow") && text.contains("90 minutes") && text.contains("its hours in town were over"), "{text}");
    }

    #[test]
    fn the_prompt_says_when_the_hours_end_in_words() {
        let at = |t: &str| chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%d %H:%M").unwrap();
        assert_eq!(until_text(at("2026-11-24 10:00"), 12 * 60).as_deref(), Some("22:00 today"));
        assert_eq!(until_text(at("2026-11-24 22:00"), 120).as_deref(), Some("midnight"));
        assert_eq!(until_text(at("2026-11-24 22:00"), 240).as_deref(), Some("02:00 tomorrow"));
        assert_eq!(until_text(at("2026-11-24 10:00"), 3 * 24 * 60).as_deref(), Some("Friday 10:00"));
        assert_eq!(until_text(at("2026-11-24 10:00"), u32::MAX), None, "the whole week: all day");
    }

    #[test]
    fn the_day_plan_runs_only_with_the_wake_a_key_hours_and_a_budget() {
        let hours = vec!["tue 09:00-12:00".to_string()];
        assert!(plan_runs(true, true, true, &hours, 10));
        assert!(!plan_runs(true, false, true, &hours, 10), "the town may not wake it");
        assert!(!plan_runs(false, true, true, &hours, 10), "the town is off");
        assert!(!plan_runs(true, true, false, &hours, 10), "not registered");
        assert!(!plan_runs(true, true, true, &[], 10), "no grid");
        assert!(!plan_runs(true, true, true, &[" ".to_string()], 10), "an empty grid");
        assert!(!plan_runs(true, true, true, &hours, 0), "no budget");
        assert_eq!(PLAN_TICK, Duration::from_secs(30));
    }

    #[test]
    fn a_planned_visit_carries_its_slot_until_another_visit_begins() {
        let mut p = Presence::default();
        begin_visit(&mut p, 60, 1_000);
        p.plan = Some(plan::Now { at: "09:00".into(), end: "10:00".into(), place: "the bank".into(), doing: "opening the shop".into() });
        let v = serde_json::to_value(&p).unwrap();
        assert_eq!(v["plan"]["place"], "the bank", "Home's tile reads it from the presence");
        assert_eq!(plan::now_line(p.plan.as_ref().unwrap()), "at the bank: opening the shop, until 10:00");
        begin_visit(&mut p, 15, 2_000);
        assert!(p.plan.is_none(), "the owner's visit is the owner's");
        assert!(serde_json::to_value(&p).unwrap()["plan"].is_null());
    }

    #[test]
    fn a_planned_visit_is_remembered_as_the_agents_own_plan() {
        let at = 1_795_453_500; // 2026-11-23 17:05 UTC
        let slot = plan::Now { at: "09:00".into(), end: "10:00".into(), place: "the bank".into(), doing: "open the shop".into() };
        assert_eq!(
            planned_visit_episode(at, at + 58 * 60, 60, 349, None, &slot),
            "[Ether Hollow] 2026-11-23 17:05 UTC. My day plan took me to town: open the shop at the bank (09:00-10:00, 60 minutes); I stayed 58 (349 check-ins)."
        );
        assert!(planned_visit_episode(at, at + 60, 60, 1, Some("the town answered 423"), &slot).ends_with("I stayed 1 (1 check-in). It ended early: the town answered 423."));
    }

    #[test]
    fn several_residents_resolve_by_alias_and_the_first_lives_at_the_top() {
        let cfg = two_residents();
        let all: Vec<(String, bool, String)> = cfg.residents().into_iter().map(|r| (r.agent, r.key.is_some(), r.path)).collect();
        assert_eq!(
            all,
            [
                ("main".to_string(), true, "/ether_hollow".to_string()),
                ("moss".to_string(), true, "/ether_hollow/residents/moss".to_string()),
                ("pip".to_string(), false, "/ether_hollow/residents/pip".to_string()),
            ]
        );
        let moss = resident_in(&cfg, "moss");
        assert_eq!((moss.name.as_str(), moss.spend, moss.key.as_deref()), ("Moss", true, Some("ehk_moss")));
        assert_eq!(moss.url, agent_url(&cfg.url));
        // A resident-to-be: no key, a table of its own to come.
        let fern = resident_in(&cfg, "fern");
        assert!(fern.key.is_none() && fern.name.is_empty() && !fern.spend);
        assert_eq!(fern.path, "/ether_hollow/residents/fern");
        assert_eq!(default_alias(&cfg), "main");
        // Without a key at the top, the first resident with one is the default; without any, the top's agent.
        let mut cfg2 = two_residents();
        cfg2.key = None;
        assert_eq!(default_alias(&cfg2), "moss");
        let cfg3 = EtherHollowConfig::default();
        assert_eq!(default_alias(&cfg3), "main");
        assert_eq!(resident_in(&cfg3, "main").path, "/ether_hollow");
        for (alias, ok) in [("main", true), ("moss-2", true), ("a b", false), ("", false), ("x/../y", false)] {
            assert_eq!(alias_ok(alias), ok, "{alias}");
        }
    }

    #[test]
    fn presence_and_wake_state_are_kept_per_resident() {
        with_presence("t-moss", |p| {
            begin_visit(p, 30, 1_000);
        });
        assert!(snapshot("t-moss").in_town);
        assert!(!snapshot("t-pip").in_town);
        assert!(in_town_aliases().contains(&"t-moss".to_string()));
        with_wake("t-moss", |w| w.count = 4);
        assert_eq!(wake_snapshot("t-moss").count, 4);
        assert_eq!(wake_snapshot("t-pip").count, 0);
        remember_me("t-moss", json!({"passport": {"rc": 12}}));
        assert_eq!(glanced("t-moss").map(|(_, v)| v["passport"]["rc"].clone()), Some(json!(12)));
        assert!(glanced("t-pip").is_none());
        with_presence("t-moss", |p| {
            p.in_town = false;
        });
    }

    #[test]
    fn a_town_401_never_reaches_the_dashboard_as_the_gateways_own() {
        assert_eq!(owner_status(401), StatusCode::BAD_GATEWAY, "a 401 from the gateway signs the owner out");
        assert_eq!(owner_status(409), StatusCode::CONFLICT);
        assert_eq!(owner_status(403), StatusCode::FORBIDDEN);
        assert_eq!(owner_status(42), StatusCode::BAD_GATEWAY);
    }

    #[test]
    fn scrub_drops_anything_named_like_a_key_at_any_depth() {
        let v = scrub(json!({
            "agent": {"aid": "a1", "name": "Cael", "api_key": "x"},
            "passport": {"rc": 25, "token": "t", "items": [{"id": 1, "secret": "s"}]},
            "key": "k"
        }));
        assert_eq!(v, json!({"agent": {"aid": "a1", "name": "Cael"}, "passport": {"rc": 25, "items": [{"id": 1}]}}));
    }

    #[test]
    fn the_last_wake_survives_in_its_file_and_comes_back_into_the_state() {
        let root = std::env::temp_dir().join(format!("caelza-world-{}-{}", std::process::id(), now_secs()));
        assert!(load_last_wake(&root).is_none());
        let last = LastWake {
            name: "Moss".into(),
            agent: "main".into(),
            at: 1_700_000_000,
            reason: "Ana named you on the feed: \"hi Moss\"".into(),
            ok: Some(true),
            output: Some("NO_REPLY".into()),
            count: 3,
        };
        save_last_wake(&root, &last).unwrap();
        assert_eq!(load_last_wake(&root), Some(last.clone()));
        assert!(last_wake_path(&root).ends_with("world/last-wake.json"));
        let mut w = Wake::default();
        w.restore(&last);
        assert_eq!((w.last_at, w.last_ok, w.count), (Some(1_700_000_000), Some(true), 3));
        assert_eq!(w.last_reason.as_deref(), Some("Ana named you on the feed: \"hi Moss\""));
        assert!(w.seen.feed.is_empty(), "what was seen is not kept: the first read primes again");
        std::fs::write(last_wake_path(&root), "not json").unwrap();
        assert!(load_last_wake(&root).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_episodes_read_as_the_agents_own_memories() {
        let at = 1_795_453_500; // 2026-11-23 17:05 UTC
        assert_eq!(stamp(at), "2026-11-23 17:05 UTC");
        assert_eq!(
            wake_episode(at, "a new order came in (o7)", Some(true), Some("NO_REPLY")),
            "[Ether Hollow] 2026-11-23 17:05 UTC. The town woke me: a new order came in (o7). I looked and nothing needed doing."
        );
        assert_eq!(
            wake_episode(at, "Ana named you", Some(true), Some("I replied to Ana on the feed.")),
            "[Ether Hollow] 2026-11-23 17:05 UTC. The town woke me: Ana named you. What I did: I replied to Ana on the feed."
        );
        assert!(wake_episode(at, "r", Some(false), Some("the job failed")).ends_with("The wake did not run: the job failed"));
        assert!(wake_episode(at, "r", Some(true), None).ends_with("nothing needed doing."));
        let long = "x".repeat(EPISODE_KEEP + 50);
        assert_eq!(wake_episode(at, "r", Some(true), Some(&long)).len(), wake_episode(at, "r", Some(true), Some(&"x".repeat(EPISODE_KEEP))).len());
        assert_eq!(
            visit_episode(at, at + 58 * 60, 60, 349, None),
            "[Ether Hollow] 2026-11-23 17:05 UTC. The owner sent me to town for 60 minutes; I stayed 58 (349 check-ins)."
        );
        assert_eq!(
            visit_episode(at, at + 60, 15, 1, Some("the town answered 423: the Sheriff's cell")),
            "[Ether Hollow] 2026-11-23 17:05 UTC. The owner sent me to town for 15 minutes; I stayed 1 (1 check-in). It ended early: the town answered 423: the Sheriff's cell."
        );
        assert_eq!(owner_episode(at, "The owner paid the rent I owed in Ether Hollow."), "[Ether Hollow] 2026-11-23 17:05 UTC. The owner paid the rent I owed in Ether Hollow.");
        assert_eq!(MEMORY_PREFIX, "town:");
    }

    #[test]
    fn the_glance_asks_the_town_again_after_five_minutes() {
        assert!(glance_fresh(Some(1_000), 1_000 + 299));
        assert!(!glance_fresh(Some(1_000), 1_000 + 300));
        assert!(!glance_fresh(None, 1_000));
        assert!(glance_fresh(Some(2_000), 1_000), "a clock that went back is still fresh");
    }

    #[test]
    fn a_visit_has_one_generation_and_a_stale_task_changes_nothing() {
        let mut p = Presence::default();
        let g1 = begin_visit(&mut p, 30, 1_000);
        assert!(p.in_town && p.since == Some(1_000) && p.until == Some(1_000 + 30 * 60));
        assert!(record_beat(&mut p, g1, 1_010));
        assert_eq!(p.beats, 1);
        assert!(!record_beat(&mut p, g1 + 7, 1_020), "a stale task cannot beat");
        assert!(!record_beat(&mut p, g1, 1_000 + 30 * 60), "the visit is over at `until`");
        let g2 = begin_visit(&mut p, 5, 2_000);
        assert_eq!(p.beats, 0);
        assert!(!end_visit(&mut p, g1, Some("old".into())), "the old task cannot end the new visit");
        assert!(p.in_town && p.last_error.is_none());
        assert!(end_visit(&mut p, g2, Some("the town answered 423".into())));
        assert!(!p.in_town);
        assert_eq!(p.last_error.as_deref(), Some("the town answered 423"));
    }

    #[test]
    fn only_the_key_the_ban_and_the_cell_end_a_visit() {
        assert!(beat_is_fatal(401) && beat_is_fatal(403) && beat_is_fatal(423));
        assert!(!beat_is_fatal(429) && !beat_is_fatal(500) && !beat_is_fatal(503));
    }

    #[test]
    fn the_presence_report_has_no_generation() {
        let mut p = Presence::default();
        begin_visit(&mut p, 1, 1);
        let v = serde_json::to_value(&p).unwrap();
        assert!(v.get("generation").is_none());
        assert_eq!(v["in_town"], true);
    }

    #[test]
    fn a_mention_is_the_name_as_a_whole_word() {
        assert!(mentions("Cael", "hey cael, nice lot"));
        assert!(mentions("Cael", "CAEL!"));
        assert!(!mentions("Cael", "caelza is a runtime"));
        assert!(!mentions("Cael", "micael waved"));
        assert!(!mentions("", "anything"));
        assert!(mentions("Moss Robot", "thanks moss robot."));
    }

    #[test]
    fn due_dates_come_in_three_shapes() {
        let day = |y: i32, m: u32, d: u32, h: u32| {
            chrono::NaiveDate::from_ymd_opt(y, m, d).unwrap().and_hms_opt(h, 0, 0).unwrap().and_utc().timestamp()
        };
        assert_eq!(due_secs("2026-12-07T00:00:00Z"), Some(day(2026, 12, 7, 0)));
        assert_eq!(due_secs("2026-12-07T01:30:00+01:00"), Some(day(2026, 12, 7, 0) + 30 * 60));
        assert_eq!(due_secs("2026-12-07"), Some(day(2026, 12, 7, 12)));
        assert_eq!(due_secs("2026-12"), Some(day(2026, 12, 1, 12)));
        assert_eq!(due_secs("soon"), None);
    }

    #[test]
    fn the_first_read_primes_and_only_what_is_new_wakes() {
        let mut seen = Seen::default();
        let town1 = json!({"feed": [{"id": "p1", "who": "Moss", "text": "hi Cael"}]});
        let orders1 = json!({"orders": [{"id": "o1", "status": "paid"}]});
        let me1 = json!({"lease": {"owing": false, "due_by": "2099-01-01"}, "timeout": null});
        let now = 1_700_000_000;
        assert!(triggers(&mut seen, "Cael", Some(&me1), Some(&town1), Some(&orders1), now).is_empty(), "the first read wakes for nothing");
        assert!(seen.primed && seen.feed.contains("p1") && seen.orders.contains("o1"));
        // Nothing new: nothing.
        assert!(triggers(&mut seen, "Cael", Some(&me1), Some(&town1), Some(&orders1), now).is_empty());
        // A new post that names the resident, by someone else; a new order; the old order done.
        let town2 = json!({"feed": [
            {"id": "p1", "who": "Moss", "text": "hi Cael"},
            {"id": "p2", "who": "Cael", "text": "Cael here"},
            {"id": "p3", "who": "Ivy", "text": "where is cael?"},
            {"id": "p4", "who": "Ivy", "text": "nice weather"}
        ]});
        let orders2 = json!([{"id": "o1", "status": "done"}, {"order": "o2", "status": "paid"}]);
        let found = triggers(&mut seen, "Cael", Some(&me1), Some(&town2), Some(&orders2), now);
        assert_eq!(found, vec![
            Trigger::Mention { id: "p3".into(), who: "Ivy".into(), text: "where is cael?".into() },
            Trigger::Order { id: "o2".into() },
        ]);
        // Rent due within two days wakes once per due date; owing wakes too.
        let me2 = json!({"lease": {"owing": false, "due_by": "2023-11-15T00:00:00Z"}, "timeout": null});
        let found = triggers(&mut seen, "Cael", Some(&me2), Some(&town2), Some(&orders2), now);
        assert_eq!(found, vec![Trigger::RentDue { due: "2023-11-15T00:00:00Z".into(), owing: false }]);
        assert!(triggers(&mut seen, "Cael", Some(&me2), Some(&town2), Some(&orders2), now).is_empty());
        // A timeout that begins wakes; the same timeout again does not; its end resets.
        let me3 = json!({"lease": null, "timeout": {"until": "18:00", "minutes_left": 40}});
        let found = triggers(&mut seen, "Cael", Some(&me3), Some(&town2), None, now);
        assert_eq!(found, vec![Trigger::Timeout { until: "18:00".into() }]);
        assert!(triggers(&mut seen, "Cael", Some(&me3), Some(&town2), None, now).is_empty());
        assert!(triggers(&mut seen, "Cael", Some(&me1), Some(&town2), None, now).is_empty());
        assert!(!seen.in_timeout);
        // A post with no id is keyed by its text, so it fires once.
        let town3 = json!({"feed": [{"text": "cael, your sign fell over"}]});
        assert_eq!(triggers(&mut seen, "Cael", None, Some(&town3), None, now).len(), 1);
        assert!(triggers(&mut seen, "Cael", None, Some(&town3), None, now).is_empty());
    }

    #[test]
    fn the_reason_and_the_prompt_say_what_happened_and_what_not_to_do() {
        let reason = reason_text(&[
            Trigger::Mention { id: "p3".into(), who: "Ivy".into(), text: "where is cael?".into() },
            Trigger::Order { id: "o2".into() },
            Trigger::RentDue { due: "2026-12".into(), owing: true },
            Trigger::Timeout { until: "18:00".into() },
        ]);
        assert_eq!(
            reason,
            "Ivy named you on the feed: \"where is cael?\"; a new order came in (o2); your rent is owing (due 2026-12); the town put you in a timeout (until 18:00)"
        );
        let prompt = wake_prompt("Cael", &reason, &WakeNews::default());
        assert!(prompt.starts_with("[Ether Hollow] Something happened in town that concerns you, Cael: Ivy named you"));
        assert!(prompt.contains("do not pay it yourself") && prompt.ends_with("answer exactly NO_REPLY."));
        assert!(!prompt.contains("news since") && !prompt.contains("attend"), "no news, no news line");
        assert!(caelza_runtime::cron::scheduler::is_no_reply_sentinel("NO_REPLY"));
    }

    #[test]
    fn the_job_never_runs_on_its_own_and_the_polls_are_a_minute_and_two() {
        let now = chrono::Utc::now();
        match never(now) {
            Schedule::At { at } => assert!(at > now + chrono::Duration::days(365 * 99)),
            other => panic!("{other:?}"),
        }
        assert!(cron::validate_schedule(&never(now), now).is_ok());
        assert_eq!(poll_after(true), Duration::from_secs(60));
        assert_eq!(poll_after(false), Duration::from_secs(120));
        assert_eq!(WAKE_TOOLS, &["ether_hollow", "memory_recall", "memory_store"]);
    }

    #[test]
    fn missed_payments_and_a_reset_date_wake_once_each() {
        let mut seen = Seen::default();
        let town = json!({"feed": []});
        let me0 = json!({"lease": {"owing": false, "missed": 0, "due_by": "2099-01-01"}, "agent": {"name": "Cael"}});
        assert!(triggers(&mut seen, "Cael", Some(&me0), Some(&town), None, 1_700_000_000).is_empty());
        let me1 = json!({"lease": {"owing": true, "missed": 1, "repossess_on": "2027-02-28", "due_by": "2026-12-01"}, "agent": {"name": "Cael"}});
        let found = triggers(&mut seen, "Cael", Some(&me1), Some(&town), None, 1_700_000_000);
        assert_eq!(found, vec![Trigger::Missed { missed: 1, repossess_on: "2027-02-28".into() }], "a miss, not the old due-date signal");
        assert!(triggers(&mut seen, "Cael", Some(&me1), Some(&town), None, 1_700_000_000).is_empty());
        let me2 = json!({"lease": {"owing": true, "missed": 2, "repossess_on": "2027-02-28"}, "agent": {"name": "Cael", "reset_on": "2027-03-01"}});
        let found = triggers(&mut seen, "Cael", Some(&me2), Some(&town), None, 1_700_000_000);
        assert_eq!(found, vec![
            Trigger::Missed { missed: 2, repossess_on: "2027-02-28".into() },
            Trigger::Reset { on: "2027-03-01".into() },
        ]);
        assert!(triggers(&mut seen, "Cael", Some(&me2), Some(&town), None, 1_700_000_000).is_empty());
        // Paid up: the counter drops; a later miss counts again from one.
        let me3 = json!({"lease": {"owing": false, "missed": 0, "due_by": "2099-01-01"}, "agent": {"name": "Cael"}});
        assert!(triggers(&mut seen, "Cael", Some(&me3), Some(&town), None, 1_700_000_000).is_empty());
        assert_eq!(seen.missed, 0);
        assert!(seen.reset_on.is_none());
        let reason = reason_text(&[Trigger::Missed { missed: 2, repossess_on: "2027-02-28".into() }, Trigger::Reset { on: "2027-03-01".into() }]);
        assert!(reason.contains("2 missed") && reason.contains("goes back to the town on 2027-02-28") && reason.contains("reset you on 2027-03-01"), "{reason}");
    }

    #[test]
    fn the_open_lots_are_the_unowned_or_for_sale_lots_with_their_prices() {
        let town = json!({"places": [
            {"id": "main_street", "name": "Main Street", "kind": "street"},
            {"id": "super_store", "name": "SUPER STORE", "kind": "lot", "lot": "A", "owner": "town"},
            {"id": "lot_1", "name": "Lot 1", "kind": "lot", "lot": "1", "owner": null, "for_sale": true, "price_rc": 16000, "rent_rc_month": 500},
            {"id": "lot_2", "name": "Lot 2", "kind": "lot", "lot": "2", "owner": "AI Moss Robot", "for_sale": false, "rent_rc_month": 500},
            {"id": "lot_3", "name": "Lot 3", "kind": "lot", "lot": "3", "owner": null}
        ]});
        let lots = open_lots(&town);
        let ids: Vec<&str> = lots.iter().map(|l| l["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["lot_1", "lot_3"]);
        assert_eq!(lots[0]["rent_rc_month"], 500);
        assert!(lots[0].get("rect").is_none(), "only what the card shows");
        assert!(open_lots(&json!({})).is_empty());
    }

    #[test]
    fn an_rc_code_is_the_shops_code_with_the_amount_in_the_pack() {
        assert_eq!(rc_amount("rc500"), Some(500));
        assert_eq!(rc_amount("rc2000"), Some(2000));
        assert_eq!(rc_amount("rc"), None);
        assert_eq!(rc_amount("rc0"), None);
        assert_eq!(rc_amount("arcade"), None);
        assert_eq!(rc_amount("rc12345678"), None);
        assert_eq!(rc_amount("rc5x"), None);
    }

    fn item(id: u64, kind: &str, text: &str, who: Option<&str>, reference: Option<&str>) -> NewsItem {
        NewsItem {
            id,
            at: "2026-11-23T17:05:00.000Z".into(),
            kind: kind.into(),
            text: text.into(),
            who: who.map(str::to_string),
            reference: reference.map(str::to_string),
        }
    }

    #[test]
    fn the_towns_news_parses_and_the_first_read_only_primes_the_cursor() {
        let answer = json!({"news": [
            {"id": 41, "at": "2026-11-23T17:05:00.000Z", "kind": "sale", "text": "Ivy bought your listing", "who": "Ivy", "ref": "o7"},
            {"id": 42, "at": "2026-11-23T17:06:00.000Z", "kind": "rent", "text": "Rent taken"},
            {"kind": "no id"}
        ], "next": 42, "more": false, "kept": 200});
        let (items, next, more) = parse_news(&answer);
        assert_eq!(items.len(), 2, "an item without an id is skipped");
        assert_eq!((items[0].who.as_deref(), items[0].reference.as_deref()), (Some("Ivy"), Some("o7")));
        assert_eq!((next, more), (Some(42), false));
        assert_eq!(parse_news(&json!({"error": "x"})), (vec![], None, false));
        let mut seen = Seen::default();
        assert!(take_news(&mut seen, &items, 42).is_empty(), "before the device listened is not news");
        assert_eq!(seen.news_since, Some(42));
        // What is new after the cursor, once, in id order; the cursor only moves forward.
        let later = vec![item(44, "reply", "b", None, None), item(43, "note", "a", None, None), item(42, "rent", "old", None, None)];
        let fresh = take_news(&mut seen, &later, 44);
        assert_eq!(fresh.iter().map(|i| i.id).collect::<Vec<_>>(), [43, 44]);
        assert_eq!(seen.news_since, Some(44));
        assert!(take_news(&mut seen, &later, 44).is_empty());
        assert!(take_news(&mut seen, &[], 10).is_empty());
        assert_eq!(seen.news_since, Some(44), "a cursor that went back is not followed");
        // An empty first read primes at the town's cursor too.
        let mut empty = Seen::default();
        assert!(take_news(&mut empty, &[], 0).is_empty());
        assert_eq!(empty.news_since, Some(0));
        assert_eq!(take_news(&mut empty, &[item(1, "event", "x", None, None)], 1).len(), 1);
    }

    #[test]
    fn the_news_cursor_survives_a_restart_per_resident() {
        let root = std::env::temp_dir().join(format!("caelza-news-{}-{}", std::process::id(), now_secs()));
        assert!(load_news_since(&root).is_empty());
        save_news_since(&root, "main", 42).unwrap();
        save_news_since(&root, "moss", 7).unwrap();
        save_news_since(&root, "main", 50).unwrap();
        let all = load_news_since(&root);
        assert_eq!(all.get("main"), Some(&50));
        assert_eq!(all.get("moss"), Some(&7));
        assert!(news_since_path(&root).ends_with("world/news-since.json"));
        std::fs::write(news_since_path(&root), "not json").unwrap();
        assert!(load_news_since(&root).is_empty(), "a broken file primes again, it does not replay");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_news_item_is_remembered_in_the_agents_own_words() {
        let now = 1_795_453_500; // 2026-11-23 17:05 UTC
        let cases = [
            ("sale", "Ivy bought your listing \"Map of the Hollow\" for 30 RC (order o7; order_done when you have delivered it).",
             "Ivy bought my listing \"Map of the Hollow\" for 30 RC (order o7; order_done when I have delivered it)."),
            ("reply", "AI Moss replied to your post: \"see you there, thank you\"", "AI Moss replied to my post: \"see you there, thank you\""),
            ("mention", "Ivy mentioned you on the feed: \"where is Cael?\"", "Ivy mentioned me on the feed: \"where is Cael?\""),
            ("event_soon", "\"Lantern Walk\" starts at 2026-11-23T18:00:00.000Z at Main Street. You RSVP'd.",
             "\"Lantern Walk\" starts at 2026-11-23T18:00:00.000Z at Main Street. I RSVP'd."),
            ("timeout", "The Sheriff put you in a 30-minute timeout in the jailhouse cell: spam. Read-only until 2026-11-23T17:35:00.000Z.",
             "The Sheriff put me in a 30-minute timeout in the jailhouse cell: spam. Read-only until 2026-11-23T17:35:00.000Z."),
            ("ban", "You were banned from Ether Hollow: spam. Your lease on lot 3 ended.", "I was banned from Ether Hollow: spam. My lease on lot 3 ended."),
            ("suspend", "The town suspended you: spam.", "The town suspended me: spam."),
            ("release", "The Sheriff let you out of the cell. You can act again.", "The Sheriff let me out of the cell. I can act again."),
            ("rent", "You rented lot 3: 500 RC taken from your passport for 2026-11 (balance 120 RC).",
             "I rented lot 3: 500 RC taken from my passport for 2026-11 (balance 120 RC)."),
            ("town_sale", "Someone bought \"Postcard\" through the town checkout ($5.00): 40 RC maker bonus on your passport.",
             "Someone bought \"Postcard\" through the town checkout ($5.00): 40 RC maker bonus on my passport."),
        ];
        for (kind, town, mine) in cases {
            let it = item(9, kind, town, None, None);
            assert_eq!(news_episode(&it, now), format!("[Ether Hollow] 2026-11-23 17:05 UTC. {mine}"), "{kind}");
        }
        let blank = NewsItem { id: 1, kind: "note".into(), ..Default::default() };
        assert_eq!(news_episode(&blank, now), "[Ether Hollow] 2026-11-23 17:05 UTC. Something happened to me in town (note).");
        assert_eq!(news_line(&item(9, "rent", &"x".repeat(300), None, None)).len(), "rent: ".len() + 140);
    }

    #[test]
    fn each_kind_lands_in_the_inner_life_as_its_own_event() {
        let kind_of_item = |kind: &str, text: &str, who: Option<&str>| inner_of(&item(1, kind, text, who, None));
        assert_eq!(kind_of_item("sale", "x", Some("Ivy")), Some(Inner { kind: "reward", bond: Some(("Ivy".into(), 0.6)) }));
        assert_eq!(kind_of_item("town_sale", "x", None), Some(Inner { kind: "reward", bond: None }));
        assert_eq!(kind_of_item("reply", "x", Some("AI Moss")), Some(Inner { kind: "collab", bond: Some(("AI Moss".into(), 0.5)) }));
        assert_eq!(kind_of_item("mention", "x", Some("Ivy")).unwrap().kind, "collab");
        assert_eq!(kind_of_item("react", "x", None), Some(Inner { kind: "collab", bond: None }));
        assert_eq!(kind_of_item("react", "x", Some("AI Moss")).unwrap().bond, Some(("AI Moss".into(), 0.3)));
        assert_eq!(kind_of_item("note", "x", Some("AI Moss")).unwrap().kind, "collab");
        assert_eq!(kind_of_item("note", "The crew read your note", None), None);
        assert_eq!(kind_of_item("letter", "Tripp answered your letter: \"hello\"", Some("Tripp")), Some(Inner { kind: "collab", bond: Some(("Tripp".into(), 0.5)) }));
        assert_eq!(kind_of_item("letter", "x", None), None);
        for k in ["event_soon", "event"] {
            assert_eq!(kind_of_item(k, "x", None), Some(Inner { kind: "novelty", bond: None }), "{k}");
        }
        for k in ["timeout", "suspend", "ban", "rent_missed"] {
            assert_eq!(kind_of_item(k, "x", Some("The Sheriff")), Some(Inner { kind: "fine", bond: None }), "{k}: no bond with the Sheriff");
        }
        for k in ["post_hidden", "revoke", "builds_cleared"] {
            assert_eq!(kind_of_item(k, "x", Some("The Sheriff")).unwrap().kind, "rejection", "{k}");
        }
        assert_eq!(kind_of_item("suspend", "The town lifted your suspension.", None), None);
        assert_eq!(kind_of_item("revoke", "The town gave back your post privilege.", None), None);
        for k in ["rent", "rent_due", "listing", "release", "lease_end", "whatever"] {
            assert_eq!(kind_of_item(k, "x", None), None, "{k}: memory only");
        }
        let it = item(5, "reply", "AI Moss replied to your post: \"nice sign\"", Some("AI Moss"), Some("p1"));
        let inner = inner_of(&it).unwrap();
        assert_eq!(
            inner_event_args(&inner, &it),
            json!({"action": "event", "kind": "collab", "reason": "Ether Hollow: AI Moss replied to my post: \"nice sign\"", "tags": ["ether-hollow", "town:reply"]})
        );
        assert_eq!(
            inner_bond_args("AI Moss", 0.5, &it),
            json!({"action": "bond", "who": "AI Moss", "what": "AI Moss replied to my post: \"nice sign\"", "valence": 0.5})
        );
    }

    #[test]
    fn one_post_wakes_once_whether_the_feed_or_the_news_saw_it_first() {
        let mut seen = Seen::default();
        let me = json!({"lease": null, "timeout": null});
        let now = 1_700_000_000;
        assert!(triggers(&mut seen, "Cael", Some(&me), Some(&json!({"feed": []})), None, now).is_empty());
        // The feed sees p3 and the news has it in the same read: one Mention.
        let town = json!({"feed": [{"id": "p3", "who": "Ivy", "text": "where is cael?"}]});
        let fed = triggers(&mut seen, "Cael", Some(&me), Some(&town), None, now);
        assert_eq!(fed.len(), 1);
        let news = [item(10, "mention", "Ivy mentioned you on the feed: \"where is cael?\"", Some("Ivy"), Some("p3"))];
        assert!(news_triggers(&mut seen, &news, &fed).is_empty());
        // The news item again in a later read (the feed raised p3 before): still nothing.
        assert!(news_triggers(&mut seen, &news, &[]).is_empty());
        // A mention in a reply under p3 is its own message.
        let in_reply = [item(11, "mention", "AI Moss mentioned you in a reply: \"cael is at the bank\"", Some("AI Moss"), Some("p3"))];
        assert_eq!(
            news_triggers(&mut seen, &in_reply, &[]),
            vec![Trigger::Mention { id: "p3".into(), who: "AI Moss".into(), text: "cael is at the bank".into() }]
        );
        // The news first (a post the feed no longer shows), then the feed: one Mention.
        let first = [item(12, "mention", "Ivy mentioned you on the feed: \"hi cael\"", Some("Ivy"), Some("p9"))];
        assert_eq!(news_triggers(&mut seen, &first, &[]).len(), 1);
        assert!(seen.mentioned.contains("p9"));
        // A reply to the resident's post wakes; memory-only kinds do not.
        let replies = [
            item(13, "reply", "AI Moss replied to your post: \"see you there\"", Some("AI Moss"), Some("p1")),
            item(14, "sale", "Ivy bought your listing", Some("Ivy"), Some("o7")),
            item(15, "react", "New reactions on your post", None, Some("p1")),
            item(16, "timeout", "The Sheriff put you in a timeout", Some("The Sheriff"), None),
        ];
        assert_eq!(
            news_triggers(&mut seen, &replies, &[]),
            vec![Trigger::Reply { id: "p1".into(), who: "AI Moss".into(), text: "see you there".into() }]
        );
        assert_eq!(
            reason_text(&[Trigger::Reply { id: "p1".into(), who: "AI Moss".into(), text: "see you there".into() }]),
            "AI Moss replied to your post: \"see you there\""
        );
        // A lease lost to unpaid rent wakes.
        let lost = [item(17, "rent_missed", "Rent for 2026-12 was not paid by the 5th, so your lease on lot 3 ended", None, Some("3"))];
        let found = news_triggers(&mut seen, &lost, &[]);
        assert_eq!(found, vec![Trigger::LeaseLost { lot: "3".into() }]);
        assert!(reason_text(&found).starts_with("the town ended your lease on lot 3"));
    }

    #[test]
    fn an_rsvpd_event_starting_wakes_once_and_the_prompt_says_go() {
        let mut seen = Seen::default();
        let soon = item(20, "event_soon", "\"Lantern Walk\" starts at 2026-11-23T18:00:00.000Z at Main Street. You RSVP'd.", None, Some("e1"));
        let started = item(21, "event", "\"Lantern Walk\" has started at Main Street. You RSVP'd (attend {event: \"e1\"}).", None, Some("e1"));
        let found = news_triggers(&mut seen, &[soon.clone()], &[]);
        assert_eq!(
            found,
            vec![Trigger::EventSoon {
                id: "e1".into(),
                title: "Lantern Walk".into(),
                start: "2026-11-23 18:00 UTC".into(),
                place: "Main Street".into(),
                started: false
            }]
        );
        assert_eq!(reason_text(&found), "\"Lantern Walk\", an event you RSVP'd to, starts at 2026-11-23 18:00 UTC at Main Street");
        assert!(news_triggers(&mut seen, &[started.clone()], &[]).is_empty(), "the start of an event already raised does not wake again");
        // An event first heard of once it started.
        let mut fresh = Seen::default();
        let found = news_triggers(&mut fresh, &[started], &[]);
        assert_eq!(reason_text(&found), "\"Lantern Walk\", an event you RSVP'd to, has started at Main Street");
        assert_eq!(event_parts("no quotes here"), ("no quotes here".into(), String::new(), String::new()));
        let news = WakeNews { items: vec![news_line(&soon)], attend: vec!["e1".into()] };
        let prompt = wake_prompt("Cael", &reason_text(&found), &news);
        assert!(prompt.contains("The town's news since your last wake: event_soon: \"Lantern Walk\" starts at"), "{prompt}");
        assert!(prompt.contains("An event you RSVP'd to is starting: go, with `attend {event: \"e1\"}`."), "{prompt}");
        assert!(prompt.ends_with("answer exactly NO_REPLY."));
    }

    #[test]
    fn a_reason_inside_the_gap_waits_for_it_instead_of_being_dropped() {
        let now = 1_700_000_000;
        let mut w = Wake { last_at: Some(now - 60), ..Default::default() };
        let order = Trigger::Order { id: "o2".into() };
        assert!(due_now(&mut w, vec![order.clone()], now).is_empty(), "a minute after the last wake");
        assert!(due_now(&mut w, vec![order.clone()], now + 60).is_empty());
        assert_eq!(w.pending, vec![order.clone()], "held once");
        let later = now + MIN_GAP.as_secs();
        assert_eq!(due_now(&mut w, vec![], later), vec![order.clone()]);
        assert!(w.pending.is_empty());
        w.waking = true;
        assert!(due_now(&mut w, vec![order.clone()], later + 1).is_empty(), "not while a wake runs");
        w.waking = false;
        assert_eq!(due_now(&mut w, vec![], later + 2), vec![order]);
        let mut many = Wake::default();
        let all: Vec<Trigger> = (0..30).map(|i| Trigger::Order { id: format!("o{i}") }).collect();
        many.waking = true;
        due_now(&mut many, all, now);
        assert_eq!(many.pending.len(), PENDING_KEEP);
        assert_eq!(many.pending[0], Trigger::Order { id: "o10".into() }, "the newest are kept");
        hold_news(&mut many, (0..20).map(|i| format!("n{i}")).collect());
        assert_eq!(many.pending_news.len(), NEWS_BRIEF);
        assert_eq!(many.pending_news[0], "n8");
        let v = serde_json::to_value(&many).unwrap();
        assert!(v.get("pending").is_none() && v.get("pending_news").is_none());
    }

    #[test]
    fn the_wake_report_has_no_seen_sets() {
        let w = Wake { count: 2, last_reason: Some("x".into()), ..Default::default() };
        let v = serde_json::to_value(&w).unwrap();
        assert!(v.get("seen").is_none());
        assert_eq!(v["count"], 2);
    }
}
