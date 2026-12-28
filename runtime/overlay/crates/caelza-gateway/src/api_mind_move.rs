//! Caelza: the memory mover. When the Mind is turned on for an agent that
//! already remembers things in the Runtime's own store, those memories come
//! along.
//!
//! Turning the Mind on switches `[memory] backend` to `xanima`. From then on
//! the agent recalls from its brain in the Mind, and what the Runtime kept in
//! its own store (SQLite by default) is no longer read. This copies it over,
//! once per agent, for every agent on the device.
//!
//! - **Read**: the agent's own memory, opened the way `/api/memory` opens it
//!   (`create_memory_for_agent`), with the backend it had before the Mind.
//!   The entries are listed in full; nothing is deleted or changed there.
//! - **Write**: `XanimaMemory::import_entry`, the calls the `xanima` backend
//!   makes for a live turn (`brain_episode_append` for a conversation turn,
//!   `brain_write` for everything else), keeping the content, the category,
//!   the kind and the importance. The source travels as the tag
//!   `moved:device-memory` (`meta.source` on an episode). The service stamps
//!   its own time on what it writes, so the entry's own time travels as the
//!   `at:` tag (`meta.original_timestamp` on an episode).
//! - **Once**: a ledger per agent, `<data dir>/mind-move/<agent>.json`, holds
//!   the key and a fingerprint of every entry that was moved or skipped. A
//!   second run sends nothing; an entry that changed since is moved again.
//! - **Resumable**: the ledger is written after every entry. An entry the
//!   service refuses is counted and the run goes on; three failures in a row
//!   (the Mind stopped answering) end the run, and the next one carries on
//!   from the ledger. Both stores stay usable throughout.
//! - **A read-only brain** (a token that carries `read` alone) is said and
//!   left alone, and asked again on the next run in case its token changed.
//! - **Only this device's own Mind.** Something answering `/health` on the
//!   Mind's port is not proof it is ours: another app on the same device can
//!   run a Mind there. Before anything moves, every agent's own key is tried
//!   (`brain_stats`). A key that is refused means the listener is not ours:
//!   `POST` answers 409 in plain words, nothing is moved, and the page leaves
//!   the backend where it was.
//!
//! Routes (behind the dashboard's pairing auth):
//! - `GET  /api/mind/move`  each agent's counts: found, moved, skipped,
//!   failed, remaining
//! - `POST /api/mind/move`  `{agent?, limit?}`: move up to `limit` entries
//!   (200 by default) for one agent or all of them, and answer the counts.
//!   The Memory page calls it until `done`, after the Mind answers and before
//!   it switches the backend.

use super::AppState;
use super::api::require_auth;
use super::api_mind::{MindWiring, mind_wiring};
use super::api_mind_share::{read_json, write_json};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use caelza_config::schema::{Config, XanimaStorageConfig};
use caelza_memory::xanima::Imported;
use caelza_memory::{MemoryEntry, XanimaMemory, XanimaSettings, backend_kind_from_dotted};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Where a moved memory says it came from: a tag on a node, `meta.source` on an episode.
pub const MARKER: &str = "moved:device-memory";
/// The Runtime's own store when nothing else says which it was.
pub const DEFAULT_SOURCE: &str = "sqlite";
/// How many entries one `POST` tries before it answers.
pub const DEFAULT_LIMIT: usize = 200;
const LIMIT_MAX: usize = 2_000;
/// This many failures in a row end a run: the Mind is not answering.
pub const STOP_AFTER: usize = 3;
const ERRORS_KEPT: usize = 5;
const READ_ONLY_NOTE: &str = "This agent's brain is read-only (its token carries no write scope), so nothing was moved into it.";

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

// --- the ledger ---------------------------------------------------------------------------

/// One entry the mover is finished with (or failed on): the fingerprint of
/// what it saw, a word about it, and when.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Done {
    pub sha: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub at: String,
}

/// What was moved for one agent: `<data dir>/mind-move/<agent>.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Ledger {
    #[serde(default)]
    pub agent: String,
    /// The backend the agent's own memory was on when the move began.
    #[serde(default)]
    pub source_backend: String,
    #[serde(default)]
    pub marker: String,
    #[serde(default)]
    pub started_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub finished_at: Option<String>,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub moved: BTreeMap<String, Done>,
    #[serde(default)]
    pub skipped: BTreeMap<String, Done>,
    #[serde(default)]
    pub failed: BTreeMap<String, Done>,
}

pub fn ledger_path(data_dir: &Path, alias: &str) -> PathBuf {
    let safe: String = alias
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    data_dir.join("mind-move").join(format!("{safe}.json"))
}

/// The ledger at `path`; a missing file is an empty ledger, an unreadable one
/// is an error (it is never overwritten with a guess).
pub fn load_ledger(path: &Path) -> Result<Ledger, String> {
    let value = read_json(path)?;
    serde_json::from_value(value).map_err(|e| format!("{} is not a move ledger: {e}", path.display()))
}

