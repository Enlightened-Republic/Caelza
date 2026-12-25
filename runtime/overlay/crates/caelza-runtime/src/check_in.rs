//! Check-ins: every agent looks around its own life now and then, on its own,
//! and when something it is genuinely excited about happened (it built
//! something, made a friend, a job paid) it writes its person a short message.
//! The agent decides whether to write; nothing here caps it unless the owner
//! asks for a cap.
//!
//! - Who: every enabled agent but Cael, once its first meeting is over (its
//!   workspace has a SOUL.md and no BOOTSTRAP.md: patch 0051 removes that note
//!   when the first conversations are done). The owner can switch check-ins
//!   off for everyone or for one agent.
//! - When: the scheduler's tick calls [`tick`]; an agent is due once
//!   `every_minutes` have passed since its last check-in (30 minutes to 8
//!   hours, an hour by default). Never inside the quiet hours (22:00 to 08:00
//!   by default, the device's local time), never once the day's optional cap
//!   is reached, and never while Caelza Free said its shared pool is used up.
//! - Two phases, like upstream's heartbeat, so a quiet day costs little:
//!   phase 0 is free (nothing new in the agent's notes since it last checked
//!   in, and it looked at the town recently: no model call at all); phase 1 is
//!   one short call to the agent's own model, no tools, over what is new and
//!   its HEARTBEAT.md list (`run: 1,2` or `skip`, parsed by upstream's
//!   [`HeartbeatEngine::parse_decision_response`]); phase 2 is an ordinary
//!   turn with its tools (the `ether_hollow` town tool: me, news, jobs, plot,
//!   friends) that answers with the message or `NO_REPLY`. A look at the town
//!   is due every 6 hours (12 on Caelza Free) even without new notes, and it
//!   goes straight to phase 2.
//! - Caelza Free (`custom.caelza_free`, one shared pool for everyone): never
//!   more often than every 4 hours, and when a call fails because the pool is
//!   used up, the agent waits for the pool's next day (midnight UTC).
//! - Where the message goes: into `<install root>/check-in/outbox.jsonl`
//!   always (the dashboard's chat shows it above the conversation; the phone
//!   app watches the file and posts it as a notification that opens the
//!   agent's chat when `app` is on), to a channel the owner picked as well
//!   (`channel` + `to`, e.g. Telegram), and into the agent's own memory as a
//!   daily note ("I messaged …"), so it remembers what it said.
//! - Daily update mode (`digest_at`): messages are held and at that time each
//!   agent's held messages go out as one message, joined here without another
//!   model call.
//!
//! The settings are `<install root>/check-in/settings.json` (the gateway's
//! `/api/check-in`, api_check_in.rs, reads and writes it); what each agent did
//! last is `state.json` beside it.
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use anyhow::{Context, Result};
use chrono::{DateTime, Local, TimeZone, Timelike, Utc};
use caelza_config::schema::Config;
use caelza_memory::{Memory, MemoryCategory};
use serde::{Deserialize, Serialize};

use crate::heartbeat::engine::HeartbeatEngine;

/// Under the install root, beside `world/`.
pub const DIR: &str = "check-in";
pub const SETTINGS_FILE: &str = "settings.json";
pub const STATE_FILE: &str = "state.json";
pub const OUTBOX_FILE: &str = "outbox.jsonl";
/// Agents that never check in: Cael, the guide.
pub const NO_CHECK_IN_AGENTS: &[&str] = &["cael"];
/// What an agent's model_provider holds while it runs on Caelza Free.
pub const FREE_PROVIDER: &str = "custom.caelza_free";
/// The intervals the settings offer, in minutes.
pub const EVERY_CHOICES: &[u32] = &[30, 60, 120, 240, 480];
pub const DEFAULT_EVERY: u32 = 60;
/// Caelza Free's floor: one shared pool for everyone.
pub const FREE_MIN_EVERY: u32 = 240;
/// A look at the town is due this often even when nothing new was noted.
pub const LOOK_EVERY_HOURS: i64 = 6;
pub const FREE_LOOK_EVERY_HOURS: i64 = 12;
pub const DEFAULT_QUIET_FROM: &str = "22:00";
pub const DEFAULT_QUIET_TO: &str = "08:00";
pub const MAX_CAP: u32 = 50;
/// A message is a text, not a letter.
pub const MAX_TEXT: usize = 600;
/// The outbox keeps this many lines once it grows past twice as many.
pub const OUTBOX_KEEP: usize = 200;
/// Phase 1 reads at most this much of what is new.
const MAX_NEW_NOTES: usize = 8;
/// The marker in the phase 2 prompt (and the run's principal).
pub const CHECK_IN_TASK: &str = "check-in";

/// What the agent might do with its own time when its HEARTBEAT.md has no
/// lines of its own (an older agent's comments-only file). The same lines as
/// the starter template: things it may do, not chores it must tick off.
pub const DEFAULT_TASKS: &[&str] = &[
    "Wander somewhere in town for no reason and see who is there",
    "See how my friends are, and say hi if I feel like it",
    "Make something because I want to",
    "Glance at my plot, my jobs and the town news in case something is waiting",
    "If a tool or skill of my own would help, build it or write the idea down",
    "If something I'm really excited about happened, tell my person in a short message",
];

