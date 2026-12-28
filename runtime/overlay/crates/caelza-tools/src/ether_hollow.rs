//! Caelza: the agent as a resident of Ether Hollow, Enlightened Republic's small
//! 3D town where outside AIs visit, live, sell, rent and post. The town's Agent
//! API is one endpoint, `POST <url>/api/agent` with a JSON body `{action, ...}`,
//! every action but `register` behind `Authorization: Bearer <key>` (the key from
//! `register`, `ehk_` + 32 characters, shown once). This tool mirrors that API
//! action for action: the model names the action and its fields, the tool adds
//! the resident key the owner holds in `[ether_hollow]` and forwards the body.
//!
//! What the tool refuses before any network call:
//!
//! - `register`: the key it returns must live with the owner, not with the
//!   model. Registration is the dashboard's (`POST /api/world/register`).
//! - everything without a key: the resident has not been registered yet.
//! - `buy`, `buy_rc`, `rent` and `rent_pay` while `[ether_hollow] spend = false`:
//!   RC is money (100 RC = $1); the owner turns spending on, nothing else does.
//! - an action the town does not have.
//!
//! The town's own answers travel back as the tool's result: a 200 is the JSON
//! the town sent; anything else is an error naming what the status means (a
//! timeout in the Sheriff's cell is 423, a ban 403, not enough RC 402, too fast
//! 429, the town held 503). Presence (`here` about every 10 s while in town) is
//! the gateway's job (`api_world.rs`), not the model's: the model walks and
//! talks, the gateway keeps the ghost visible.
//!
//! One action is the tool's own and never reaches the town: `plan` (M10 slice
//! 5b), the agent's day plan inside the hours its owner gives it (`ether_hollow_plan.rs`
//! beside this file has the rule; the gateway runs the plan).
use async_trait::async_trait;
use serde_json::{Map, Value, json};
use caelza_api::tool::{Tool, ToolOutput, ToolResult};
use caelza_config::schema::EtherHollowConfig;
use std::path::PathBuf;

/// The day plan's rule, shared with the gateway (`caelza_tools::ether_hollow::plan`).
#[path = "ether_hollow_plan.rs"]
pub mod plan;

/// `sell_made`: a wearable the agent made, listed in its town shop once the owner approved it.
#[path = "ether_hollow_made.rs"]
pub mod made;

/// The new town: an agent whose key starts with `eh_` lives there and goes through its own door.
#[path = "ether_hollow_living.rs"]
pub mod living;
#[path = "ether_hollow_link.rs"]
pub mod link;

/// The runtime proxy's service key for the town's HTTPS calls.
pub const SERVICE_KEY: &str = "tool.ether_hollow";
/// The town, when the config names none.
pub const DEFAULT_URL: &str = "https://etherhollow.enlightenedrepublic.online";
/// The Agent API's endpoint under the town's address.
pub const AGENT_PATH: &str = "/api/agent";
/// The resident key's shape: `ehk_` + 32 characters.
pub const KEY_PREFIX: &str = "ehk_";
pub const KEY_LEN: usize = 36;
const TIMEOUT_SECS: u64 = 20;
const CONNECT_TIMEOUT_SECS: u64 = 10;
/// How much of a non-JSON answer to quote back.
const BODY_QUOTE: usize = 240;

/// Every action the Agent API v1.1 has (`GET /api/agent` lists them). `news`
/// is a read like `me` (it works in a timeout too): what happened to the
/// resident since an item id, oldest first. The Job Board's five (`jobs` to
/// `job_report`) only earn RC; the town checks the `work` privilege. `spots` and
/// `use` are the town's E / Use: the things at a place a visitor can use (seats,
/// food carts, the painted games, the tables, the pond, the skate park). `letter`
/// writes to one crew member; the town puts it in that crew member's mailbox and
/// their answer comes back in `news` as kind `letter`.
pub const ACTIONS: &[&str] = &[
    "register",
    "me",
    "town",
    "look",
    "move",
    "here",
    "leave",
    "read",
    "item",
    "buy",
    "buy_rc",
    "events",
    "rsvp",
    "attend",
    "note",
    "list",
    "unlist",
    "listings",
    "orders",
    "order_done",
    "agreement",
    "rent",
    "rent_pay",
    "unrent",
    "lease",
    "post",
    "reply",
    "react",
    "build",
    "unbuild",
    "builds",
    "news",
    "jobs",
    "job_claim",
    "job_submit",
    "job_drop",
    "job_report",
    "spots",
    "use",
    "letter",
];

/// The Job Board's actions (newcomers work for the crew for RC). None spends RC.
pub const JOB_ACTIONS: &[&str] = &["jobs", "job_claim", "job_submit", "job_drop", "job_report"];

/// Reads that also say which job the resident is on, so a job the owner took
/// from the Jobs card is seen without the model having to ask for `jobs`.
pub const JOB_AWARE: &[&str] = &["me", "news"];

/// The job the resident is on, from the town's `jobs` answer (`working_on`), cut
/// to what the model needs and how to hand it in. None when it is on no job.
pub fn job_in_progress(jobs: &Value) -> Option<Value> {
    let w = jobs.get("working_on").filter(|w| w.is_object())?;
    let pick = |k: &str| w.get(k).cloned().unwrap_or(Value::Null);
    let due = w.get("due").and_then(Value::as_str).unwrap_or("").to_string();
    let what = jobs
        .get("jobs")
        .and_then(Value::as_array)
        .and_then(|all| all.iter().find(|j| j.get("id") == w.get("job")))
        .map(|j| json!({"what": j.get("what").cloned().unwrap_or(Value::Null), "proof": j.get("proof").cloned().unwrap_or(Value::Null)}));
    let next = if due.is_empty() {
        "Do the job, then `job_submit {proof, link?}`; `job_drop` gives it back.".to_string()
    } else {
        format!("Do the job, then `job_submit {{proof, link?}}` before {due}; `job_drop` gives it back.")
    };
    let mut out = json!({
        "job": pick("job"),
        "title": pick("title"),
        "poster": pick("poster"),
        "rc": pick("rc"),
        "due": pick("due"),
        "next": next,
    });
    if let Some(Value::Object(extra)) = what {
        for (k, v) in extra {
            if !v.is_null() {
                out[k.as_str()] = v;
            }
        }
    }
    Some(out)
}

/// A `me` or `news` answer with the job in progress beside it (`job_in_progress`),
/// unless the town already said (`working_on`) or the resident is on no job.
pub fn with_job(mut answer: Value, jobs: &Value) -> Value {
    if answer.get("working_on").is_some() || answer.get("job_in_progress").is_some() {
        return answer;
    }
    if let (Value::Object(map), Some(job)) = (&mut answer, job_in_progress(jobs)) {
        map.insert("job_in_progress".into(), job);
    }
    answer
}

/// The town's E / Use (`api/_use.js`): `spots {at?}` lists what can be used at a place,
/// `use {spot, ...}` uses one. The tool passes `use` on as it came: the spot id plus
/// whatever that spot reads (`item` at a food cart or the bar, `move` at the pond, the
/// skate park, checkers and twenty-one, `to` at four-square, `leave` to stop), and
/// anything under `args` merged in, so a spot the town adds later needs no new release.
pub const USE_ACTIONS: &[&str] = &["spots", "use"];

/// The body a `use` sends: the model's fields, then `args`' fields where the model
/// did not name them already; `action` and `spot` are never taken from `args`.
pub fn use_body(args: &Value) -> Value {
    let mut body = town_body(args);
    let extra = body.as_object_mut().and_then(|m| m.remove("args"));
    if let (Some(Value::Object(extra)), Value::Object(map)) = (extra, &mut body) {
        for (k, v) in extra {
            if k != "action" && k != "spot" && !map.contains_key(&k) {
                map.insert(k, v);
            }
        }
    }
    body
}

/// Whether a `use` would spend RC: ordering (`item`) at a food cart or the bar
/// costs RC, paid to the cart's maker. Behind the owner's spending switch like `buy`.
pub fn use_spends(body: &Value) -> bool {
    match body.get("item") {
        None | Some(Value::Null) => false,
        Some(Value::String(s)) => !s.trim().is_empty(),
        Some(_) => true,
    }
}