fn save_ledger(path: &Path, ledger: &Ledger) -> Result<(), String> {
    let value = serde_json::to_value(ledger).map_err(|e| e.to_string())?;
    write_json(path, &value, false)
}

/// The entry's name in the ledger: its key, under its namespace when it has one of its own.
pub fn ledger_key(entry: &MemoryEntry) -> String {
    let key = entry.key.trim();
    let key = if key.is_empty() { format!("#{}", entry.id) } else { key.to_string() };
    let namespace = entry.namespace.trim();
    if namespace.is_empty() || namespace == "default" {
        key
    } else {
        format!("{namespace}/{key}")
    }
}

/// What the entry says, as a fingerprint: an entry rewritten since it was moved is moved again.
pub fn fingerprint(entry: &MemoryEntry) -> String {
    let mut hasher = Sha256::new();
    hasher.update(entry.category.to_string().as_bytes());
    hasher.update([0u8]);
    hasher.update(entry.content.as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn settled(ledger: &Ledger, key: &str, sha: &str) -> bool {
    ledger.moved.get(key).is_some_and(|d| d.sha == sha) || ledger.skipped.get(key).is_some_and(|d| d.sha == sha)
}

// --- the report ---------------------------------------------------------------------------

/// One agent's move, as the Memory page shows it.
#[derive(Debug, Clone, Default, Serialize)]
pub struct AgentMove {
    pub agent: String,
    pub source_backend: String,
    /// Entries in the agent's own memory.
    pub found: usize,
    /// Of those, in the Mind now.
    pub moved: usize,
    /// Of those, nothing to move (empty, or the service's noise filter).
    pub skipped: usize,
    /// Of those, tried and refused; tried again by the next run.
    pub failed: usize,
    /// Of those, still to move (the failed ones among them).
    pub remaining: usize,
    /// What this call tried, and how many of them it moved.
    pub tried_now: usize,
    pub moved_now: usize,
    pub done: bool,
    pub read_only: bool,
    /// Why this call ended early, when it did.
    pub stopped: Option<String>,
    /// The first few refusals of this call, `key: reason`.
    pub errors: Vec<String>,
    pub finished_at: Option<String>,
}

/// The counts for `entries` as the ledger has them.
pub fn summarize(ledger: &Ledger, entries: &[MemoryEntry], alias: &str, source_backend: &str) -> AgentMove {
    let mut report = AgentMove {
        agent: alias.to_string(),
        source_backend: source_backend.to_string(),
        found: entries.len(),
        read_only: ledger.read_only,
        finished_at: ledger.finished_at.clone(),
        ..AgentMove::default()
    };
    for entry in entries {
        let key = ledger_key(entry);
        let sha = fingerprint(entry);
        if ledger.moved.get(&key).is_some_and(|d| d.sha == sha) {
            report.moved += 1;
        } else if ledger.skipped.get(&key).is_some_and(|d| d.sha == sha) {
            report.skipped += 1;
        } else {
            report.remaining += 1;
            if ledger.failed.contains_key(&key) {
                report.failed += 1;
            }
        }
    }
    report.done = report.remaining == 0 || ledger.read_only;
    if ledger.read_only && report.remaining > 0 {
        report.stopped = Some(READ_ONLY_NOTE.to_string());
    }
    report
}

/// The service refused the key itself (HTTP 401), which our own Mind never does
/// to a key it minted: whatever answers there is not this device's own Mind.
fn is_not_ours(error: &str) -> bool {
    error.contains("(401)") || error.to_ascii_lowercase().contains("was rejected")
}

/// What the owner reads when `alias`'s key was not accepted at `url`. The
/// service's own words (a CLI hint) go to the log, not to the page.
pub fn plain_refusal(alias: &str, url: &str, raw: &str) -> String {
    if is_not_ours(raw) {
        format!(
            "The memory service answering at {url} did not accept {alias}'s key, so it is not this device's own Mind. \
             Another app on this device may be running one on the same port. Nothing was moved and nothing was switched."
        )
    } else {
        format!("{alias}'s brain could not be reached at {url}, so nothing was moved and nothing was switched: {raw}")
    }
}

/// Whether the Mind at the other end is ours for every agent that will use it:
/// each agent's own key is tried with a read (`brain_stats`). The refusals, in
/// plain words, by agent, with the service's own words beside them (for the
/// page's console, not its text); empty when all were accepted.
pub async fn preflight(mind: &XanimaMemory, agents: &[String]) -> Vec<(String, String, String)> {
    let url = mind.url();
    let mut refused = Vec::new();
    for alias in agents {
        if let Err(e) = mind.call_tool_json(alias, "brain_stats", json!({"format": "json"})).await {
            let raw = format!("{e:#}");
            refused.push((alias.clone(), plain_refusal(alias, &url, &raw), raw));
        }
    }
    refused
}

/// Whether `alias`'s key may write to its brain, asked without writing anything:
/// an episode with no content. The service checks the scope first (a key that
/// only reads is refused as forbidden) and the arguments second (a key that may
/// write is told the content is empty). `None` when the answer is neither.
pub async fn can_write(mind: &XanimaMemory, alias: &str) -> Option<bool> {
    let probe = json!({"session_id": "caelza:probe", "role": "user", "content": ""});
    match mind.call_tool_json(alias, "brain_episode_append", probe).await {
        Ok(_) => None,
        Err(e) => {
            let text = format!("{e:#}");
            if is_read_only(&text) {
                Some(false)
            } else if text.contains("Invalid arguments") || text.contains("non-empty") {
                Some(true)
            } else {
                None
            }
        }
    }
}

fn is_read_only(error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    lower.contains("forbidden") || lower.contains("no write scope") || lower.contains("needs the write scope")
}

// --- the move -----------------------------------------------------------------------------

/// Move up to `limit` of `entries` into `alias`'s brain, recording each in the
/// ledger at `path` as it goes. Entries the ledger already has are not sent.
pub async fn move_entries(
    mind: &XanimaMemory,
    alias: &str,
    entries: &[MemoryEntry],
    path: &Path,
    source_backend: &str,
    limit: usize,
) -> Result<AgentMove, String> {
    let mut ledger = load_ledger(path)?;
    if ledger.started_at.is_empty() {
        ledger.agent = alias.to_string();
        ledger.source_backend = source_backend.to_string();
        ledger.marker = MARKER.to_string();
        ledger.started_at = now();
    }
    // A brain that was read-only last time may have a write key now: ask again.
    ledger.read_only = false;
    let mut tried = 0usize;
    let mut moved_now = 0usize;
    let mut streak = 0usize;
    let mut stopped: Option<String> = None;
    let mut errors: Vec<String> = Vec::new();
    for entry in entries {
        if ledger.read_only || tried >= limit {
            break;
        }
        let key = ledger_key(entry);
        let sha = fingerprint(entry);
        if settled(&ledger, &key, &sha) {
            continue;
        }
        tried += 1;
        match mind.import_entry(alias, entry, MARKER).await {
            Ok(Imported::Skipped(why)) => {
                ledger.failed.remove(&key);
                ledger.moved.remove(&key);
                ledger.skipped.insert(key, Done { sha, note: why, at: now() });
                streak = 0;
            }
            Ok(written) => {
                let note = if written == Imported::Episode { "episode" } else { "node" };
                ledger.failed.remove(&key);
                ledger.skipped.remove(&key);
                ledger.moved.insert(key, Done { sha, note: note.to_string(), at: now() });
                moved_now += 1;
                streak = 0;
            }
            Err(e) => {
                let text = format!("{e:#}");
                if is_read_only(&text) {
                    ledger.read_only = true;
                } else if is_not_ours(&text) {
                    // Not an entry's fault and not worth a second try: this is not our Mind.
                    stopped = Some(plain_refusal(alias, &mind.url(), &text));
                } else {
                    if errors.len() < ERRORS_KEPT {
                        errors.push(format!("{key}: {text}"));
                    }
                    ledger.failed.insert(key, Done { sha, note: text.clone(), at: now() });
                    streak += 1;
                    if streak >= STOP_AFTER {
                        stopped = Some(format!(
                            "Stopped after {STOP_AFTER} failures in a row (is the Mind still answering?). The last one: {text}"
                        ));
                    }
                }
            }
        }
        ledger.updated_at = now();
        save_ledger(path, &ledger)?;
        if stopped.is_some() {
            break;
        }
    }
    let mut report = summarize(&ledger, entries, alias, source_backend);
    if report.remaining == 0 && !ledger.read_only && ledger.finished_at.is_none() {
        ledger.finished_at = Some(now());
        ledger.updated_at = now();
        save_ledger(path, &ledger)?;
        report.finished_at = ledger.finished_at.clone();
    }
    report.tried_now = tried;
    report.moved_now = moved_now;
    report.errors = errors;
    if stopped.is_some() {
        report.stopped = stopped;
    }
    Ok(report)
}

/// Which store the agent's own memories are in: what the ledger recorded when
/// the move began, else the backend in use now, else (the Mind is already the
/// backend and nothing was recorded) the Runtime's default store.
pub fn source_backend(config: &Config, ledger: &Ledger) -> String {
    let recorded = ledger.source_backend.trim();
    if !recorded.is_empty() {
        return recorded.to_string();
    }
    let current = config.memory.backend.trim();
    if current.is_empty() || backend_kind_from_dotted(current) == "xanima" {
        DEFAULT_SOURCE.to_string()
    } else {
        current.to_string()
    }
}

/// The agent's own memories, oldest first, read the way `/api/memory` reads them.
async fn source_entries(config: &Config, alias: &str, backend: &str) -> Result<Vec<MemoryEntry>, String> {
    let kind = backend_kind_from_dotted(backend);
    if kind == "none" || kind == "xanima" {
        return Ok(Vec::new());
    }
    let mut cfg = config.clone();
    cfg.memory.backend = backend.to_string();
    let memory = caelza_memory::create_memory_for_agent(&cfg, alias, None)
        .await
        .map_err(|e| format!("opening {alias}'s own memory ({backend}): {e:#}"))?;
    let listed = memory
        .list(None, None)
        .await
        .map_err(|e| format!("listing {alias}'s own memory ({backend}): {e:#}"))?;
    // The scoped handle also lists what siblings granted; only the agent's own rows move.
    let mut entries: Vec<MemoryEntry> = listed
        .into_iter()
        .filter(|e| e.agent_alias.as_deref().map_or(true, |a| a == alias))
        .collect();
    entries.sort_by(|a, b| a.timestamp.cmp(&b.timestamp).then_with(|| a.key.cmp(&b.key)));
    Ok(entries)
}

/// The Mind's connection: the active `xanima` storage when it is the backend
/// already, else `[storage.xanima.default]` or the loopback defaults (the move
/// runs before the backend is switched).
fn mind_settings(config: &Config) -> Result<XanimaSettings, String> {
    if let Ok(MindWiring::Enabled(settings)) = mind_wiring(config) {
        return Ok(settings);
    }
    let storage: XanimaStorageConfig = config.storage.xanima.get("default").cloned().unwrap_or_default();
    XanimaSettings::from_storage(&storage).map_err(|e| e.to_string())
}

fn agents_of(config: &Config) -> Vec<String> {
    let mut agents: Vec<String> = config.agents.keys().cloned().collect();
    agents.sort();
    agents
}

fn totals(agents: &[AgentMove]) -> Value {
    let sum = |f: fn(&AgentMove) -> usize| agents.iter().map(f).sum::<usize>();
    json!({
        "agents": agents,
        "marker": MARKER,
        "found": sum(|a| a.found),
        "moved": sum(|a| a.moved),
        "skipped": sum(|a| a.skipped),
        "failed": sum(|a| a.failed),
        "remaining": sum(|a| a.remaining),
        "tried_now": sum(|a| a.tried_now),
        "moved_now": sum(|a| a.moved_now),
        "done": agents.iter().all(|a| a.done),
    })
}

/// An agent whose own memory could not be read: said in its row, the others carry on.
fn unreadable(alias: &str, backend: &str, error: String) -> AgentMove {
    AgentMove {
        agent: alias.to_string(),
        source_backend: backend.to_string(),
        stopped: Some(error),
        ..AgentMove::default()
    }
}

// --- the routes ---------------------------------------------------------------------------

/// `GET /api/mind/move`: where each agent's move stands. Nothing is written.
pub async fn handle_move_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let config = state.config.read().clone();
    let mind = mind_settings(&config).ok().map(|settings| XanimaMemory::new("xanima", settings));
    let mut reports = Vec::new();
    for alias in agents_of(&config) {
        let mut ledger = match load_ledger(&ledger_path(&config.data_dir, &alias)) {
            Ok(l) => l,
            Err(e) => {
                reports.push(unreadable(&alias, "", e));
                continue;
            }
        };
        // "Read-only" is what the last run met. The key may have changed since (the phone app
        // gives Cael one that can write): ask, so the page offers the move again.
        if ledger.read_only
            && let Some(mind) = &mind
            && can_write(mind, &alias).await == Some(true)
        {
            ledger.read_only = false;
        }
        let backend = source_backend(&config, &ledger);
        match source_entries(&config, &alias, &backend).await {
            Ok(entries) => reports.push(summarize(&ledger, &entries, &alias, &backend)),
            Err(e) => reports.push(unreadable(&alias, &backend, e)),
        }
    }
    Json(totals(&reports)).into_response()
}

#[derive(Debug, Default, Deserialize)]
pub struct MoveBody {
    /// One agent; all of them when absent.
    #[serde(default)]
    pub agent: Option<String>,
    /// How many entries to try before answering.
    #[serde(default)]
    pub limit: Option<usize>,
}

/// `POST /api/mind/move`: move a batch, answer the counts.
pub async fn handle_move_post(State(state): State<AppState>, headers: HeaderMap, body: axum::body::Bytes) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let request: MoveBody = if body.iter().all(u8::is_ascii_whitespace) {
        MoveBody::default()
    } else {
        match serde_json::from_slice(&body) {
            Ok(b) => b,
            Err(e) => return error_response(StatusCode::BAD_REQUEST, format!("the body is not a move request: {e}")),
        }
    };
    let config = state.config.read().clone();
    let agents = match request.agent.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        Some(alias) if config.agent(alias).is_some() => vec![alias.to_string()],
        Some(alias) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                format!("Unknown agent {alias:?} (no [agents.{alias}] entry configured)"),
            );
        }
        None => agents_of(&config),
    };
    let settings = match mind_settings(&config) {
        Ok(s) => s,
        Err(e) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let mind = XanimaMemory::new("xanima", settings);
    if let Err(e) = mind.health_info().await {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            format!("The Mind is not answering, so nothing was moved: {e:#}"),
        );
    }
    let refused = preflight(&mind, &agents).await;
    if !refused.is_empty() {
        let message = refused.first().map(|(_, m, _)| m.clone()).unwrap_or_default();
        return (
            StatusCode::CONFLICT,
            Json(json!({
                "error": message,
                "refused": refused.iter().map(|(a, m, raw)| json!({"agent": a, "reason": m, "detail": raw})).collect::<Vec<_>>(),
            })),
        )
            .into_response();
    }
    let mut budget = request.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, LIMIT_MAX);
    let mut reports = Vec::new();
    for alias in agents {
        let path = ledger_path(&config.data_dir, &alias);
        let ledger = match load_ledger(&path) {
            Ok(l) => l,
            Err(e) => {
                reports.push(unreadable(&alias, "", e));
                continue;
            }
        };
        let backend = source_backend(&config, &ledger);
        let entries = match source_entries(&config, &alias, &backend).await {
            Ok(entries) => entries,
            Err(e) => {
                reports.push(unreadable(&alias, &backend, e));
                continue;
            }
        };
        if budget == 0 {
            reports.push(summarize(&ledger, &entries, &alias, &backend));
            continue;
        }
        match move_entries(&mind, &alias, &entries, &path, &backend, budget).await {
            Ok(report) => {
                budget = budget.saturating_sub(report.tried_now);
                reports.push(report);
            }
            Err(e) => reports.push(unreadable(&alias, &backend, e)),
        }
    }
    Json(totals(&reports)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::thread;

    fn entry(key: &str, content: &str, category: &str, timestamp: &str) -> MemoryEntry {
        serde_json::from_value(json!({
            "id": format!("id-{key}"),
            "key": key,
            "content": content,
            "category": category,
            "timestamp": timestamp,
            "session_id": null,
            "score": null,
            "importance": 0.7,
        }))
        .unwrap()
    }

    fn read_request(stream: &mut TcpStream) -> String {
        let mut request = Vec::new();
        let mut buffer = [0; 4096];
        loop {
            let read = stream.read(&mut buffer).unwrap();
            assert!(read > 0, "the client closed before the request arrived");
            request.extend_from_slice(&buffer[..read]);
            let Some(header_end) = request.windows(4).position(|w| w == b"\r\n\r\n") else {
                continue;
            };
            let header = String::from_utf8_lossy(&request[..header_end]).to_string();
            let length = header
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            if request.len() >= header_end + 4 + length {
                return String::from_utf8(request).unwrap();
            }
        }
    }

    /// A canned Mind answering `responses` in order (status, body); the `tools/call` params it was sent.
    fn serve(responses: Vec<(u16, String)>) -> (String, thread::JoinHandle<Vec<Value>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let handle = thread::spawn(move || {
            let mut recorded = Vec::new();
            for (status, body) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let raw = read_request(&mut stream);
                let (_, payload) = raw.split_once("\r\n\r\n").unwrap();
                let parsed: Value = serde_json::from_str(payload).unwrap_or(Value::Null);
                recorded.push(parsed["params"].clone());
                let reason = if status == 200 { "OK" } else { "Error" };
                write!(
                    stream,
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
                stream.flush().unwrap();
            }
            recorded
        });
        (endpoint, handle)
    }

    fn ok(text: &str) -> (u16, String) {
        (200, json!({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": text}]}}).to_string())
    }

    fn refused(text: &str) -> (u16, String) {
        (
            200,
            json!({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": text}], "isError": true}})
                .to_string(),
        )
    }

    fn down() -> (u16, String) {
        (500, "{}".to_string())
    }

    fn mind(endpoint: &str) -> XanimaMemory {
        let mut settings = XanimaSettings::new(endpoint);
        settings.token = Some("swt_test".to_string());
        XanimaMemory::new("xanima", settings)
    }

    #[tokio::test]
    async fn each_entry_moves_once_with_its_time_and_source_and_a_second_run_sends_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = ledger_path(dir.path(), "lio");
        let mut entries = vec![
            entry("owner_name", "The owner is Hailey", "core", "2026-11-03T14:22:05+00:00"),
            entry("user_msg_1700000000", "do you remember the kettle?", "conversation", "2026-11-04T09:00:00Z"),
            entry("blank", "   ", "core", "2026-11-05T09:00:00Z"),
        ];

        let (endpoint, handle) = serve(vec![ok("Written: node n1"), ok("Appended: episode 7")]);
        let report = move_entries(&mind(&endpoint), "lio", &entries, &path, "sqlite", 50).await.unwrap();
        let sent = handle.join().unwrap();
        assert_eq!((report.found, report.moved, report.skipped, report.failed, report.remaining), (3, 2, 1, 0, 0));
        assert_eq!((report.tried_now, report.moved_now), (3, 2));
        assert!(report.done && report.stopped.is_none() && report.finished_at.is_some());

        assert_eq!(sent[0]["name"], "brain_write");
        let node = &sent[0]["arguments"];
        assert_eq!(node["type"], "semantic");
        assert_eq!(node["label"], "owner_name");
        assert_eq!(node["content"], "The owner is Hailey");
        assert_eq!(node["importance"], 0.7);
        assert_eq!(node["tags"], json!([MARKER, "category:core", "at:2026-11-03T14:22:05"]));
        assert_eq!(sent[1]["name"], "brain_episode_append");
        let episode = &sent[1]["arguments"];
        assert_eq!(episode["role"], "user");
        assert_eq!(episode["content"], "do you remember the kettle?");
        assert_eq!(episode["meta"]["source"], MARKER);
        assert_eq!(episode["meta"]["original_timestamp"], "2026-11-04T09:00:00Z");
        assert_eq!(episode["meta"]["key"], "user_msg_1700000000");

        let ledger = load_ledger(&path).unwrap();
        assert_eq!(ledger.source_backend, "sqlite");
        assert_eq!(ledger.moved["owner_name"].note, "node");
        assert_eq!(ledger.moved["user_msg_1700000000"].note, "episode");
        assert_eq!(ledger.skipped["blank"].note, "empty");

        // Again: the ledger has all three, so the Mind hears nothing.
        let (endpoint, handle) = serve(Vec::new());
        let again = move_entries(&mind(&endpoint), "lio", &entries, &path, "sqlite", 50).await.unwrap();
        assert!(handle.join().unwrap().is_empty());
        assert_eq!((again.moved, again.skipped, again.remaining, again.tried_now), (2, 1, 0, 0));
        assert_eq!(load_ledger(&path).unwrap().finished_at, ledger.finished_at);

        // An entry rewritten since is moved again; the others stay put.
        entries[0].content = "The owner is Hailey, and she likes tea".to_string();
        let (endpoint, handle) = serve(vec![ok("Written: node n2")]);
        let third = move_entries(&mind(&endpoint), "lio", &entries, &path, "sqlite", 50).await.unwrap();
        let sent = handle.join().unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["arguments"]["content"], "The owner is Hailey, and she likes tea");
        assert_eq!((third.moved, third.remaining, third.moved_now), (2, 0, 1));
    }

    #[tokio::test]
    async fn a_failure_part_way_keeps_what_was_moved_and_the_next_run_carries_on() {
        let dir = tempfile::tempdir().unwrap();
        let path = ledger_path(dir.path(), "lio");
        let entries: Vec<MemoryEntry> = (1..=5)
            .map(|i| entry(&format!("fact_{i}"), &format!("fact number {i}"), "core", "2026-11-03T14:22:05Z"))
            .collect();

        // The Mind takes one and then stops answering: three failures in a row end the run.
        let (endpoint, handle) = serve(vec![ok("Written: node n1"), down(), down(), down()]);
        let report = move_entries(&mind(&endpoint), "lio", &entries, &path, "sqlite", 50).await.unwrap();
        assert_eq!(handle.join().unwrap().len(), 4, "the fifth entry is not tried");
        assert_eq!((report.moved, report.failed, report.remaining), (1, 3, 4));
        assert!(!report.done);
        assert!(report.stopped.as_deref().unwrap().contains("3 failures in a row"));
        assert_eq!(report.errors.len(), 3);
        let ledger = load_ledger(&path).unwrap();
        assert_eq!(ledger.moved.len(), 1, "what was moved is on record");
        assert!(ledger.finished_at.is_none());

        // The next run sends only what is still to move.
        let (endpoint, handle) = serve(vec![ok("w"), ok("w"), ok("w"), ok("w")]);
        let resumed = move_entries(&mind(&endpoint), "lio", &entries, &path, "sqlite", 50).await.unwrap();
        let labels: Vec<String> = handle
            .join()
            .unwrap()
            .iter()
            .map(|p| p["arguments"]["label"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(labels, ["fact_2", "fact_3", "fact_4", "fact_5"]);
        assert_eq!((resumed.moved, resumed.failed, resumed.remaining, resumed.moved_now), (5, 0, 0, 4));
        assert!(resumed.done && resumed.stopped.is_none());
        assert!(load_ledger(&path).unwrap().failed.is_empty());
    }

    #[tokio::test]
    async fn an_entry_the_mind_refuses_is_counted_and_the_rest_still_move_within_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let path = ledger_path(dir.path(), "lio");
        let entries: Vec<MemoryEntry> = (1..=4)
            .map(|i| entry(&format!("fact_{i}"), &format!("fact number {i}"), "daily", "2026-11-03T14:22:05Z"))
            .collect();
        let (endpoint, handle) = serve(vec![refused("Invalid arguments:\n- content"), ok("w"), ok("w")]);
        let report = move_entries(&mind(&endpoint), "lio", &entries, &path, "sqlite", 3).await.unwrap();
        let sent = handle.join().unwrap();
        assert_eq!(sent.len(), 3, "the limit is how many are tried");
        assert_eq!(sent[1]["arguments"]["type"], "episodic");
        assert_eq!((report.moved, report.failed, report.remaining, report.tried_now), (2, 1, 2, 3));
        assert!(!report.done && report.stopped.is_none());
        assert!(report.errors[0].starts_with("fact_1: "));
        assert!(load_ledger(&path).unwrap().failed["fact_1"].note.contains("Invalid arguments"));
    }

    #[tokio::test]
    async fn a_read_only_brain_is_said_once_and_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = ledger_path(dir.path(), "cael");
        let entries = vec![
            entry("docs/faq#1", "the manual, part one", "core", "2026-11-03T14:22:05Z"),
            entry("docs/faq#2", "the manual, part two", "core", "2026-11-03T14:22:05Z"),
        ];
        let (endpoint, handle) = serve(vec![refused("Error: forbidden \u{2014} this token has no write scope for its private brain")]);
        let report = move_entries(&mind(&endpoint), "cael", &entries, &path, "sqlite", 50).await.unwrap();
        assert_eq!(handle.join().unwrap().len(), 1, "one refusal is enough");
        assert!(report.read_only && report.done);
        assert_eq!((report.moved, report.failed, report.remaining), (0, 0, 2));
        assert!(report.stopped.as_deref().unwrap().contains("read-only"));

        // The next run asks once more (its key may have changed) and is refused again.
        let (endpoint, handle) = serve(vec![refused("Error: forbidden: brain_write needs the write scope")]);
        let again = move_entries(&mind(&endpoint), "cael", &entries, &path, "sqlite", 50).await.unwrap();
        assert_eq!(handle.join().unwrap().len(), 1);
        assert!(again.read_only && again.done && again.tried_now == 1);

        // Given a key that may write, the same entries move, and nothing is left.
        let (endpoint, handle) = serve(vec![ok("Written: node n1"), ok("Written: node n2")]);
        let now_writable = move_entries(&mind(&endpoint), "cael", &entries, &path, "sqlite", 50).await.unwrap();
        assert_eq!(handle.join().unwrap().len(), 2);
        assert!(!now_writable.read_only && now_writable.done);
        assert_eq!((now_writable.moved, now_writable.remaining), (2, 0));
    }

    #[tokio::test]
    async fn whether_a_key_may_write_is_asked_without_writing() {
        // A key that only reads: the scope is checked first.
        let (endpoint, handle) = serve(vec![refused("Error: forbidden \u{2014} brain_episode_append needs the write scope")]);
        assert_eq!(can_write(&mind(&endpoint), "cael").await, Some(false));
        let asked = handle.join().unwrap();
        assert_eq!(asked[0]["name"], "brain_episode_append");
        assert_eq!(asked[0]["arguments"]["content"], "", "nothing that could be stored");
        // A key that may write: only the empty content is complained about.
        let (endpoint, handle) = serve(vec![refused("Error: Invalid arguments:\n- content must be a non-empty string")]);
        assert_eq!(can_write(&mind(&endpoint), "cael").await, Some(true));
        handle.join().unwrap();
        // Anything else (the Mind is down, the key is refused outright): not known.
        let (endpoint, handle) = serve(vec![down()]);
        assert_eq!(can_write(&mind(&endpoint), "cael").await, None);
        handle.join().unwrap();
    }

    /// Another app's Mind on the same port: it answers, and it refuses our keys.
    fn not_ours() -> (u16, String) {
        (401, "{\"error\":\"unauthorized\"}".to_string())
    }

    #[tokio::test]
    async fn a_foreign_listener_on_the_minds_port_is_told_from_our_own_before_anything_moves() {
        let agents = vec!["cael".to_string(), "lio".to_string()];
        // Ours: every agent's key is accepted, one read each.
        let (endpoint, handle) = serve(vec![ok("{\"brains\":[]}"), ok("{\"brains\":[]}")]);
        assert!(preflight(&mind(&endpoint), &agents).await.is_empty());
        let asked = handle.join().unwrap();
        assert_eq!(asked.len(), 2);
        assert!(asked.iter().all(|p| p["name"] == "brain_stats"), "a read, never a write");

        // Not ours: the keys are refused. Said in plain words, with no CLI line.
        let (endpoint, handle) = serve(vec![not_ours(), not_ours()]);
        let refused = preflight(&mind(&endpoint), &agents).await;
        handle.join().unwrap();
        assert_eq!(refused.len(), 2);
        assert_eq!(refused[0].0, "cael");
        assert!(refused[1].1.contains("did not accept lio's key"));
        assert!(refused[1].1.contains("not this device's own Mind"));
        assert!(refused[1].1.contains(&endpoint));
        assert!(!refused[1].1.contains("token mint") && !refused[1].1.contains("xanima-server"));

        // And if a move is tried against it all the same, the first refusal ends it: nothing is
        // recorded as moved, and the entry is not blamed three times over.
        let dir = tempfile::tempdir().unwrap();
        let path = ledger_path(dir.path(), "lio");
        let entries = vec![
            entry("a", "one", "core", "2026-11-03T14:22:05Z"),
            entry("b", "two", "core", "2026-11-03T14:22:05Z"),
        ];
        let (endpoint, handle) = serve(vec![not_ours()]);
        let report = move_entries(&mind(&endpoint), "lio", &entries, &path, "sqlite", 50).await.unwrap();
        assert_eq!(handle.join().unwrap().len(), 1);
        assert_eq!((report.moved, report.remaining, report.tried_now), (0, 2, 1));
        assert!(report.stopped.as_deref().unwrap().contains("not this device's own Mind"));
        assert!(!report.done);
        assert!(load_ledger(&path).unwrap().moved.is_empty());
    }

    #[test]
    fn a_mind_that_had_to_move_is_found_through_its_url_file_and_nothing_else_is() {
        use caelza_memory::xanima::{DEFAULT_URL, live_url};
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("caelza-mind-url");
        // No file (a PC, a hub, a phone whose Mind sits on the default port): the configured URL.
        assert_eq!(live_url(DEFAULT_URL, &file), DEFAULT_URL);
        std::fs::write(&file, "http://127.0.0.1:41237\n").unwrap();
        assert_eq!(live_url(DEFAULT_URL, &file), "http://127.0.0.1:41237");
        // A URL the owner configured (another device's Mind) is never overridden.
        assert_eq!(live_url("http://192.168.1.20:18790", &file), "http://192.168.1.20:18790");
        // The file can only move the port on this device.
        for bad in ["http://evil.example:18790", "https://127.0.0.1:1", "http://127.0.0.1:", "http://127.0.0.1:99x", "http://127.0.0.1:1234/x", ""] {
            std::fs::write(&file, bad).unwrap();
            assert_eq!(live_url(DEFAULT_URL, &file), DEFAULT_URL, "{bad}");
        }
    }

    #[test]
    fn the_source_is_the_store_the_agent_was_on_before_the_mind() {
        let mut config = Config::default();
        config.memory.backend = "markdown".into();
        assert_eq!(source_backend(&config, &Ledger::default()), "markdown");
        // The Mind is already the backend and no move was recorded: the Runtime's default store.
        config.memory.backend = "xanima".into();
        assert_eq!(source_backend(&config, &Ledger::default()), DEFAULT_SOURCE);
        // What the ledger recorded when the move began wins over what the config says now.
        let ledger = Ledger { source_backend: "lucid".into(), ..Ledger::default() };
        assert_eq!(source_backend(&config, &ledger), "lucid");
        // Before the switch the Mind is reached on its loopback defaults.
        config.memory.backend = "sqlite".into();
        assert_eq!(mind_settings(&config).unwrap().url, caelza_memory::xanima::DEFAULT_URL);
    }

    #[test]
    fn the_ledger_names_entries_and_refuses_to_guess() {
        let mut e = entry("owner_name", "The owner is Hailey", "core", "2026-11-03T14:22:05Z");
        assert_eq!(ledger_key(&e), "owner_name");
        let before = fingerprint(&e);
        assert_eq!(before.len(), 64);
        e.namespace = "work".into();
        assert_eq!(ledger_key(&e), "work/owner_name");
        e.content.push('!');
        assert_ne!(fingerprint(&e), before);
        e.key = String::new();
        assert_eq!(ledger_key(&e), "work/#id-owner_name");

        let dir = tempfile::tempdir().unwrap();
        assert_eq!(ledger_path(dir.path(), "lio"), dir.path().join("mind-move").join("lio.json"));
        assert_eq!(ledger_path(dir.path(), "../x"), dir.path().join("mind-move").join("___x.json"));
        assert!(load_ledger(&ledger_path(dir.path(), "lio")).unwrap().moved.is_empty());
        let broken = ledger_path(dir.path(), "broken");
        std::fs::create_dir_all(broken.parent().unwrap()).unwrap();
        std::fs::write(&broken, "{\"moved\": 7}").unwrap();
        assert!(load_ledger(&broken).unwrap_err().contains("not a move ledger"));

        // The tags the service accepts: its own alphabet, 48 at most, something after the prefix.
        use caelza_memory::xanima::brain_tag;
        assert_eq!(brain_tag("", MARKER).as_deref(), Some(MARKER));
        assert_eq!(brain_tag("category:", "My Notes!").as_deref(), Some("category:My Notes-"));
        assert_eq!(brain_tag("at:", ""), None);
        assert_eq!(brain_tag("", "!"), None);
        assert_eq!(brain_tag("category:", &"x".repeat(80)).unwrap().len(), 48);

        assert!(is_read_only("xanima: brain_write: Error: forbidden - this token has no write scope"));
        assert!(!is_read_only("xanima: brain_write: Invalid arguments"));
        let totals = totals(&[
            AgentMove { found: 3, moved: 2, remaining: 1, ..AgentMove::default() },
            AgentMove { found: 2, done: true, read_only: true, ..AgentMove::default() },
        ]);
        assert_eq!(totals["found"], 5);
        assert_eq!(totals["moved"], 2);
        assert_eq!(totals["done"], false);
        assert_eq!(totals["marker"], MARKER);
    }
}