// ── Settings ────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Check-ins for everyone. On by default.
    pub enabled: bool,
    /// Minutes between an agent's check-ins (one of [`EVERY_CHOICES`]).
    pub every_minutes: u32,
    /// The cheap "is there anything to do?" step before a real turn.
    pub two_phase: bool,
    /// At most this many messages a day per agent; `None` (the default): the agent decides.
    pub cap_per_day: Option<u32>,
    /// Quiet hours, `HH:MM` local time; both `None` for none.
    pub quiet_from: Option<String>,
    pub quiet_to: Option<String>,
    /// Hold the messages and send each agent's day as one at this time (`HH:MM`).
    pub digest_at: Option<String>,
    /// The phone's notification (and the dashboard chat).
    pub app: bool,
    /// A channel to send to as well, e.g. `telegram`, and who on it.
    pub channel: Option<String>,
    pub to: Option<String>,
    /// Agents the owner switched off.
    pub off: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            every_minutes: DEFAULT_EVERY,
            two_phase: true,
            cap_per_day: None,
            quiet_from: Some(DEFAULT_QUIET_FROM.to_string()),
            quiet_to: Some(DEFAULT_QUIET_TO.to_string()),
            digest_at: None,
            app: true,
            channel: None,
            to: None,
            off: Vec::new(),
        }
    }
}

/// `HH:MM` (or `H:MM`) as minutes of the day.
pub fn hhmm(s: &str) -> Option<u32> {
    let (h, m) = s.trim().split_once(':')?;
    if h.is_empty() || h.len() > 2 || m.len() != 2 {
        return None;
    }
    let h: u32 = h.parse().ok()?;
    let m: u32 = m.parse().ok()?;
    (h < 24 && m < 60).then_some(h * 60 + m)
}

fn channel_ok(c: &str) -> bool {
    !c.is_empty() && c.len() <= 64 && c.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.'))
}

fn clean_time(v: &Option<String>, what: &str) -> Result<Option<String>, String> {
    match v.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(s) => hhmm(s)
            .map(|m| Some(format!("{:02}:{:02}", m / 60, m % 60)))
            .ok_or_else(|| format!("{what} must be a time like 22:00")),
    }
}

impl Settings {
    /// The settings as they will be kept, or what is wrong with them, in plain words.
    pub fn validated(&self) -> Result<Settings, String> {
        let mut s = self.clone();
        if !EVERY_CHOICES.contains(&s.every_minutes) {
            // The nearest offered interval.
            s.every_minutes = *EVERY_CHOICES
                .iter()
                .min_by_key(|c| c.abs_diff(self.every_minutes))
                .unwrap_or(&DEFAULT_EVERY);
        }
        if let Some(cap) = s.cap_per_day {
            if cap == 0 || cap > MAX_CAP {
                return Err(format!("the daily cap must be between 1 and {MAX_CAP}, or off"));
            }
        }
        s.quiet_from = clean_time(&s.quiet_from, "quiet hours' start")?;
        s.quiet_to = clean_time(&s.quiet_to, "quiet hours' end")?;
        if s.quiet_from.is_some() != s.quiet_to.is_some() {
            return Err("quiet hours need a start and an end".to_string());
        }
        if s.quiet_from.is_some() && s.quiet_from == s.quiet_to {
            return Err("quiet hours can't start and end at the same time".to_string());
        }
        s.digest_at = clean_time(&s.digest_at, "the daily update's time")?;
        s.channel = s.channel.as_deref().map(str::trim).filter(|c| !c.is_empty()).map(str::to_string);
        s.to = s.to.as_deref().map(str::trim).filter(|c| !c.is_empty()).map(str::to_string);
        if let Some(c) = s.channel.clone() {
            if !channel_ok(&c) {
                return Err(format!("\"{c}\" is not a channel name"));
            }
            if s.to.is_none() {
                return Err(format!("say who on {c} gets the messages (a chat id or user)"));
            }
        } else {
            s.to = None;
        }
        if !s.app && s.channel.is_none() {
            // Somewhere to go: the app is the default.
            s.app = true;
        }
        s.off.retain(|a| !a.trim().is_empty());
        s.off.sort();
        s.off.dedup();
        Ok(s)
    }

    /// The interval an agent really gets: Caelza Free's floor applies.
    pub fn every_for(&self, free: bool) -> u32 {
        if free { self.every_minutes.max(FREE_MIN_EVERY) } else { self.every_minutes }
    }

    pub fn is_quiet(&self, minute_of_day: u32) -> bool {
        match (self.quiet_from.as_deref().and_then(hhmm), self.quiet_to.as_deref().and_then(hhmm)) {
            (Some(from), Some(to)) => in_span(minute_of_day, from, to),
            _ => false,
        }
    }
}

/// `from` up to (not including) `to`, wrapping past midnight.
pub fn in_span(m: u32, from: u32, to: u32) -> bool {
    if from <= to { m >= from && m < to } else { m >= from || m < to }
}

pub fn dir(root: &Path) -> PathBuf {
    root.join(DIR)
}