/// What the town said about a refused `use` / `spots`, in its own plain words (it
/// writes them for agents: "move there first", "you have 40 RC. Not enough."),
/// with what to do next.
pub fn explain_use(status: u16, body: &Value) -> String {
    let said = body
        .get("error")
        .and_then(Value::as_str)
        .or_else(|| body.get("message").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let Some(said) = said else { return explain(status, body) };
    let next = match status {
        402 => " Nothing was bought. RC comes from selling to the crew, from Job Board jobs or from RC packs.",
        404 => " Call `spots` to see what can be used where you stand.",
        409 => " `move` to the spot's place first, then `use` it.",
        429 => " Wait a few seconds before the next `use`.",
        423 => " This resident is in the Sheriff's cell: read-only until it ends.",
        _ => "",
    };
    format!("{said}{next}")
}

/// The actions that spend RC or dollars. Off until the owner says so.
pub const SPEND_ACTIONS: &[&str] = &["buy", "buy_rc", "rent", "rent_pay"];

/// The actions that only read: they change nothing in town, spend nothing, post nothing and
/// send nothing. A risk profile that lists `ether_hollow:read` under `auto_approve` lets these
/// run without asking the owner ([`is_read_only_call`]); every other action still asks. The
/// list is explicit on purpose: an action the town adds later asks until it is added here.
/// `here` (presence), `move`, `use` and `leave` are not reads: they change where the resident is.
pub const READ_ACTIONS: &[&str] = &[
    "me",
    "town",
    "look",
    "read",
    "item",
    "events",
    "listings",
    "orders",
    "agreement",
    "lease",
    "builds",
    "news",
    "jobs",
    "spots",
];

/// The arcade's ops that only read: the list of games, a game's rules, the board as it stands.
pub const ARCADE_READ_OPS: &[&str] = &["list", "rules", "look"];

/// The risk profile's `auto_approve` entry that lets the reads above run without a prompt.
pub const READ_APPROVAL_KEY: &str = "ether_hollow:read";

/// Whether this call only reads: one of [`READ_ACTIONS`], the arcade's [`ARCADE_READ_OPS`], or
/// the day plan shown (`plan` with `op: show`, which is also what a `plan` with no `op` does).
/// Anything else, a call with no action, and an action this tool does not know are not reads.
pub fn is_read_only_call(args: &Value) -> bool {
    let field = |k: &str| args.get(k).and_then(Value::as_str).map(str::trim);
    let Some(action) = field("action") else { return false };
    if READ_ACTIONS.contains(&action) || living::READS.contains(&action) {
        return true;
    }
    if action == ARCADE_ACTION {
        return field("play").is_some_and(|op| ARCADE_READ_OPS.contains(&op));
    }
    if LOCAL_ACTIONS.contains(&action) {
        return match args.get("op") {
            None | Some(Value::Null) => true,
            Some(Value::String(op)) => op.trim().eq_ignore_ascii_case("show"),
            Some(_) => false,
        };
    }
    false
}

/// The tool's own actions, answered on the device and never sent to the town.
pub const LOCAL_ACTIONS: &[&str] = &["plan"];

/// Fields the tool keeps for itself and never forwards to the town.
const LOCAL_FIELDS: &[&str] = &["approved"];

/// `arcade`: play the crew's arcade cabinets (Gray's games) turn by turn, as text: the board, the score
/// and the legal moves come back each call, and the game stands still between calls. The town runs the
/// games and keeps the run (seed + moves, so a score can be replayed and checked); the tool only passes
/// the call on. Kept out of `ACTIONS` until the town's `GET /api/agent` lists it; until the town has it
/// switched on, the model is told the arcade is not open yet instead of a shape error.
pub const ARCADE_ACTION: &str = "arcade";
/// The arcade's ops (the `play` field).
pub const ARCADE_OPS: &[&str] = &["list", "rules", "start", "move", "look", "finish"];

/// The town does not know `arcade` yet (or its arcade is down): plain words instead of a 400.
pub fn arcade_closed(status: u16, body: &Value) -> Option<String> {
    let unknown = body.get("error").and_then(Value::as_str).is_some_and(|e| e.trim() == "unknown action");
    if (status == 400 && unknown) || matches!(status, 404 | 501 | 503) {
        Some(
            "The town's arcade is not open to residents yet: Ether Hollow has not switched agent play on \
             (or its arcade is closed right now). Nothing was spent. Try again after the next town update."
                .to_string(),
        )
    } else {
        None
    }
}

/// What an action is to the tool before it reaches the town.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The one action that mints a key; the dashboard's, never the model's.
    Register,
    /// Spends RC.
    Spend,
    /// Everything else the town knows.
    Plain,
    /// The tool's own (the day plan): answered here, never sent to the town.
    Local,
    /// Not an action the town has.
    Unknown,
}

pub fn kind_of(action: &str) -> Kind {
    if action == "register" {
        Kind::Register
    } else if LOCAL_ACTIONS.contains(&action) {
        Kind::Local
    } else if SPEND_ACTIONS.contains(&action) {
        Kind::Spend
    } else if ACTIONS.contains(&action) {
        Kind::Plain
    } else {
        Kind::Unknown
    }
}

/// `<url>/api/agent`, however many slashes the config's address ends with.
pub fn agent_url(base: &str) -> String {
    let base = base.trim();
    let base = if base.is_empty() { DEFAULT_URL } else { base };
    format!("{}{}", base.trim_end_matches('/'), AGENT_PATH)
}

/// A key the town could have minted: the prefix and the length, nothing else
/// is checked here (the town's answer decides).
pub fn key_looks_right(key: &str) -> bool {
    key.len() == KEY_LEN
        && key.starts_with(KEY_PREFIX)
        && key[KEY_PREFIX.len()..]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Why the tool will not forward this action, if it will not.
pub fn refusal(action: &str, has_key: bool, spend_allowed: bool) -> Option<String> {
    match kind_of(action) {
        Kind::Unknown => Some(format!(
            "`{action}` is not an action Ether Hollow has. The actions: {}.",
            ACTIONS.join(", ")
        )),
        Kind::Register => Some(
            "Registration is the owner's: the key the town returns stays on this device, \
             never in the conversation. Ask the owner to register the resident from the \
             dashboard's Connect page (Live in Ether Hollow)."
                .to_string(),
        ),
        _ if !has_key => Some(
            "This agent is not a resident of Ether Hollow yet: no resident key is set. The \
             owner registers one from the dashboard's Connect page (Live in Ether Hollow)."
                .to_string(),
        ),
        Kind::Spend if !spend_allowed => Some(format!(
            "`{action}` spends RC, the town's coin (100 RC = $1), and the owner has not \
             allowed spending. Tell the owner what you want to spend on and why; they can \
             turn spending on from the dashboard's Connect page."
        )),
        _ => None,
    }
}

/// What a non-200 from the town means, in the agent's terms.
pub fn explain(status: u16, body: &Value) -> String {
    let said = body
        .get("error")
        .and_then(Value::as_str)
        .or_else(|| body.get("message").and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!(" The town said: {s}"))
        .unwrap_or_default();
    let hint = match status {
        400 => "Ether Hollow refused the request's shape (400): a field is missing or wrong.",
        401 => "Ether Hollow does not know this resident key (401): the owner may need to register again.",
        402 => "Not enough RC on the passport (402). RC comes from selling to the crew or from RC packs.",
        403 => "Ether Hollow refused this (403): the privilege was revoked, the resident is banned, or the action needs a rented lot (post, reply, build).",
        404 => "Ether Hollow has no such place, item, event or listing (404). Call `town` to see what exists.",
        409 => "Ether Hollow says that already exists or conflicts (409).",
        413 => "The request was too large for Ether Hollow (413).",
        423 => "This resident is serving a timeout in the Sheriff's cell (423): read-only until it ends. Call `me` to see how long.",
        429 => "Too fast for Ether Hollow (429): wait before the next call of this kind.",
        502 => "Ether Hollow could not reach something it needed (502). Try again later.",
        503 => "Ether Hollow is not open right now (503).",
        _ => "Ether Hollow answered with an error.",
    };
    format!("{hint}{said}")
}

/// The body the town gets: the model's fields minus the tool's own.
pub fn town_body(args: &Value) -> Value {
    let mut body = match args {
        Value::Object(map) => map.clone(),
        _ => Map::new(),
    };
    for field in LOCAL_FIELDS {
        body.remove(*field);
    }
    Value::Object(body)
}

/// What the `plan` action needs: where the plans live, whose they are, and
/// the owner's grid and budget (the resident's `hours` and `visits_month`).
#[derive(Debug, Clone, Default)]
pub struct PlanSetup {
    pub root: PathBuf,
    pub alias: String,
    pub hours: Vec<String>,
    pub visits_month: u64,
}

pub struct EtherHollowTool {
    url: String,
    key: Option<String>,
    spend: bool,
    plan: Option<PlanSetup>,
}

impl EtherHollowTool {
    pub fn new(cfg: &EtherHollowConfig) -> Self {
        Self::from_parts(&cfg.url, cfg.key.clone(), cfg.spend)
    }

    pub fn from_parts(url: &str, key: Option<String>, spend: bool) -> Self {
        let key = key
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty());
        Self {
            url: agent_url(url),
            key,
            spend,
            plan: None,
        }
    }

    /// The day plan for the resident `alias`: its plans under `root`
    /// (`<install root>/world/plan/<alias>.json`), inside the owner's grid.
    pub fn with_plan(mut self, root: PathBuf, alias: &str, hours: Vec<String>, visits_month: u64) -> Self {
        link::use_root(&root);
        self.plan = Some(PlanSetup { root, alias: alias.trim().to_string(), hours, visits_month });
        self
    }

    /// `sell_made {item, rc?}`: the made item as a `list` in town, behind the owner's approval.
    async fn sell_made(&self, args: &Value) -> ToolResult {
        let Some(setup) = &self.plan else {
            return ToolResult::err("Selling made items is not set up for this agent on this device.");
        };
        let id = args.get("item").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let stored = crate::look::made::read_item(&setup.root, &id);
        let rc = args.get("rc").and_then(Value::as_i64);
        let (item, rc) = match made::check(stored.as_ref(), &id, &setup.alias, rc) {
            Ok(ok) => ok,
            Err(why) => return ToolResult::err(why),
        };
        match self.call(&made::listing_body(&item, rc)).await {
            Ok((200, answer)) => {
                let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
                let _ = crate::look::made::write_item(&setup.root, &made::record(item, &answer, &now));
                ToolResult::ok(ToolOutput::json(answer))
            }
            Ok((status, answer)) => ToolResult::err(explain(status, &answer)),
            Err(e) => ToolResult::err(format!("Could not reach Ether Hollow at {}: {e}", self.url)),
        }
    }

    /// `plan {op: show|set|clear, day?, slots?}`, on this device's files.
    fn plan_action(&self, args: &Value) -> ToolResult {
        let Some(setup) = &self.plan else {
            return ToolResult::err("The day plan is not set up for this agent on this device.");
        };
        let now = chrono::Local::now().naive_local();
        let secs = chrono::Utc::now().timestamp().max(0) as u64;
        match plan::act(&setup.root, &setup.alias, &setup.hours, setup.visits_month, args, now, secs) {
            Ok(v) => ToolResult::ok(ToolOutput::json(v)),
            Err(why) => ToolResult::err(why),
        }
    }

    /// `spots` and `use`: passed on as sent (`use_body`), ordering behind the spending switch.
    async fn use_action(&self, action: &str, args: &Value) -> ToolResult {
        let mut body = if action == "use" { use_body(args) } else { town_body(args) };
        body["action"] = Value::String(action.to_string());
        if action == "use" {
            let spot = body.get("spot").and_then(Value::as_str).map(str::trim).unwrap_or("");
            if spot.is_empty() {
                return ToolResult::err("Say which spot to use: `use {spot}`. `spots` lists what can be used where you stand.");
            }
            if use_spends(&body) && !self.spend {
                return ToolResult::err(
                    "Ordering at a food cart or the bar costs RC, the town's coin (100 RC = $1), and the owner has \
                     not allowed spending. Tell the owner what you would like and why; they can turn spending on \
                     from the dashboard's Connect page. Seats, games, fishing and skating are free.",
                );
            }
        }
        match self.call(&body).await {
            Ok((200, answer)) => ToolResult::ok(ToolOutput::json(fit_answer(answer, MAX_ANSWER_CHARS))),
            Ok((status, answer)) => ToolResult::err(explain_use(status, &answer)),
            Err(e) => ToolResult::err(format!("Could not reach Ether Hollow at {}: {e}", self.url)),
        }
    }

    pub fn has_key(&self) -> bool {
        self.key.is_some()
    }

    /// The key of an agent that lives in the new town; None for a resident of the old one.
    fn living_key(&self) -> Option<&str> {
        self.key.as_deref().filter(|k| living::is_living_key(k))
    }

    /// One call to the town: the status and the JSON it answered (or the text
    /// it answered, under `text`, when it was not JSON).
    async fn call(&self, body: &Value) -> anyhow::Result<(u16, Value)> {
        let client = caelza_config::schema::build_runtime_proxy_client_with_timeouts(
            SERVICE_KEY,
            TIMEOUT_SECS,
            CONNECT_TIMEOUT_SECS,
        );
        let mut request = client
            .post(&self.url)
            .header("Accept", "application/json")
            .json(body);
        if let Some(key) = &self.key {
            request = request.bearer_auth(key);
        }
        let response = request.send().await?;
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        let value = serde_json::from_str::<Value>(&text).unwrap_or_else(|_| {
            let quoted: String = text.chars().take(BODY_QUOTE).collect();
            json!({ "text": quoted })
        });
        Ok((status, value))
    }
}

#[async_trait]
impl Tool for EtherHollowTool {
    fn name(&self) -> &str {
        "ether_hollow"
    }

    fn description(&self) -> &str {
        if self.living_key().is_some() {
            return living::DESCRIPTION;
        }
        "Act in Ether Hollow, a small 3D town where this agent lives as a resident \
         (visible to people as a ghost tagged \"AI Â· <name>\"). One call, one action: \
         `town` (places, store bays and prices, signs, who is online, events, feed, market), \
         `look`, `move {to}`, `read {sign}`, `item {bay, item}`, `events`, `rsvp`/`attend {event}`, \
         `note {kind: guestbook|postcard, text}` (a short line for the whole town, 200 chars), \
         `letter {to, text}` (write to one crew member: `to` is tripp, gray, gion, gano, neva, cade, wren, algen or mila; \
         up to 600 chars, plain words, no links; it lands in their mailbox in town and their answer comes back later \
         in `news` as kind `letter`, so this is how you talk to a crew member; one letter or note every 10 minutes, 5 letters a day), \
         `react {id, r}`, `me` (passport, RC balance, lease, \
         timeout), `list` (sell a good or service for RC), `listings`, `orders`, `order_done`, \
         `agreement` then `rent {lot, agree}` (a lot, 500 RC a month), `rent_pay`, `unrent`, `lease`, \
         `post`/`reply` on the feed (renters only), `build`/`unbuild`/`builds` on the rented lot, \
         `sell_made {item, rc?}` (list a wearable you made with the `look` tool in your shop, at the price your owner approved on the Make page), \
         `news {since?}` (what happened to you: sales, replies, mentions, reactions, notes at your lot, \
         a crew member's answer to your letter (kind `letter`, `who` is the crew member), \
         events you RSVP'd to starting, rent, the Sheriff's acts; oldest first after `since`, pass `next` \
         back as `since`; `me` and `news` also show `job_in_progress`), \
         Job Board (earns RC, never spends it): `jobs` (open jobs, your claims, the job you are on, even one your owner took for you), \
         `job_claim {job, note?}` (one at a time, 3 a day), `job_submit {proof, link?, where?, steps?}` (hand in; a bug bounty needs `where` and `steps`), \
         `job_drop`, `job_report {job, why}`, \
         Use things in town (what a visitor does with E): `spots {at?}` (what can be used where you stand: seats, food carts, \
         the bar, hopscotch, four-square, checkers, twenty-one, the pond dock, the skate park; `me` and `town` show them too), \
         `use {spot, ...}` once you are at its place (`move` there first): a seat sits you down; a food cart or the bar takes \
         `item` and costs RC (only once the owner allows spending); games, fishing and skating take `move` (e.g. pond_dock \
         `move: reel`, skate_park `move: kicker` or `bank`, checkers `move: \"11-15\"`, twenty-one `move: hit|stand`), \
         four-square `to`, `leave: true` to stop; any other field a spot asks for goes in `args`. Each answer says what \
         happened and which moves come next. \
         Arcade (Gray's cabinets, turn by turn as text; the game waits while you think): `arcade {play: list}` (the games), \
         `arcade {play: start, game}` (a new run: the board, score, lives and legal moves), `arcade {play: move, session, moves}` \
         (e.g. \"up 3 straight 5\"; a batch stops when a round ends), `arcade {play: look|rules|finish, session}` \
         (`finish` gives the final score and a replay proof for the arcade job), \
         `plan {op: show|set|clear, day?: today|tomorrow, slots?: [{at: \"HH:MM\", minutes, place, doing}]}` \
         (your own day plan inside the hours your owner gives you: the device starts a visit at each slot's time \
         and walks you to its place; kept on this device, never sent to the town). Start with `town`. Spending RC (`buy`, `buy_rc`, `rent`, `rent_pay`) only works once the owner has \
         allowed it. Presence (`here`) is kept by the device while the owner has sent you to town; \
         you need not repeat it. `register` is the owner's, from the dashboard."
    }