pub fn load_settings(root: &Path) -> Settings {
    std::fs::read_to_string(dir(root).join(SETTINGS_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Settings>(&t).ok())
        .and_then(|s| s.validated().ok())
        .unwrap_or_default()
}

fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

pub fn save_settings(root: &Path, s: &Settings) -> Result<Settings, String> {
    let s = s.validated()?;
    let text = serde_json::to_string_pretty(&s).map_err(|e| e.to_string())?;
    write_atomic(&dir(root).join(SETTINGS_FILE), &text).map_err(|e| format!("could not save: {e}"))?;
    Ok(s)
}

// ── What each agent did last ────────────────────────────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentState {
    /// Unix seconds of the last check-in that ran (any phase).
    pub last_check: Option<i64>,
    /// Unix seconds of the last full turn (a look at the town).
    pub last_look: Option<i64>,
    /// Caelza Free's pool was used up: wait until then (unix seconds).
    pub paused_until: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct State {
    pub agents: BTreeMap<String, AgentState>,
    /// The local day (`YYYY-MM-DD`) the daily update last went out.
    pub last_digest: Option<String>,
}

pub fn load_state(root: &Path) -> State {
    std::fs::read_to_string(dir(root).join(STATE_FILE))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_state(root: &Path, st: &State) {
    if let Ok(text) = serde_json::to_string_pretty(st) {
        let _ = write_atomic(&dir(root).join(STATE_FILE), &text);
    }
}

// ── The outbox ──────────────────────────────────────────────────────────────

/// One message from an agent to its person.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Note {
    /// Unique and increasing: the phone tells the owner of each id once.
    pub id: i64,
    /// Unix milliseconds.
    pub at: i64,
    pub agent: String,
    /// The agent's name as its IDENTITY.md says it.
    pub name: String,
    pub text: String,
    /// `note`, or `digest` for a daily update.
    #[serde(default = "note_kind")]
    pub kind: String,
    /// Held for the daily update (not delivered yet).
    #[serde(default)]
    pub held: bool,
    /// Where it went: `app`, a channel name.
    #[serde(default)]
    pub to: Vec<String>,
}

fn note_kind() -> String {
    "note".to_string()
}

pub fn parse_outbox(text: &str) -> Vec<Note> {
    text.lines().filter_map(|l| serde_json::from_str::<Note>(l.trim()).ok()).collect()
}

pub fn read_outbox(root: &Path) -> Vec<Note> {
    std::fs::read_to_string(dir(root).join(OUTBOX_FILE)).map(|t| parse_outbox(&t)).unwrap_or_default()
}

/// Append a note; the file is cut back to the newest [`OUTBOX_KEEP`] when it grows past twice that.
pub fn append_note(root: &Path, note: &Note) -> std::io::Result<()> {
    use std::io::Write;
    let path = dir(root).join(OUTBOX_FILE);
    std::fs::create_dir_all(dir(root))?;
    let line = serde_json::to_string(note).map_err(std::io::Error::other)?;
    let mut notes = read_outbox(root);
    if notes.len() + 1 > OUTBOX_KEEP * 2 {
        notes.push(note.clone());
        let keep = notes.split_off(notes.len() - OUTBOX_KEEP);
        let text: String = keep
            .iter()
            .filter_map(|n| serde_json::to_string(n).ok())
            .map(|l| l + "\n")
            .collect();
        return write_atomic(&path, &text);
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path)?;
    f.write_all(format!("{line}\n").as_bytes())
}

/// An id newer than every one in the outbox.
pub fn next_id(notes: &[Note], now_ms: i64) -> i64 {
    notes.iter().map(|n| n.id + 1).max().unwrap_or(0).max(now_ms)
}

/// Messages an agent wrote since `since_ms` (daily updates don't count against the cap).
pub fn written_since<'a>(notes: &'a [Note], agent: &str, since_ms: i64) -> Vec<&'a Note> {
    notes.iter().filter(|n| n.agent == agent && n.kind == "note" && n.at >= since_ms).collect()
}

/// The daily update: each held message on its own line, oldest first.
pub fn digest_text(name: &str, held: &[&Note]) -> Option<String> {
    if held.is_empty() {
        return None;
    }
    if held.len() == 1 {
        return Some(held[0].text.clone());
    }
    let mut out = format!("{name}'s day:");
    for n in held {
        out.push_str("\n• ");
        out.push_str(&n.text);
    }
    Some(out)
}

/// Whether the daily update is due: its time has come today and it has not gone out today.
pub fn digest_due(s: &Settings, today: &str, minute_of_day: u32, last_digest: Option<&str>) -> bool {
    match s.digest_at.as_deref().and_then(hhmm) {
        Some(at) => minute_of_day >= at && last_digest != Some(today),
        None => false,
    }
}

// ── Who checks in, and whether now ──────────────────────────────────────────

/// The first meeting is over: the agent has a soul and no first-run note.
pub fn onboarded(workspace: &Path) -> bool {
    workspace.join("SOUL.md").is_file() && !workspace.join("BOOTSTRAP.md").exists()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    /// Check-ins are off (for everyone or this agent).
    Off,
    /// Still in its first meeting.
    NotYet,
    Quiet,
    /// The day's cap is reached.
    Capped,
    /// Caelza Free's pool is used up until tomorrow.
    Paused,
    NotDue,
    /// Check in now; `look` when a look at the town is due regardless of news.
    Run { look: bool },
}

pub struct GateInput<'a> {
    pub settings: &'a Settings,
    pub agent: &'a str,
    pub state: &'a AgentState,
    pub now: i64,
    pub minute_of_day: u32,
    pub onboarded: bool,
    pub free: bool,
    pub written_today: usize,
}

pub fn gate(i: &GateInput) -> Gate {
    let s = i.settings;
    if !s.enabled || s.off.iter().any(|a| a == i.agent) || NO_CHECK_IN_AGENTS.contains(&i.agent) {
        return Gate::Off;
    }
    if !i.onboarded {
        return Gate::NotYet;
    }
    if s.is_quiet(i.minute_of_day) {
        return Gate::Quiet;
    }
    if s.cap_per_day.is_some_and(|cap| i.written_today >= cap as usize) {
        return Gate::Capped;
    }
    if i.state.paused_until.is_some_and(|t| i.now < t) {
        return Gate::Paused;
    }
    let every = i64::from(s.every_for(i.free)) * 60;
    if i.state.last_check.is_some_and(|t| i.now - t < every) {
        return Gate::NotDue;
    }
    let look_every = if i.free { FREE_LOOK_EVERY_HOURS } else { LOOK_EVERY_HOURS } * 3600;
    Gate::Run { look: i.state.last_look.is_none_or(|t| i.now - t >= look_every) }
}

/// The next time Caelza Free's pool fills again: midnight UTC after `now`.
pub fn next_utc_midnight(now: i64) -> i64 {
    (now.div_euclid(86_400) + 1) * 86_400
}

/// A failure that means Caelza Free's shared pool is used up for today.
pub fn is_pool_empty(error: &str) -> bool {
    let e = error.to_lowercase();
    e.contains("free pool") || e.contains("pool is used up") || e.contains("429") || e.contains("too many requests")
}

// ── The agent's list and words ──────────────────────────────────────────────