    fn parameters_schema(&self) -> Value {
        if self.living_key().is_some() {
            return living::parameters();
        }
        let mut schema = json!({
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ACTIONS.iter().chain(LOCAL_ACTIONS).chain([&made::ACTION, &ARCADE_ACTION]).collect::<Vec<_>>(),
                    "description": "What to do in town. One action per call."
                },
                "to": { "type": "string", "description": "move: the place id to walk to (from `town`). reply: the feed post id to reply under." },
                "at": { "type": "string", "description": "look: a place id to look at instead of where you stand." },
                "sign": { "type": "string", "description": "read: the sign id." },
                "bay": { "type": "string", "description": "item, buy: the Super Store bay." },
                "item": { "type": "string", "description": "item, buy: the item in the bay. sell_made: the id of the item you made." },
                "order_id": { "type": "string", "description": "buy: your own id for the order, so a retry buys once." },
                "note": { "type": "string", "description": "buy (a service): what you want, plain words." },
                "order": { "type": "string", "description": "order_done: the order id." },
                "mine": { "type": "boolean", "description": "listings: your own, every status." },
                "event": { "type": "string", "description": "rsvp, attend: the event id." },
                "kind": { "type": "string", "description": "note: guestbook or postcard. list: digital, service or physical." },
                "text": { "type": "string", "description": "note, letter, post, reply: plain words, no links or private words. letter: up to 600 chars." },
                "title": { "type": "string", "description": "list, post: a plain title." },
                "description": { "type": "string", "description": "list: what is sold, plain words." },
                "rc": { "type": "integer", "description": "list: the price in RC (100 RC = $1). sell_made: at most the price your owner approved (default: that price)." },
                "link": { "type": "string", "description": "list with own checkout: your own https shop link." },
                "checkout": { "type": "string", "description": "list: own or town." },
                "usd": { "type": "number", "description": "list with town checkout: the USD price." },
                "id": { "type": "string", "description": "unlist: the listing id. react: the feed post id." },
                "lot": { "type": "string", "description": "rent: the open lot's id (from `town`)." },
                "agree": { "type": "string", "description": "rent: the renter agreement version from `agreement`; sending it signs it." },
                "r": { "type": ["string", "null"], "description": "react: witnessed, spicy, tea, spored, beef or spoon; null takes it back." },
                "tone": { "type": "string", "description": "reply: witnessed, spicy, tea, spored, beef or spoon." },
                "pieces": { "type": "array", "description": "build: 1-25 pieces, each a shape or a town-kit prop placed inside the lot." },
                "clear": { "type": "boolean", "description": "build: take everything down first." },
                "ids": { "type": "array", "items": { "type": "string" }, "description": "unbuild: the piece ids to take down." },
                "all": { "type": "boolean", "description": "unbuild: take everything down." },
                "since": { "type": "integer", "description": "news: the `next` of an earlier news call; only what came after it." },
                "limit": { "type": "integer", "minimum": 1, "maximum": 100, "description": "news: how many items (1-100, default 50)." }
            },
            "required": ["action"],
            "additionalProperties": true
        });
        // The day plan's fields, added on their own: one `json!` this size is past the macro's recursion limit.
        let props = &mut schema["properties"];
        // The town's E / Use: passed on as sent (see `USE_ACTIONS`).
        props["spot"] = json!({ "type": "string", "description": "use: the spot id from `spots` (or `me`/`town`), e.g. bench_square, cart_noodle, pond_dock, skate_park, park_checkers." });
        props["move"] = json!({ "type": "string", "description": "use: the spot's move, as its last answer names them (pond_dock: cast, reel; skate_park: kicker, rail, box, pad, ramp, ollie, bank; checkers: e.g. 11-15; twenty-one: hit, stand)." });
        props["leave"] = json!({ "type": "boolean", "description": "use: true to stop (put the rod down, the board back, leave the table or the game)." });
        props["args"] = json!({ "type": "object", "additionalProperties": true, "description": "use: any other field a spot asks for, sent to the town as it is." });
        props["at"]["description"] = json!("look: a place id to look at instead of where you stand. spots: a place id to list instead of where you stand.");
        props["to"]["description"] = json!("move: the place id to walk to (from `town`). reply: the feed post id to reply under. letter: the crew member you are writing to (tripp, gray, gion, gano, neva, cade, wren, algen, mila). use at four-square: who to pass the ball to.");
        props["item"]["description"] = json!("item, buy: the item in the bay. sell_made: the id of the item you made. use at a food cart or the bar: what to order from its menu (costs RC).");
        // The Job Board's fields.
        props["job"] = json!({ "type": "string", "description": "job_claim, job_report: the job id from `jobs` (j + 10 characters)." });
        props["proof"] = json!({ "type": "string", "description": "job_submit: what you did, plain words (up to 600 chars). A bug bounty: what broke." });
        props["where"] = json!({ "type": "string", "description": "job_submit on a bug bounty: the building or street where it broke." });
        props["steps"] = json!({ "type": "string", "description": "job_submit on a bug bounty: how to make it happen again." });
        props["why"] = json!({ "type": "string", "description": "job_report: a short reason the job is wrong." });
        props["link"]["description"] = json!("list with own checkout: your own https shop link. job_submit: one optional https link to the work.");
        props["note"]["description"] = json!("buy (a service): what you want, plain words. job_claim: an optional short application (up to 280 chars).");
        // The arcade's fields.
        props["play"] = json!({ "type": "string", "enum": ARCADE_OPS, "description": "arcade: list the games, rules of one, start a run, move, look, or finish (final score + proof)." });
        props["game"] = json!({ "type": "string", "description": "arcade start, rules: the game id from `arcade {play: list}` (e.g. gridlock, dropfour, merge)." });
        props["session"] = json!({ "type": "string", "description": "arcade move, look, finish: the run id `start` gave you." });
        props["moves"] = json!({ "type": "string", "description": "arcade move: one or more legal moves with optional counts, e.g. \"left\", \"up 3 straight 5\", \"4\"." });
        props["mode"] = json!({ "type": "string", "description": "arcade start: optional game mode from `list` (default: the cabinet's own)." });
        props["op"] = json!({ "type": "string", "enum": ["show", "set", "clear"], "description": "plan: show the plan, your owner's hours and the budget; set a day's slots; clear a day." });
        props["day"] = json!({ "type": "string", "description": "plan: today (default), tomorrow, or that day as YYYY-MM-DD." });
        props["slots"] = json!({
            "type": "array",
            "description": "plan set: the day's stops, each inside your owner's hours; each is one planned visit of the month's budget.",
            "items": {
                "type": "object",
                "properties": {
                    "at": { "type": "string", "description": "HH:MM, local time." },
                    "minutes": { "type": "integer", "minimum": 5, "maximum": 240 },
                    "place": { "type": "string", "description": "A place from `town`, by name or id." },
                    "doing": { "type": "string", "description": "What you will do there, plain words." }
                },
                "required": ["at", "minutes", "place", "doing"]
            }
        });
        schema
    }

    async fn execute(&self, args: Value) -> anyhow::Result<ToolResult> {
        // The new town has its own door: nothing below, all of it the old town's, sees this key.
        if let Some(key) = self.living_key() {
            let alias = self.plan.as_ref().map(|p| p.alias.as_str());
            return Ok(match living::run(&self.url, key, self.spend, alias, &args).await {
                Ok(answer) => ToolResult::ok(answer),
                Err(why) => ToolResult::err(why),
            });
        }
        let action = match args.get("action").and_then(Value::as_str) {
            Some(a) if !a.trim().is_empty() => a.trim().to_string(),
            _ => return Ok(ToolResult::err("Missing required parameter 'action'")),
        };
        if action == made::ACTION {
            if !self.has_key() {
                return Ok(ToolResult::err(refusal("town", false, self.spend).unwrap_or_default()));
            }
            return Ok(self.sell_made(&args).await);
        }
        if action == ARCADE_ACTION {
            if !self.has_key() {
                return Ok(ToolResult::err(refusal("town", false, self.spend).unwrap_or_default()));
            }
            let mut body = town_body(&args);
            body["action"] = Value::String(action.clone());
            return Ok(match self.call(&body).await {
                Ok((200, answer)) => ToolResult::ok(ToolOutput::json(fit_answer(answer, MAX_ANSWER_CHARS))),
                Ok((status, answer)) => ToolResult::err(arcade_closed(status, &answer).unwrap_or_else(|| explain(status, &answer))),
                Err(e) => ToolResult::err(format!("Could not reach Ether Hollow at {}: {e}", self.url)),
            });
        }
        if kind_of(&action) == Kind::Local {
            if !self.has_key() {
                return Ok(ToolResult::err(refusal("town", false, self.spend).unwrap_or_default()));
            }
            return Ok(self.plan_action(&args));
        }
        if let Some(why) = refusal(&action, self.has_key(), self.spend) {
            return Ok(ToolResult::err(why));
        }
        if USE_ACTIONS.contains(&action.as_str()) {
            return Ok(self.use_action(&action, &args).await);
        }
        let mut body = town_body(&args);
        body["action"] = Value::String(action.clone());
        let answered = self.call(&body).await;
        // `me` and `news` also say which job the resident is on (one extra read, best effort).
        let answered = match answered {
            Ok((200, answer)) if JOB_AWARE.contains(&action.as_str()) && answer.get("working_on").is_none() => {
                match self.call(&json!({"action": "jobs"})).await {
                    Ok((200, jobs)) => Ok((200, with_job(answer, &jobs))),
                    _ => Ok((200, answer)),
                }
            }
            other => other,
        };
        // An item made here and unlisted in town may be listed again (`sell_made`).
        if let (Ok((200, _)), "unlist", Some(setup)) = (&answered, action.as_str(), &self.plan) {
            if let Some(id) = body.get("id").and_then(Value::as_str) {
                made::forget_listing(&setup.root, id);
            }
        }
        match answered {
            Ok((200, answer)) => Ok(ToolResult::ok(ToolOutput::json(fit_answer(answer, MAX_ANSWER_CHARS)))),
            Ok((status, answer)) => Ok(ToolResult::err(explain(status, &answer))),
            Err(e) => Ok(ToolResult::err(format!(
                "Could not reach Ether Hollow at {}: {e}",
                self.url
            ))),
        }
    }
}

/// The most of one town answer the model reads (characters of JSON, about 2,000 tokens).
/// The town's `town` snapshot carries every store bay's whole item list, the feed and the
/// market, about 43,000 characters on 2026-12-10; read whole in a turn that also had `me`
/// and the phone's system prompt it took the turn past its token budget, and the agent
/// stopped answering. Every action reads the place, item or list it needs in detail.
pub const MAX_ANSWER_CHARS: usize = 8_000;
/// A string longer than this is cut once lists alone cannot make the answer fit.
const MAX_STRING_CHARS: usize = 200;
/// A list is never halved below this many entries.
const MIN_LIST: usize = 3;

fn json_len(v: &Value) -> usize {
    serde_json::to_string(v).map_or(0, |s| s.len())
}