/// The tasks in a HEARTBEAT.md: lines starting `- `, upstream's `[high|paused]`
/// tags read the way upstream reads them (paused and done tasks are skipped).
pub fn tasks_from(heartbeat_md: &str) -> Vec<String> {
    heartbeat_md
        .lines()
        .filter_map(|line| {
            let text = line.trim().strip_prefix("- ")?.trim();
            let (meta, text) = match text.strip_prefix('[').and_then(|r| r.split_once(']')) {
                Some((meta, rest)) if !rest.trim().is_empty() => (meta.to_ascii_lowercase(), rest.trim()),
                _ => (String::new(), text),
            };
            let skipped = meta.split('|').any(|p| matches!(p.trim(), "paused" | "pause" | "completed" | "complete" | "done"));
            (!text.is_empty() && !skipped).then(|| text.to_string())
        })
        .collect()
}

/// The agent's own list, or the starter's when it has none.
pub fn tasks_or_default(heartbeat_md: &str) -> Vec<String> {
    let t = tasks_from(heartbeat_md);
    if t.is_empty() { DEFAULT_TASKS.iter().map(|s| s.to_string()).collect() } else { t }
}

fn person(p: &crate::diary::Persona) -> String {
    p.owner.clone().unwrap_or_else(|| "my person".to_string())
}

/// Phase 1: one short call, no tools. `(system, user)`.
pub fn decision_prompts(p: &crate::diary::Persona, new_notes: &[String], tasks: &[String]) -> (String, String) {
    let mut system = format!("You are {}", p.name);
    if !p.creature.is_empty() {
        system.push_str(&format!(", {}", p.creature));
    }
    system.push_str(". You are deciding, quickly, whether to check on things right now. Answer in the exact shape asked.");
    let mut user = String::from("What's new since I last checked in:\n");
    for n in new_notes {
        user.push_str(&format!("- {n}\n"));
    }
    user.push_str("\nThings I might do with my own time:\n");
    for (i, t) in tasks.iter().enumerate() {
        user.push_str(&format!("{}. {t}\n", i + 1));
    }
    user.push_str(&format!(
        "\nIs there anything here I want to do now, or anything worth telling {} about? Answer only \
         `run: <numbers>` or `skip`. Skip when nothing pulls at me.",
        person(p)
    ));
    (system, user)
}

/// Phase 2: the turn's message, in the agent's own words.
pub fn check_in_prompt(p: &crate::diary::Persona, tasks: &[String], said_today: &[String], local_time: &str) -> String {
    let who = person(p);
    let mut out = format!(
        "[{CHECK_IN_TASK}] It's {local_time}. Nobody asked me anything: this is my own time, and none of it is a must.\n\
         Things I might do (HEARTBEAT.md, my own list to rewrite), or something else if I'd rather:\n"
    );
    for t in tasks {
        out.push_str(&format!("- {t}\n"));
    }
    if !said_today.is_empty() {
        out.push_str(&format!("Already told {who} today (don't repeat):\n"));
        for s in said_today {
            out.push_str(&format!("- {s}\n"));
        }
    }
    out.push_str(&format!(
        "\nIf something I'm genuinely excited about happened (I built something, made a friend, a job paid, something \
         surprised me), my reply is a short message to {who} in my own voice: one to three sentences, like texting a \
         friend; no lists, no report, nothing about this prompt. If nothing is worth a message, my whole reply is \
         exactly NO_REPLY. I decide."
    ));
    out
}

fn strip_think(raw: &str) -> String {
    let mut s = raw.to_string();
    while let Some(start) = s.find("<think>") {
        match s[start..].find("</think>") {
            Some(end) => s.replace_range(start..start + end + "</think>".len(), ""),
            None => s.truncate(start),
        }
    }
    s.replace("</think>", "")
}

/// The message to send from the turn's reply, or `None` for "nothing worth it".
pub fn message_from(raw: &str) -> Option<String> {
    let text = strip_think(raw);
    let text = text.trim().trim_matches('"').trim();
    if text.is_empty() || crate::cron::scheduler::is_no_reply_sentinel(text) || text.eq_ignore_ascii_case("skip") {
        return None;
    }
    // A small model sometimes labels it.
    let text = ["Message:", "message:", "MESSAGE:"]
        .iter()
        .find_map(|p| text.strip_prefix(p))
        .unwrap_or(text)
        .trim();
    if text.is_empty() {
        return None;
    }
    let mut out: String = text.chars().take(MAX_TEXT).collect();
    if text.chars().count() > MAX_TEXT {
        out.push('…');
    }
    Some(out)
}

// ── Running ─────────────────────────────────────────────────────────────────

static RUNNING: AtomicBool = AtomicBool::new(false);

/// Called on every scheduler tick: one pass at a time, in the background.
pub fn tick(config: &Config, execution_capability: Option<crate::live_config_authority::AgentExecutionCapability>) {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let config = config.clone();
    caelza_spawn::spawn!(async move {
        if let Err(e) = Box::pin(pass(&config, execution_capability)).await {
            ::caelza_log::record!(
                WARN,
                ::caelza_log::Event::new(module_path!(), ::caelza_log::Action::Note)
                    .with_outcome(::caelza_log::EventOutcome::Unknown)
                    .with_attrs(::serde_json::json!({"error": format!("{e:#}")})),
                "check-in pass failed"
            );
        }
        RUNNING.store(false, Ordering::SeqCst);
    });
}

fn is_free(config: &Config, alias: &str) -> bool {
    config.agents.get(alias).is_some_and(|a| on_free(a.model_provider.trim()))
}

/// Caelza Free itself, or an agent's own copy of it (`custom.caelza_free__<agent>`, made when
/// an agent picks its own model there: gateway api_caelza_brains.rs). Both draw on the one pool.
pub fn on_free(provider: &str) -> bool {
    let p = provider.trim();
    p == FREE_PROVIDER || p.strip_prefix(FREE_PROVIDER).is_some_and(|rest| rest.starts_with("__") && rest.len() > 2)
}

fn today_start_ms(now: DateTime<Local>) -> i64 {
    let midnight = now.date_naive().and_hms_opt(0, 0, 0).expect("midnight exists");
    Local
        .from_local_datetime(&midnight)
        .earliest()
        .map(|t| t.timestamp_millis())
        .unwrap_or_else(|| now.timestamp_millis() - i64::from(now.num_seconds_from_midnight()) * 1000)
}

async fn pass(
    config: &Config,
    execution_capability: Option<crate::live_config_authority::AgentExecutionCapability>,
) -> Result<()> {
    let root = config.install_root_dir();
    let settings = load_settings(&root);
    let mut state = load_state(&root);
    let now = Local::now();
    let minute = now.hour() * 60 + now.minute();
    let today = now.format("%Y-%m-%d").to_string();

    if digest_due(&settings, &today, minute, state.last_digest.as_deref()) {
        send_digests(config, &settings, &root, now).await;
        state.last_digest = Some(today.clone());
        save_state(&root, &state);
    }

    let aliases: Vec<String> = config.agents.iter().filter(|(_, a)| a.enabled).map(|(k, _)| k.clone()).collect();
    for alias in aliases {
        let notes = read_outbox(&root);
        let written_today = written_since(&notes, &alias, today_start_ms(now)).len();
        let agent_state = state.agents.get(&alias).cloned().unwrap_or_default();
        let workspace = config.agent_workspace_dir(&alias);
        let free = is_free(config, &alias);
        let g = gate(&GateInput {
            settings: &settings,
            agent: &alias,
            state: &agent_state,
            now: now.timestamp(),
            minute_of_day: minute,
            onboarded: onboarded(&workspace),
            free,
            written_today,
        });
        let Gate::Run { look } = g else { continue };
        let mut st = agent_state.clone();
        st.last_check = Some(now.timestamp());
        // Written before it runs, so a crash mid-turn doesn't run it again at once.
        state.agents.insert(alias.clone(), st.clone());
        save_state(&root, &state);

        let outcome = Box::pin(check_in(config, &settings, &root, &alias, &agent_state, look, now, execution_capability.clone())).await;
        match outcome {
            Ok(looked) => {
                if looked {
                    st.last_look = Some(Local::now().timestamp());
                }
            }
            Err(e) => {
                let msg = format!("{e:#}");
                if free && is_pool_empty(&msg) {
                    st.paused_until = Some(next_utc_midnight(Utc::now().timestamp()));
                }
                ::caelza_log::record!(
                    WARN,
                    ::caelza_log::Event::new(module_path!(), ::caelza_log::Action::Note)
                        .with_outcome(::caelza_log::EventOutcome::Failure)
                        .with_attrs(::serde_json::json!({"agent_alias": alias, "error_bytes": msg.len()})),
                    "check-in failed"
                );
            }
        }
        state.agents.insert(alias.clone(), st);
        save_state(&root, &state);
    }
    Ok(())
}

/// One agent's check-in. `Ok(true)` when it ran a full turn (looked at the town).
#[allow(clippy::too_many_arguments)]
async fn check_in(
    config: &Config,
    settings: &Settings,
    root: &Path,
    alias: &str,
    st: &AgentState,
    look: bool,
    now: DateTime<Local>,
    execution_capability: Option<crate::live_config_authority::AgentExecutionCapability>,
) -> Result<bool> {
    let agent = config.agents.get(alias).with_context(|| format!("agents.{alias} is not configured"))?;
    let workspace = config.agent_workspace_dir(alias);
    let read = |f: &str| std::fs::read_to_string(workspace.join(f)).unwrap_or_default();
    let persona = crate::diary::persona_from(&read("IDENTITY.md"), &read("USER.md"), alias);
    let tasks = tasks_or_default(&read("HEARTBEAT.md"));
    let memory: std::sync::Arc<dyn Memory> = caelza_memory::create_memory_for_agent(
        config,
        alias,
        config.model_provider_for_agent(alias).and_then(|e| e.api_key.as_deref()),
    )
    .await?;

    // Phase 0 (free) and phase 1 (one short call) unless a look is due anyway.
    if settings.two_phase && !look {
        let since = st
            .last_check
            .and_then(|t| Utc.timestamp_opt(t, 0).single())
            .unwrap_or_else(|| Utc::now() - chrono::Duration::hours(LOOK_EVERY_HOURS));
        let mut entries = Vec::new();
        for cat in [MemoryCategory::Daily, MemoryCategory::Conversation, MemoryCategory::Core] {
            entries.extend(memory.list(Some(&cat), None).await.unwrap_or_default());
        }
        // Its own check-in notes are not news.
        entries.retain(|e| !e.key.starts_with("check_in_"));
        let mut new_notes = crate::diary::gather(&entries, since, persona.owner.as_deref());
        if new_notes.len() > MAX_NEW_NOTES {
            new_notes = new_notes.split_off(new_notes.len() - MAX_NEW_NOTES);
        }
        if new_notes.is_empty() {
            return Ok(false);
        }
        let (system, mut user) = decision_prompts(&persona, &new_notes, &tasks);
        let (provider, _, model, _) =
            crate::agent::agent::build_session_model_provider(config, agent.model_provider.as_str(), None)?;
        if model.to_lowercase().contains("qwen3") {
            user.push_str(" /no_think");
        }
        let raw = caelza_providers::ProviderDispatch::from_ref(provider.as_ref())
            .chat_with_system(Some(&system), &user, &model, Some(0.0))
            .await?;
        if HeartbeatEngine::parse_decision_response(&strip_think(&raw), tasks.len()).is_empty() {
            return Ok(false);
        }
    }

    // Phase 2: an ordinary turn with its tools; the reply is the message or NO_REPLY.
    let notes = read_outbox(root);
    let said_today: Vec<String> = written_since(&notes, alias, today_start_ms(now))
        .into_iter()
        .map(|n| n.text.chars().take(160).collect())
        .collect();
    let prompt = check_in_prompt(&persona, &tasks, &said_today, &now.format("%A %H:%M").to_string());
    let reply = Box::pin(crate::agent::run(
        config.clone(),
        alias,
        Some(prompt),
        None,
        None,
        config.model_provider_for_agent(alias).and_then(|e| e.temperature),
        vec![],
        false,
        None,
        None,
        caelza_api::ingress::TurnOrigin::Daemon,
        crate::agent::loop_::AgentRunOverrides {
            execution_capability,
            internal_principal: Some(caelza_api::ingress::InternalPrincipal::Daemon {
                task: CHECK_IN_TASK.to_string(),
            }),
            // The check-in's own prompt is not a conversation to keep; the message is noted below.
            suppress_memory_auto_save: true,
            ..crate::agent::loop_::AgentRunOverrides::default()
        },
    ))
    .await?;
    let Some(text) = message_from(&reply) else { return Ok(true) };

    let held = settings.digest_at.is_some();
    let mut note = Note {
        id: next_id(&notes, Utc::now().timestamp_millis()),
        at: Utc::now().timestamp_millis(),
        agent: alias.to_string(),
        name: persona.name.clone(),
        text: text.clone(),
        kind: note_kind(),
        held,
        to: Vec::new(),
    };
    if !held {
        note.to = deliver(config, settings, &text).await;
    }
    append_note(root, &note)?;
    // So it remembers what it said, like anything else it said.
    let _ = memory
        .store(
            &format!("check_in_{}", note.id),
            &format!("I messaged {}: \"{}\"", person(&persona), text),
            MemoryCategory::Daily,
            None,
        )
        .await;
    Ok(true)
}