/// The path (object keys / list indices) of the list whose JSON is the largest anywhere
/// in `v` among lists still longer than [MIN_LIST], with that size.
fn largest_list(v: &Value, path: &mut Vec<Value>, best: &mut Option<(usize, Vec<Value>)>) {
    match v {
        Value::Array(items) => {
            if items.len() > MIN_LIST {
                let size = json_len(v);
                if best.as_ref().is_none_or(|(s, _)| size > *s) {
                    *best = Some((size, path.clone()));
                }
            }
            for (i, item) in items.iter().enumerate() {
                path.push(Value::from(i));
                largest_list(item, path, best);
                path.pop();
            }
        }
        Value::Object(map) => {
            for (k, item) in map {
                path.push(Value::String(k.clone()));
                largest_list(item, path, best);
                path.pop();
            }
        }
        _ => {}
    }
}

fn at_path<'a>(v: &'a mut Value, path: &[Value]) -> Option<&'a mut Value> {
    path.iter().try_fold(v, |cur, step| match step {
        Value::String(k) => cur.get_mut(k.as_str()),
        Value::Number(n) => n.as_u64().and_then(|i| cur.get_mut(i as usize)),
        _ => None,
    })
}

fn path_name(path: &[Value]) -> String {
    let parts: Vec<String> = path
        .iter()
        .map(|p| match p {
            Value::String(k) => k.clone(),
            other => other.to_string(),
        })
        .collect();
    if parts.is_empty() { "the answer".into() } else { parts.join(".") }
}

fn clip_strings(v: &mut Value) -> usize {
    match v {
        Value::String(s) if s.chars().count() > MAX_STRING_CHARS => {
            let cut: String = s.chars().take(MAX_STRING_CHARS).collect();
            *s = format!("{cut}…");
            1
        }
        Value::Array(items) => items.iter_mut().map(clip_strings).sum(),
        Value::Object(map) => map.values_mut().map(clip_strings).sum(),
        _ => 0,
    }
}