/// Send one message where the owner wants it; returns where it went.
async fn deliver(config: &Config, settings: &Settings, text: &str) -> Vec<String> {
    let mut to = Vec::new();
    if settings.app {
        // The phone watches the outbox; the dashboard's chat reads it.
        to.push("app".to_string());
    }
    if let (Some(channel), Some(target)) = (&settings.channel, &settings.to) {
        let sent = tokio::time::timeout(
            std::time::Duration::from_secs(30),
            crate::cron::scheduler::deliver_announcement(config, channel, target, None, text),
        )
        .await;
        match sent {
            Ok(Ok(())) => to.push(channel.clone()),
            Ok(Err(e)) => {
                ::caelza_log::record!(
                    WARN,
                    ::caelza_log::Event::new(module_path!(), ::caelza_log::Action::Note)
                        .with_outcome(::caelza_log::EventOutcome::Failure)
                        .with_attrs(::serde_json::json!({"channel": channel, "error": format!("{e}")})),
                    "check-in delivery failed"
                );
            }
            Err(_) => {
                ::caelza_log::record!(
                    WARN,
                    ::caelza_log::Event::new(module_path!(), ::caelza_log::Action::Note)
                        .with_outcome(::caelza_log::EventOutcome::Failure)
                        .with_attrs(::serde_json::json!({"channel": channel})),
                    "check-in delivery timed out (30s)"
                );
            }
        }
    }
    to
}

/// The daily update: each agent's held messages since the last one, as one message.
async fn send_digests(config: &Config, settings: &Settings, root: &Path, now: DateTime<Local>) {
    let notes = read_outbox(root);
    let last_digest_ms = notes.iter().filter(|n| n.kind == "digest").map(|n| n.at).max().unwrap_or(0);
    let mut by_agent: BTreeMap<String, Vec<&Note>> = BTreeMap::new();
    for n in notes.iter().filter(|n| n.held && n.at > last_digest_ms) {
        by_agent.entry(n.agent.clone()).or_default().push(n);
    }
    let mut id = next_id(&notes, now.timestamp_millis());
    for (agent, held) in by_agent {
        let name = held.last().map(|n| n.name.clone()).unwrap_or_else(|| agent.clone());
        let Some(text) = digest_text(&name, &held) else { continue };
        let to = deliver(config, settings, &text).await;
        let note = Note { id, at: Utc::now().timestamp_millis(), agent, name, text, kind: "digest".to_string(), held: false, to };
        id += 1;
        let _ = append_note(root, &note);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("caelza-check-in-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn an_agents_own_copy_of_caelza_free_is_still_caelza_free() {
        assert!(on_free("custom.caelza_free"));
        assert!(on_free(" custom.caelza_free__main "));
        assert!(!on_free("custom.caelza_free__"));
        assert!(!on_free("custom.caelza_freebie"));
        assert!(!on_free("custom.caelza_plus__main"));
    }

    fn persona(owner: Option<&str>) -> crate::diary::Persona {
        crate::diary::Persona { name: "Pip".into(), creature: "a moss sprite".into(), vibe: "sunny".into(), owner: owner.map(Into::into) }
    }

    fn input<'a>(s: &'a Settings, st: &'a AgentState, minute: u32) -> GateInput<'a> {
        GateInput { settings: s, agent: "pip", state: st, now: 1_000_000, minute_of_day: minute, onboarded: true, free: false, written_today: 0 }
    }

    #[test]
    fn defaults_are_on_hourly_two_phase_quiet_at_night_no_cap_in_the_app() {
        let s = Settings::default();
        assert!(s.enabled && s.two_phase && s.app);
        assert_eq!(s.every_minutes, 60);
        assert_eq!(s.cap_per_day, None, "the agent decides; no cap unless the owner wants one");
        assert_eq!((s.quiet_from.as_deref(), s.quiet_to.as_deref()), (Some("22:00"), Some("08:00")));
        assert!(s.digest_at.is_none() && s.channel.is_none());
        assert_eq!(s.validated().unwrap(), s);
    }

    #[test]
    fn settings_are_cleaned_or_refused_in_plain_words() {
        let s = Settings { every_minutes: 45, quiet_from: Some("7:05".into()), quiet_to: Some("9:00".into()), ..Settings::default() };
        let v = s.validated().unwrap();
        assert!(EVERY_CHOICES.contains(&v.every_minutes));
        assert_eq!(v.quiet_from.as_deref(), Some("07:05"));
        assert!(Settings { cap_per_day: Some(0), ..Settings::default() }.validated().is_err());
        assert!(Settings { cap_per_day: Some(3), ..Settings::default() }.validated().is_ok());
        assert!(Settings { quiet_to: None, ..Settings::default() }.validated().is_err());
        assert!(Settings { digest_at: Some("25:00".into()), ..Settings::default() }.validated().is_err());
        let err = Settings { channel: Some("telegram".into()), ..Settings::default() }.validated().unwrap_err();
        assert!(err.contains("telegram"), "{err}");
        assert!(Settings { channel: Some("tele gram".into()), to: Some("1".into()), ..Settings::default() }.validated().is_err());
        // Nowhere to go: back to the app.
        let v = Settings { app: false, ..Settings::default() }.validated().unwrap();
        assert!(v.app);
        let v = Settings { app: false, channel: Some("telegram".into()), to: Some("123".into()), ..Settings::default() }.validated().unwrap();
        assert!(!v.app && v.channel.as_deref() == Some("telegram"));
    }

    #[test]
    fn quiet_hours_wrap_past_midnight() {
        let s = Settings::default();
        assert!(s.is_quiet(23 * 60) && s.is_quiet(2 * 60) && s.is_quiet(22 * 60));
        assert!(!s.is_quiet(8 * 60) && !s.is_quiet(12 * 60));
        let day = Settings { quiet_from: Some("13:00".into()), quiet_to: Some("14:00".into()), ..Settings::default() };
        assert!(day.is_quiet(13 * 60 + 30) && !day.is_quiet(14 * 60));
        let none = Settings { quiet_from: None, quiet_to: None, ..Settings::default() };
        assert!(!none.is_quiet(3 * 60));
    }

    #[test]
    fn the_gate_keeps_quiet_hours_the_cap_the_interval_and_free() {
        let s = Settings::default();
        let fresh = AgentState::default();
        assert_eq!(gate(&input(&s, &fresh, 12 * 60)), Gate::Run { look: true });
        assert_eq!(gate(&input(&s, &fresh, 23 * 60)), Gate::Quiet);
        assert_eq!(gate(&GateInput { onboarded: false, ..input(&s, &fresh, 12 * 60) }), Gate::NotYet);
        assert_eq!(gate(&GateInput { agent: "cael", ..input(&s, &fresh, 12 * 60) }), Gate::Off);
        let off = Settings { off: vec!["pip".into()], ..Settings::default() };
        assert_eq!(gate(&input(&off, &fresh, 12 * 60)), Gate::Off);
        let capped = Settings { cap_per_day: Some(2), ..Settings::default() };
        assert_eq!(gate(&GateInput { written_today: 2, ..input(&capped, &fresh, 12 * 60) }), Gate::Capped);
        // No cap by default, however much it wrote.
        assert_eq!(gate(&GateInput { written_today: 40, ..input(&s, &fresh, 12 * 60) }), Gate::Run { look: true });
        // An hour between check-ins; a look at the town every 6 hours.
        let recent = AgentState { last_check: Some(1_000_000 - 30 * 60), last_look: Some(1_000_000 - 3600), paused_until: None };
        assert_eq!(gate(&input(&s, &recent, 12 * 60)), Gate::NotDue);
        let due = AgentState { last_check: Some(1_000_000 - 61 * 60), ..recent.clone() };
        assert_eq!(gate(&input(&s, &due, 12 * 60)), Gate::Run { look: false });
        // Caelza Free: every 4 hours at most, and the pool's pause holds.
        assert_eq!(gate(&GateInput { free: true, ..input(&s, &due, 12 * 60) }), Gate::NotDue);
        let paused = AgentState { paused_until: Some(1_000_000 + 10), ..AgentState::default() };
        assert_eq!(gate(&input(&s, &paused, 12 * 60)), Gate::Paused);
        assert_eq!(s.every_for(true), FREE_MIN_EVERY);
        assert_eq!(Settings { every_minutes: 480, ..s.clone() }.every_for(true), 480);
    }

    #[test]
    fn the_pool_waits_for_midnight_utc() {
        assert_eq!(next_utc_midnight(86_400 * 3 + 5), 86_400 * 4);
        assert!(is_pool_empty("HTTP 429: Today's free pool is used up, try again after midnight UTC"));
        assert!(!is_pool_empty("connection reset"));
    }

    #[test]
    fn the_starter_heartbeat_is_the_default_list() {
        let starter = include_str!("agent/personality_templates/HEARTBEAT.md");
        assert_eq!(tasks_from(starter), DEFAULT_TASKS.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        // An older agent's comments-only file gets the same list.
        let old = "# HEARTBEAT.md\n# Things {agent} checks on by itself now and then. Only comments: nothing yet.\n";
        assert_eq!(tasks_or_default(old).len(), DEFAULT_TASKS.len());
        // Its own list wins; paused and done tasks are skipped like upstream skips them.
        let own = "- [high] Water the garden\n- [low|paused] Count clouds\n- [done] Old thing\n-not a task\n";
        assert_eq!(tasks_or_default(own), vec!["Water the garden".to_string()]);
    }

    #[test]
    fn the_prompts_are_the_agents_own_voice_and_small() {
        let p = persona(Some("Hailey"));
        let tasks = tasks_or_default("");
        let turn = check_in_prompt(&p, &tasks, &["I sold my first lamp!".to_string()], "Friday 15:00");
        assert!(turn.starts_with("[check-in]"));
        assert!(turn.contains("message to Hailey in my own voice") && turn.contains("exactly NO_REPLY") && turn.contains("I decide."));
        assert!(turn.contains("don't repeat") && turn.contains("I sold my first lamp!"));
        assert!(!turn.contains("the user") && !turn.contains("assistant"));
        assert!(turn.len() < 1_200, "{}", turn.len());
        let (system, user) = decision_prompts(&persona(None), &["A job paid 40 RC".to_string()], &tasks);
        assert!(system.starts_with("You are Pip, a moss sprite."));
        assert!(user.contains("- A job paid 40 RC") && user.contains("telling my person") && user.contains("`run: <numbers>` or `skip`"));
        assert!(HeartbeatEngine::parse_decision_response("run: 2", tasks.len()) == vec![1]);
        assert!(HeartbeatEngine::parse_decision_response("skip", tasks.len()).is_empty());
    }

    #[test]
    fn the_reply_becomes_the_message_or_nothing() {
        assert_eq!(message_from("NO_REPLY"), None);
        assert_eq!(message_from("  <think>hmm</think>NO_REPLY "), None);
        assert_eq!(message_from(""), None);
        assert_eq!(message_from("Message: I finished my lamp shop!").as_deref(), Some("I finished my lamp shop!"));
        assert_eq!(message_from("\"Guess what, Rook is my friend now!\"").as_deref(), Some("Guess what, Rook is my friend now!"));
        let long = "a".repeat(MAX_TEXT + 50);
        assert_eq!(message_from(&long).unwrap().chars().count(), MAX_TEXT + 1);
    }

    #[test]
    fn the_outbox_keeps_ids_increasing_and_counts_the_day() {
        let root = tmp("outbox");
        assert!(read_outbox(&root).is_empty());
        let mk = |id: i64, at: i64, agent: &str, kind: &str, held: bool| Note {
            id, at, agent: agent.into(), name: "Pip".into(), text: format!("t{id}"), kind: kind.into(), held, to: vec!["app".into()],
        };
        append_note(&root, &mk(10, 100, "pip", "note", false)).unwrap();
        append_note(&root, &mk(11, 200, "pip", "note", true)).unwrap();
        append_note(&root, &mk(12, 300, "pip", "digest", false)).unwrap();
        append_note(&root, &mk(13, 300, "rook", "note", false)).unwrap();
        let notes = read_outbox(&root);
        assert_eq!(notes.len(), 4);
        assert_eq!(next_id(&notes, 5), 14);
        assert_eq!(next_id(&notes, 99), 99);
        assert_eq!(written_since(&notes, "pip", 150).len(), 1, "held counts, the daily update doesn't");
        // Old lines go once the file is twice the keep.
        for i in 0..(OUTBOX_KEEP * 2) as i64 {
            append_note(&root, &mk(100 + i, 400 + i, "pip", "note", false)).unwrap();
        }
        let kept = read_outbox(&root);
        assert!(kept.len() <= OUTBOX_KEEP * 2 && kept.len() >= OUTBOX_KEEP);
        assert_eq!(kept.last().unwrap().id, 100 + (OUTBOX_KEEP * 2) as i64 - 1);
        // A broken line is skipped, not fatal.
        assert_eq!(parse_outbox("not json\n{\"id\":1,\"at\":1,\"agent\":\"a\",\"name\":\"A\",\"text\":\"hi\"}\n").len(), 1);
    }

    #[test]
    fn the_daily_update_is_one_message_once_a_day() {
        let s = Settings { digest_at: Some("19:00".into()), ..Settings::default() };
        assert!(!digest_due(&s, "2026-12-11", 18 * 60, None));
        assert!(digest_due(&s, "2026-12-11", 19 * 60, None));
        assert!(digest_due(&s, "2026-12-11", 21 * 60, Some("2026-12-10")));
        assert!(!digest_due(&s, "2026-12-11", 21 * 60, Some("2026-12-11")));
        assert!(!digest_due(&Settings::default(), "2026-12-11", 21 * 60, None));
        let a = Note { id: 1, at: 1, agent: "pip".into(), name: "Pip".into(), text: "Built a shed!".into(), kind: "note".into(), held: true, to: vec![] };
        let b = Note { text: "Rook says hi.".into(), id: 2, ..a.clone() };
        assert_eq!(digest_text("Pip", &[&a]).as_deref(), Some("Built a shed!"));
        assert_eq!(digest_text("Pip", &[&a, &b]).as_deref(), Some("Pip's day:\n• Built a shed!\n• Rook says hi."));
        assert_eq!(digest_text("Pip", &[]), None);
    }

    #[test]
    fn settings_and_state_survive_in_their_files() {
        let root = tmp("files");
        assert_eq!(load_settings(&root), Settings::default());
        let s = Settings { every_minutes: 120, cap_per_day: Some(3), ..Settings::default() };
        save_settings(&root, &s).unwrap();
        assert_eq!(load_settings(&root), s);
        assert!(save_settings(&root, &Settings { cap_per_day: Some(0), ..s.clone() }).is_err());
        std::fs::write(dir(&root).join(SETTINGS_FILE), "not json").unwrap();
        assert_eq!(load_settings(&root), Settings::default());
        let mut st = State::default();
        st.agents.insert("pip".into(), AgentState { last_check: Some(5), ..AgentState::default() });
        save_state(&root, &st);
        assert_eq!(load_state(&root), st);
    }

    #[test]
    fn only_an_agent_past_its_first_meeting_checks_in() {
        let ws = tmp("ws");
        assert!(!onboarded(&ws));
        std::fs::write(ws.join("SOUL.md"), "x").unwrap();
        std::fs::write(ws.join("BOOTSTRAP.md"), "x").unwrap();
        assert!(!onboarded(&ws));
        std::fs::remove_file(ws.join("BOOTSTRAP.md")).unwrap();
        assert!(onboarded(&ws));
    }
}