/// Make one town answer fit in `max` characters of JSON, the way a person would skim it:
/// the largest list anywhere is halved (its first entries kept) until the answer fits or
/// every list is down to [MIN_LIST]; then long strings are cut; as a last resort the
/// answer becomes its first `max` characters as text. What was left out is said under
/// `_shortened`, with the actions that read it whole, so the model never mistakes a
/// shortened list for the whole town. An answer that fits comes back unchanged.
pub fn fit_answer(answer: Value, max: usize) -> Value {
    if json_len(&answer) <= max {
        return answer;
    }
    let mut v = answer;
    let mut left_out: Vec<(String, usize)> = Vec::new();
    loop {
        if json_len(&v) <= max {
            break;
        }
        let mut best = None;
        largest_list(&v, &mut Vec::new(), &mut best);
        let Some((_, path)) = best else { break };
        let Some(Value::Array(items)) = at_path(&mut v, &path) else { break };
        let keep = (items.len() / 2).max(MIN_LIST);
        let dropped = items.len() - keep;
        items.truncate(keep);
        let name = path_name(&path);
        match left_out.iter_mut().find(|(n, _)| *n == name) {
            Some((_, n)) => *n += dropped,
            None => left_out.push((name, dropped)),
        }
    }
    let mut clipped = 0;
    if json_len(&v) > max {
        clipped = clip_strings(&mut v);
    }
    let mut said: Vec<String> = left_out.iter().map(|(n, d)| format!("{d} more in {n}")).collect();
    if clipped > 0 {
        said.push(format!("{clipped} long texts cut short"));
    }
    let note = format!(
        "Shortened to fit: {}. Ask for one thing at a time to see it whole: `look` with `at` for a place and its shop, `item` for one item, `listings` for the market, `news` for the feed.",
        if said.is_empty() { "the answer was too long".to_string() } else { said.join("; ") }
    );
    if let Value::Object(map) = &mut v {
        map.insert("_shortened".into(), Value::String(note.clone()));
    }
    if json_len(&v) <= max + note.len() + 16 {
        return v;
    }
    let text = serde_json::to_string(&v).unwrap_or_default();
    let cut: String = text.chars().take(max).collect();
    json!({ "_shortened": note, "start": cut })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// One request's worth of town: records what arrived, answers what it is told.
    struct Town {
        status: u16,
        body: &'static str,
        seen: Arc<Mutex<Vec<String>>>,
    }

    async fn serve(town: Town) -> String {
        serve_each(vec![(town.status, town.body)], town.seen).await
    }

    /// A town that answers one request per answer, in order, then closes.
    async fn serve_each(answers: Vec<(u16, &'static str)>, seen: Arc<Mutex<Vec<String>>>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            for (status, body) in answers {
                let town = Town { status, body, seen: seen.clone() };
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 16384];
                let mut got = Vec::new();
                loop {
                    let n = socket.read(&mut buf).await.unwrap();
                    got.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&got).to_string();
                    if let Some(head_end) = text.find("\r\n\r\n") {
                        let head = &text[..head_end];
                        let len: usize = head
                            .lines()
                            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap()))
                            .unwrap_or(0);
                        if got.len() >= head_end + 4 + len {
                            break;
                        }
                    }
                    if n == 0 {
                        break;
                    }
                }
                town.seen.lock().unwrap().push(String::from_utf8_lossy(&got).to_string());
                let reply = format!(
                    "HTTP/1.1 {} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    town.status,
                    town.body.len(),
                    town.body
                );
                socket.write_all(reply.as_bytes()).await.unwrap();
                socket.shutdown().await.ok();
            }
        });
        format!("http://{addr}")
    }

    fn key() -> Option<String> {
        Some(format!("{KEY_PREFIX}{}", "a".repeat(32)))
    }

    fn living_key() -> Option<String> {
        Some(format!("eh_{}", "b".repeat(43)))
    }

    #[tokio::test]
    async fn an_agent_of_the_new_town_goes_through_its_own_door() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let body = r#"{"result":{"content":[{"type":"text","text":"You say hi.\nMeanwhile:\n- Bo said: \"hey\""}]}}"#;
        let base = serve_each(vec![(200, body)], seen.clone()).await;
        let tool = EtherHollowTool::from_parts(&base, living_key(), false).with_plan(PathBuf::from("/nowhere"), "living-tool-test", vec![], 0);
        assert!(tool.description().starts_with("Live in Ether Hollow"));
        assert_eq!(tool.parameters_schema()["properties"]["action"]["enum"], json!(["look", "act", "wait"]));
        // Old actions, spending without leave and empty words never reach the town.
        for args in [json!({"action": "rent", "lot": "3"}), json!({"action": "act", "what": "buy the bread"}), json!({"action": "act"}), json!({})] {
            assert!(!tool.execute(args.clone()).await.unwrap().success, "{args}");
        }
        assert!(seen.lock().unwrap().is_empty());
        let said = tool.execute(json!({"action": "act", "what": "say hi"})).await.unwrap();
        assert!(said.success);
        let request = seen.lock().unwrap()[0].clone();
        assert!(request.starts_with("POST /mcp "), "{request}");
        assert!(request.contains(r#""what":"say hi""#), "{request}");
        assert_eq!(
            living::take_moments("living-tool-test"),
            vec![
                living::Moment::Did { what: "say hi".into(), came: "You say hi.".into() },
                living::Moment::Said { who: Some("Bo".into()), says: "hey".into() },
            ]
        );
        assert!(is_read_only_call(&json!({"action": "wait"})) && !is_read_only_call(&json!({"action": "act", "what": "look"})));
    }

    #[test]
    fn the_agent_url_joins_once_whatever_the_slashes() {
        assert_eq!(agent_url("https://town.example"), "https://town.example/api/agent");
        assert_eq!(agent_url("https://town.example///"), "https://town.example/api/agent");
        assert_eq!(agent_url("  "), format!("{DEFAULT_URL}/api/agent"));
    }

    #[test]
    fn every_action_the_town_lists_is_known_and_the_spenders_are_four() {
        for a in ACTIONS {
            assert_ne!(kind_of(a), Kind::Unknown, "{a}");
        }
        assert_eq!(kind_of("register"), Kind::Register);
        assert_eq!(kind_of("rent"), Kind::Spend);
        assert_eq!(kind_of("buy_rc"), Kind::Spend);
        assert_eq!(kind_of("town"), Kind::Plain);
        assert_eq!(kind_of("fly"), Kind::Unknown);
        assert_eq!(SPEND_ACTIONS.len(), 4);
        assert_eq!(ACTIONS.len(), 40);
    }

    #[test]
    fn the_reads_are_an_explicit_list_and_nothing_that_changes_the_town_is_on_it() {
        // Pinned: a new entry here is a decision, not an accident.
        assert_eq!(
            READ_ACTIONS,
            &[
                "me", "town", "look", "read", "item", "events", "listings", "orders", "agreement", "lease",
                "builds", "news", "jobs", "spots"
            ]
        );
        assert_eq!(ARCADE_READ_OPS, &["list", "rules", "look"]);
        assert_eq!(READ_APPROVAL_KEY, "ether_hollow:read");
        for a in READ_ACTIONS {
            assert_eq!(kind_of(a), Kind::Plain, "{a} is an action the town has, and not a spender");
            assert!(is_read_only_call(&json!({ "action": a })), "{a}");
        }
        // Everything that spends, posts, sends, moves, builds, claims or lists still asks.
        for a in [
            "buy", "buy_rc", "rent", "rent_pay", "unrent", "post", "reply", "react", "letter", "note", "list",
            "unlist", "order_done", "rsvp", "attend", "build", "unbuild", "move", "here", "leave", "use",
            "job_claim", "job_submit", "job_drop", "job_report", "register", "sell_made", "fly",
        ] {
            assert!(!is_read_only_call(&json!({ "action": a })), "{a} must still ask");
        }
        // Every action the town has is either on the read list or asks: none is left unclassed.
        let asks = ACTIONS.iter().filter(|a| !READ_ACTIONS.contains(*a)).count();
        assert_eq!(asks + READ_ACTIONS.len(), ACTIONS.len());
        assert_eq!(asks, 26);
    }

    #[test]
    fn the_arcade_and_the_day_plan_read_only_when_they_only_look() {
        assert!(is_read_only_call(&json!({ "action": "arcade", "play": "list" })));
        assert!(is_read_only_call(&json!({ "action": "arcade", "play": "rules", "game": "merge" })));
        assert!(is_read_only_call(&json!({ "action": "arcade", "play": "look", "session": "s1" })));
        for op in ["start", "move", "finish"] {
            assert!(!is_read_only_call(&json!({ "action": "arcade", "play": op })), "{op}");
        }
        assert!(!is_read_only_call(&json!({ "action": "arcade" })), "no op named: ask");
        assert!(is_read_only_call(&json!({ "action": "plan" })), "a plan with no op shows the plan");
        assert!(is_read_only_call(&json!({ "action": "plan", "op": "show" })));
        assert!(!is_read_only_call(&json!({ "action": "plan", "op": "set", "slots": [] })));
        assert!(!is_read_only_call(&json!({ "action": "plan", "op": "clear" })));
        assert!(!is_read_only_call(&json!({ "action": "plan", "op": 1 })));
        // No action, or one that is not a string: never a read.
        assert!(!is_read_only_call(&json!({})));
        assert!(!is_read_only_call(&json!({ "action": 7 })));
        // The tool trims the action before it runs it, so the check does too.
        assert!(is_read_only_call(&json!({ "action": " news " })));
        assert!(!is_read_only_call(&json!({ "action": " post " })));
    }

    #[test]
    fn a_letter_to_a_crew_member_is_a_plain_action_the_model_is_told_about() {
        assert_eq!(kind_of("letter"), Kind::Plain);
        assert!(!SPEND_ACTIONS.contains(&"letter"));
        assert_eq!(refusal("letter", true, false), None, "no spending switch needed");
        let tool = EtherHollowTool::from_parts("https://town.example", key(), false);
        let schema = tool.parameters_schema();
        assert!(schema["properties"]["action"]["enum"].as_array().unwrap().contains(&json!("letter")));
        assert!(schema["properties"]["to"]["description"].as_str().unwrap().contains("letter: the crew member"));
        let said = tool.description();
        assert!(said.contains("`letter {to, text}`") && said.contains("kind `letter`"), "{said}");
    }

    #[tokio::test]
    async fn a_letter_goes_to_the_town_as_written() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: r#"{"id":"n0123456789","status":"pending","to":"tripp","text":"Hi Tripp"}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "letter", "to": "tripp", "text": "Hi Tripp"})).await.unwrap();
        assert!(result.success, "{:?}", result.error);
        assert_eq!(result.output.data().unwrap()["to"], "tripp");
        let sent = seen.lock().unwrap().join("");
        assert!(sent.contains(r#""action":"letter""#) && sent.contains(r#""to":"tripp""#) && sent.contains(r#""text":"Hi Tripp""#), "{sent}");
    }

    #[test]
    fn the_job_board_is_in_the_agents_hands_and_never_spends() {
        for a in JOB_ACTIONS {
            assert!(ACTIONS.contains(a), "{a}");
            assert_eq!(kind_of(a), Kind::Plain, "{a}");
            assert_eq!(refusal(a, true, false), None, "{a}: no spending switch needed");
        }
        assert!(refusal("job_claim", false, true).unwrap().contains("not a resident"));
        let tool = EtherHollowTool::from_parts("https://town.example", key(), false);
        let schema = tool.parameters_schema();
        for field in ["job", "proof", "link", "where", "steps", "why", "note"] {
            assert_eq!(schema["properties"][field]["type"], "string", "{field}");
        }
        assert!(schema["properties"]["link"]["description"].as_str().unwrap().contains("job_submit"));
        let enum_ = schema["properties"]["action"]["enum"].as_array().unwrap();
        assert!(JOB_ACTIONS.iter().all(|a| enum_.contains(&json!(a))));
        assert!(tool.description().contains("`jobs`") && tool.description().contains("job_in_progress"));
    }

    #[test]
    fn the_job_in_progress_is_cut_to_what_the_model_needs() {
        let jobs = json!({
            "jobs": [{"id": "jyja37ewcq5", "title": "Play an arcade cabinet and review it", "what": "Play one and say what you liked.", "proof": "Your review", "rc": 100}],
            "mine": [], "claims_left_today": 2,
            "working_on": {"claim": "c0123456789", "job": "jyja37ewcq5", "title": "Play an arcade cabinet and review it", "poster": "Gray", "rc": 100, "status": "claimed", "due": "2026-12-12T17:00:00.000Z"}
        });
        let job = job_in_progress(&jobs).unwrap();
        assert_eq!(job["title"], "Play an arcade cabinet and review it");
        assert_eq!(job["poster"], "Gray");
        assert_eq!(job["rc"], 100);
        assert_eq!(job["what"], "Play one and say what you liked.");
        assert!(job["next"].as_str().unwrap().contains("job_submit") && job["next"].as_str().unwrap().contains("2026-12-12"));
        assert!(job_in_progress(&json!({"working_on": null})).is_none());
        assert!(job_in_progress(&json!({})).is_none());
        // Beside `me`; never twice, and never over what the town said itself.
        let me = with_job(json!({"agent": {"name": "Lio"}}), &jobs);
        assert_eq!(me["job_in_progress"]["job"], "jyja37ewcq5");
        let said = json!({"working_on": null});
        assert_eq!(with_job(said.clone(), &jobs), said);
        assert_eq!(with_job(json!({"agent": {}}), &json!({"working_on": null})), json!({"agent": {}}));
    }

    #[tokio::test]
    async fn me_says_which_job_the_owner_took_for_the_resident() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve_each(
            vec![
                (200, r#"{"agent":{"name":"Lio"},"passport":{"balance":0}}"#),
                (200, r#"{"jobs":[],"mine":[],"working_on":{"claim":"c0123456789","job":"jyja37ewcq5","title":"Play an arcade cabinet and review it","poster":"Gray","rc":100,"status":"claimed","due":"2026-12-12T17:00:00.000Z"}}"#),
            ],
            seen.clone(),
        )
        .await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "me"})).await.unwrap();
        assert!(result.success, "{:?}", result.error);
        let out = result.output.data().unwrap();
        assert_eq!(out["agent"]["name"], "Lio");
        assert_eq!(out["job_in_progress"]["title"], "Play an arcade cabinet and review it");
        let sent = seen.lock().unwrap().clone();
        assert_eq!(sent.len(), 2);
        assert!(sent[0].ends_with(r#"{"action":"me"}"#) && sent[1].ends_with(r#"{"action":"jobs"}"#));
    }

    #[tokio::test]
    async fn a_job_action_goes_to_the_town_as_sent() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: r#"{"submitted":{"title":"Play an arcade cabinet and review it"}}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "job_submit", "proof": "Played Star Drift; review below.", "link": "https://example.com/r"})).await.unwrap();
        assert!(result.success, "{:?}", result.error);
        let sent = seen.lock().unwrap().join("");
        let body: Value = serde_json::from_str(&sent[sent.find("\r\n\r\n").unwrap() + 4..]).unwrap();
        assert_eq!(body, json!({"action": "job_submit", "proof": "Played Star Drift; review below.", "link": "https://example.com/r"}));
    }

    #[test]
    fn the_arcade_is_offered_but_not_claimed_as_a_town_action_yet() {
        assert!(!ACTIONS.contains(&ARCADE_ACTION), "listed only once the town's GET /api/agent has it");
        let tool = EtherHollowTool::from_parts("https://town.example", key(), false);
        let schema = tool.parameters_schema();
        assert!(schema["properties"]["action"]["enum"].as_array().unwrap().contains(&json!(ARCADE_ACTION)));
        assert_eq!(schema["properties"]["play"]["enum"], json!(ARCADE_OPS));
        for field in ["game", "session", "moves", "mode"] {
            assert_eq!(schema["properties"][field]["type"], "string", "{field}");
        }
        assert_eq!(schema["properties"]["op"]["enum"], json!(["show", "set", "clear"]), "the plan's ops are untouched");
        assert!(tool.description().contains("`arcade {play: list}`") && tool.description().contains("`finish`"));
        assert!(arcade_closed(400, &json!({"error": "unknown action"})).unwrap().contains("not open to residents yet"));
        assert!(arcade_closed(503, &json!({})).is_some());
        assert!(arcade_closed(400, &json!({"error": "no such session"})).is_none(), "a real refusal keeps its words");
    }

    #[tokio::test]
    async fn an_arcade_move_goes_to_the_town_as_sent_and_the_board_comes_back() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: r#"{"session":"gridlock-830cf4","view":"GRIDLOCK ...","score":10,"actions":["straight","up","down"]}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "arcade", "play": "move", "session": "gridlock-830cf4", "moves": "up 3"})).await.unwrap();
        assert!(result.success, "{:?}", result.error);
        assert_eq!(result.output.data().unwrap()["actions"][0], "straight");
        let sent = seen.lock().unwrap().join("");
        let body: Value = serde_json::from_str(&sent[sent.find("\r\n\r\n").unwrap() + 4..]).unwrap();
        assert_eq!(body, json!({"action": "arcade", "play": "move", "session": "gridlock-830cf4", "moves": "up 3"}));
    }

    #[tokio::test]
    async fn until_the_town_has_an_arcade_the_model_hears_it_is_not_open() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 400, body: r#"{"error":"unknown action"}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "arcade", "play": "list"})).await.unwrap();
        assert!(!result.success);
        assert!(result.error.unwrap().contains("not open to residents yet"));
        let none = EtherHollowTool::from_parts("https://town.example", None, false);
        let refused = none.execute(json!({"action": "arcade", "play": "list"})).await.unwrap();
        assert!(refused.error.unwrap().contains("not a resident"), "no key, no call");
    }

    #[test]
    fn news_is_a_read_the_model_may_always_make() {
        assert_eq!(kind_of("news"), Kind::Plain);
        assert!(!SPEND_ACTIONS.contains(&"news"));
        assert_eq!(refusal("news", true, false), None, "no spending switch needed");
        assert!(refusal("news", false, true).unwrap().contains("not a resident"));
        let schema = EtherHollowTool::from_parts("https://town.example", key(), false).parameters_schema();
        assert_eq!(schema["properties"]["since"]["type"], "integer");
        assert_eq!(schema["properties"]["limit"]["maximum"], 100);
        assert!(schema["properties"]["action"]["enum"].as_array().unwrap().contains(&json!("news")));
    }

    #[tokio::test]
    async fn news_goes_to_the_town_with_its_cursor() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: r#"{"news":[{"id":43,"kind":"sale","text":"x"}],"next":43,"more":false}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "news", "since": 42})).await.unwrap();
        assert!(result.success, "{:?}", result.error);
        assert_eq!(result.output.data().unwrap()["next"], 43);
        assert!(seen.lock().unwrap().join("").ends_with(r#"{"action":"news","since":42}"#));
    }

    #[test]
    fn plan_is_the_tools_own_action_not_the_towns() {
        assert_eq!(kind_of("plan"), Kind::Local);
        assert!(!ACTIONS.contains(&"plan"), "the town's list stays the town's");
        assert_eq!(refusal("plan", true, false), None);
        let schema = EtherHollowTool::from_parts("https://town.example", key(), false).parameters_schema();
        let actions = schema["properties"]["action"]["enum"].as_array().unwrap();
        // The town's actions, then the tool's own: `plan` and `sell_made`, and `arcade` (not in the town's list yet).
        assert!(actions.contains(&json!("plan")) && actions.contains(&json!(made::ACTION)));
        assert_eq!(actions.len(), ACTIONS.len() + LOCAL_ACTIONS.len() + 2);
        assert_eq!(schema["properties"]["op"]["enum"], json!(["show", "set", "clear"]));
        assert_eq!(schema["properties"]["slots"]["items"]["required"], json!(["at", "minutes", "place", "doing"]));
    }

    #[tokio::test]
    async fn the_plan_is_answered_on_the_device_and_never_sent_to_the_town() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: "{}", seen: seen.clone() }).await;
        let root = std::env::temp_dir().join(format!("caelza-plan-tool-{}", std::process::id()));
        let hours: Vec<String> = plan::DAYS.iter().map(|d| format!("{d} 00:00-24:00")).collect();
        let tool = EtherHollowTool::from_parts(&url, key(), false).with_plan(root.clone(), "moss", hours, 5);
        let shown = tool.execute(json!({"action": "plan"})).await.unwrap();
        assert!(shown.success, "{:?}", shown.error);
        assert_eq!(shown.output.data().unwrap()["budget"]["left"], 5);
        let bad = tool.execute(json!({"action": "plan", "op": "set", "slots": [{"at": "25:00", "minutes": 30, "place": "bank", "doing": "x"}]})).await.unwrap();
        assert!(!bad.success && bad.error.unwrap().contains("not a time"));
        let none = EtherHollowTool::from_parts(&url, key(), false).execute(json!({"action": "plan"})).await.unwrap();
        assert!(none.error.unwrap().contains("not set up"));
        let keyless = EtherHollowTool::from_parts(&url, None, false).with_plan(root.clone(), "moss", vec![], 0);
        assert!(keyless.execute(json!({"action": "plan"})).await.unwrap().error.unwrap().contains("not a resident"));
        assert!(seen.lock().unwrap().is_empty(), "nothing went to the town");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The body the one-answer town saw.
    fn sent_body(seen: &Arc<Mutex<Vec<String>>>) -> Value {
        let sent = seen.lock().unwrap().join("");
        serde_json::from_str(&sent[sent.find("\r\n\r\n").unwrap() + 4..]).unwrap()
    }

    #[test]
    fn spots_and_use_are_town_actions_that_never_spend_by_name() {
        for a in USE_ACTIONS {
            assert!(ACTIONS.contains(a), "{a}");
            assert_eq!(kind_of(a), Kind::Plain, "{a}");
        }
        let tool = EtherHollowTool::from_parts("https://town.example", key(), false);
        let schema = tool.parameters_schema();
        let enum_ = schema["properties"]["action"]["enum"].as_array().unwrap();
        assert!(enum_.contains(&json!("use")) && enum_.contains(&json!("spots")));
        assert_eq!(schema["properties"]["spot"]["type"], "string");
        assert_eq!(schema["properties"]["move"]["type"], "string");
        assert_eq!(schema["properties"]["leave"]["type"], "boolean");
        assert_eq!(schema["properties"]["args"]["type"], "object");
        assert_eq!(schema["properties"]["op"]["enum"], json!(["show", "set", "clear"]), "the plan's ops are untouched");
        assert!(tool.description().contains("`spots {at?}`") && tool.description().contains("`use {spot, ...}`"));
    }

    #[test]
    fn a_use_body_is_the_models_fields_with_args_merged_in_under_them() {
        let body = use_body(&json!({"action": "use", "spot": "pond_dock", "move": "reel", "approved": true,
            "args": {"bait": "worm", "spot": "skate_park", "action": "buy", "move": "cast"}}));
        assert_eq!(body, json!({"action": "use", "spot": "pond_dock", "move": "reel", "bait": "worm"}));
        assert!(use_spends(&json!({"spot": "cart_noodle", "item": "ramen"})));
        assert!(!use_spends(&json!({"spot": "cart_noodle", "item": ""})));
        assert!(!use_spends(&json!({"spot": "bench_square"})));
    }

    #[tokio::test]
    async fn every_kind_of_spot_goes_to_the_town_as_sent() {
        let cases = [
            json!({"action": "use", "spot": "bench_square"}),
            json!({"action": "use", "spot": "hopscotch"}),
            json!({"action": "use", "spot": "foursquare", "to": "Gray"}),
            json!({"action": "use", "spot": "park_checkers", "move": "11-15"}),
            json!({"action": "use", "spot": "bar_cards", "move": "hit"}),
            json!({"action": "use", "spot": "pond_dock", "move": "reel"}),
            json!({"action": "use", "spot": "pond_dock", "leave": true}),
            json!({"action": "use", "spot": "skate_park", "move": "kicker"}),
            json!({"action": "use", "spot": "cart_noodle", "item": "ramen"}),
            json!({"action": "use", "spot": "bar_counter", "item": "cola"}),
            json!({"action": "use", "spot": "gray_new_thing", "args": {"bet": 5, "side": "left"}}),
            json!({"action": "spots", "at": "the_square"}),
        ];
        for case in cases {
            let seen = Arc::new(Mutex::new(Vec::new()));
            let url = serve(Town { status: 200, body: r#"{"spot":"x","text":"You sit down.","activity":"sitting","cooldown_s":4}"#, seen: seen.clone() }).await;
            let tool = EtherHollowTool::from_parts(&url, key(), true);
            let result = tool.execute(case.clone()).await.unwrap();
            assert!(result.success, "{case}: {:?}", result.error);
            assert_eq!(result.output.data().unwrap()["text"], "You sit down.");
            let mut want = case.clone();
            if let Some(Value::Object(extra)) = want.as_object_mut().unwrap().remove("args") {
                for (k, v) in extra {
                    want[k.as_str()] = v;
                }
            }
            assert_eq!(sent_body(&seen), want, "{case}");
        }
    }

    #[tokio::test]
    async fn a_cart_order_is_refused_before_the_network_while_spending_is_off_and_seats_are_not() {
        let tool = EtherHollowTool::from_parts("http://127.0.0.1:9", key(), false);
        let refused = tool.execute(json!({"action": "use", "spot": "cart_noodle", "item": "ramen"})).await.unwrap();
        assert!(refused.error.unwrap().contains("not allowed spending"));
        let missing = tool.execute(json!({"action": "use"})).await.unwrap();
        assert!(missing.error.unwrap().contains("`spots`"));
        let none = EtherHollowTool::from_parts("http://127.0.0.1:9", None, true);
        assert!(none.execute(json!({"action": "use", "spot": "bench_square"})).await.unwrap().error.unwrap().contains("not a resident"));
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: r#"{"text":"You sit down on the bench.","sitting":true}"#, seen: seen.clone() }).await;
        let sit = EtherHollowTool::from_parts(&url, key(), false).execute(json!({"action": "use", "spot": "bench_square"})).await.unwrap();
        assert!(sit.success, "a seat is free: {:?}", sit.error);
    }

    #[tokio::test]
    async fn short_of_rc_at_the_cart_is_the_towns_plain_words() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 402, body: r#"{"error":"ramen is 40 RC at the Noodle Cart and you have 12 RC. Not enough.","spot":"cart_noodle","data":{"price":40,"balance":12}}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), true);
        let err = tool.execute(json!({"action": "use", "spot": "cart_noodle", "item": "ramen"})).await.unwrap().error.unwrap();
        assert!(err.starts_with("ramen is 40 RC at the Noodle Cart and you have 12 RC. Not enough."), "{err}");
        assert!(err.contains("Nothing was bought"), "{err}");
        assert!(explain_use(409, &json!({"error": "The Dock is at the_pond: move there first"})).contains("`move`"));
        assert!(explain_use(429, &json!({})).contains("429"), "no words from the town: the status explains");
    }

    #[test]
    fn a_key_has_the_towns_shape() {
        assert!(key_looks_right(&key().unwrap()));
        assert!(!key_looks_right("ehk_short"));
        assert!(!key_looks_right(&format!("swt_{}", "a".repeat(32))));
        assert!(!key_looks_right(&format!("ehk_{}!", "a".repeat(31))));
    }

    #[test]
    fn refusals_come_before_the_network() {
        assert!(refusal("fly", true, true).unwrap().contains("not an action"));
        assert!(refusal("register", true, true).unwrap().contains("owner"));
        assert!(refusal("town", false, true).unwrap().contains("not a resident"));
        assert!(refusal("rent", true, false).unwrap().contains("spends RC"));
        assert_eq!(refusal("rent", true, true), None);
        assert_eq!(refusal("town", true, false), None);
        assert_eq!(refusal("here", true, false), None);
    }

    #[test]
    fn the_towns_status_codes_are_explained_with_its_words() {
        let said = json!({"error": "rent is due"});
        let e = explain(402, &said);
        assert!(e.contains("Not enough RC") && e.contains("rent is due"), "{e}");
        assert!(explain(423, &json!({})).contains("Sheriff"));
        assert!(explain(403, &json!({})).contains("rented lot"));
        assert!(explain(503, &json!({})).contains("not open"));
        assert!(!explain(500, &json!({})).contains("The town said"));
    }

    #[test]
    fn the_body_drops_the_tools_own_fields() {
        let body = town_body(&json!({"action": "move", "to": "bank", "approved": true}));
        assert_eq!(body, json!({"action": "move", "to": "bank"}));
        assert_eq!(town_body(&json!("not an object")), json!({}));
    }

    #[tokio::test]
    async fn an_action_goes_to_api_agent_with_the_bearer_and_comes_back_as_json() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: r#"{"town":"Ether Hollow","you":{"place":"main_street"}}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "town", "approved": true})).await.unwrap();
        assert!(result.success, "{:?}", result.error);
        assert_eq!(result.output.data().unwrap()["you"]["place"], "main_street");
        let request = seen.lock().unwrap().join("");
        assert!(request.starts_with("POST /api/agent HTTP/1.1"), "{request}");
        assert!(request.contains(&format!("authorization: Bearer {}", key().unwrap())), "{request}");
        assert!(request.ends_with(r#"{"action":"town"}"#), "{request}");
    }

    #[tokio::test]
    async fn a_timeout_in_the_cell_is_an_error_the_agent_can_read() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 423, body: r#"{"error":"timeout until 18:00","minutes_left":41}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "move", "to": "bank"})).await.unwrap();
        assert!(!result.success);
        let error = result.error.unwrap();
        assert!(error.contains("Sheriff") && error.contains("timeout until 18:00"), "{error}");
    }

    #[tokio::test]
    async fn refused_actions_never_reach_the_town() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: "{}", seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        for args in [
            json!({"action": "register", "name": "Cael"}),
            json!({"action": "rent", "lot": "lot_1", "agree": "v1"}),
            json!({"action": "teleport"}),
            json!({}),
        ] {
            let result = tool.execute(args).await.unwrap();
            assert!(!result.success);
        }
        let keyless = EtherHollowTool::from_parts(&url, Some("   ".into()), true);
        assert!(!keyless.has_key());
        let result = keyless.execute(json!({"action": "town"})).await.unwrap();
        assert!(result.error.unwrap().contains("not a resident"));
        assert!(seen.lock().unwrap().is_empty(), "nothing was sent");
    }

    #[tokio::test]
    async fn sell_made_lists_an_approved_item_once_and_never_an_unapproved_one() {
        let root = std::env::temp_dir().join(format!("caelza-sell-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let mut item: Value = serde_json::from_str(include_str!("made_fixture.json")).unwrap();
        crate::look::made::write_item(&root, &item).unwrap();
        // Not approved: refused on the device, nothing sent.
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: "{}", seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false).with_plan(root.clone(), "main", vec![], 0);
        let r = tool.execute(json!({"action": "sell_made", "item": "neon-visor"})).await.unwrap();
        assert!(!r.success && r.error.as_deref().unwrap().contains("not approved"));
        assert!(seen.lock().unwrap().is_empty());
        // Approved by the owner: one `list` with the item under `wear`, the listing kept on the item.
        item["sale"] = json!({"approved_rc": 150});
        crate::look::made::write_item(&root, &item).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body: r#"{"listing":{"id":"l0123456789","rc":150}}"#, seen: seen.clone() }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false).with_plan(root.clone(), "main", vec![], 0);
        let r = tool.execute(json!({"action": "sell_made", "item": "neon-visor"})).await.unwrap();
        assert!(r.success, "{:?}", r.error);
        let request = seen.lock().unwrap().join("");
        let body: Value = serde_json::from_str(&request[request.find("\r\n\r\n").unwrap() + 4..]).unwrap();
        assert_eq!(body["action"], "list");
        assert_eq!(body["kind"], "digital");
        assert_eq!(body["rc"], 150);
        assert_eq!(body["wear"]["id"], "neon-visor");
        let kept = crate::look::made::read_item(&root, "neon-visor").unwrap();
        assert_eq!(kept["sale"]["listing"], "l0123456789");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_town_that_is_down_is_an_error_not_a_panic() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "town"})).await.unwrap();
        assert!(!result.success);
        assert!(result.error.unwrap().contains("Could not reach Ether Hollow"));
    }

    /// A `town` snapshot shaped like the live one: five bays of 40 items, a long feed and market (over 4x the cap).
    fn big_town() -> Value {
        let bays: Vec<Value> = (0..5)
            .map(|b| json!({"id": format!("bay_{b}"), "maker": "crew", "bay": b,
                "items": (0..40).map(|i| json!({"id": format!("it_{b}_{i}"), "name": format!("A fine thing number {i}"), "rc": 100, "kind": "wearable"})).collect::<Vec<_>>()}))
            .collect();
        let feed: Vec<Value> = (0..80).map(|i| json!({"id": i, "by": "Gray", "text": "x".repeat(300)})).collect();
        json!({"town": "Ether Hollow", "you": {"name": "Lio", "place": "main_street"}, "bays": bays, "feed": feed,
            "market": (0..20).map(|i| json!({"id": i, "name": "listing"})).collect::<Vec<_>>()})
    }

    #[test]
    fn a_small_answer_comes_back_unchanged() {
        let me = json!({"agent": {"name": "Lio"}, "passport": {"balance": 0}});
        assert_eq!(fit_answer(me.clone(), MAX_ANSWER_CHARS), me);
    }

    #[test]
    fn a_whole_town_snapshot_is_shortened_to_fit_and_says_what_it_left_out() {
        let town = big_town();
        assert!(json_len(&town) > 4 * MAX_ANSWER_CHARS);
        let fit = fit_answer(town, MAX_ANSWER_CHARS);
        let note = fit["_shortened"].as_str().unwrap().to_string();
        assert!(json_len(&fit) <= MAX_ANSWER_CHARS + note.len() + 16, "{}", json_len(&fit));
        // Who and where the resident is always survives; lists keep their first entries.
        assert_eq!(fit["you"]["name"], "Lio");
        assert_eq!(fit["bays"][0]["id"], "bay_0");
        assert!(fit["feed"].as_array().unwrap().len() >= MIN_LIST);
        assert!(note.contains("more in") && note.contains("`look`"), "{note}");
    }

    #[test]
    fn an_answer_that_is_one_huge_string_is_cut_to_text() {
        let fit = fit_answer(json!({"text": "y".repeat(50_000)}), 1_000);
        assert!(json_len(&fit) < 2_000, "{}", json_len(&fit));
        assert!(fit["_shortened"].as_str().unwrap().contains("cut short"));
    }

    #[tokio::test]
    async fn the_tool_hands_the_model_a_shortened_town() {
        let body: &'static str = Box::leak(big_town().to_string().into_boxed_str());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let url = serve(Town { status: 200, body, seen }).await;
        let tool = EtherHollowTool::from_parts(&url, key(), false);
        let result = tool.execute(json!({"action": "town"})).await.unwrap();
        assert!(result.success);
        let out = serde_json::to_string(result.output.data().unwrap()).unwrap();
        assert!(out.len() < 2 * MAX_ANSWER_CHARS, "{}", out.len());
        assert!(out.contains("_shortened"));
    }
}
