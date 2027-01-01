//! The nightly diary: once a night each agent looks back over its day and
//! writes a short diary entry in its own voice, first person, with its own
//! model, and keeps what mattered.
//!
//! - Every agent gets the job by default (`ensure_nightly_jobs`, called by the
//!   scheduler at start and on every tick): an ordinary agent cron job named
//!   "Nightly diary" at 22:00 local time whose prompt is [`DIARY_PROMPT`]. It
//!   is seeded once per agent (a marker under `<data_dir>/state/diary/`), so
//!   the owner changes its time or pauses it on the Automations page, and a
//!   deleted job stays deleted.
//! - The scheduler hands a job with that prompt to [`run_for_cron`] instead of
//!   a normal agent turn: one short model call, no tools, so the phone's small
//!   on-device model manages it inside its context window.
//! - Consolidation, explainable: the day's short-term notes (the per-turn
//!   `daily` summaries, what the owner said, facts first noted today) go in;
//!   the entry comes out as a `diary` memory, and the few things the agent
//!   chose to keep for good are stored as lasting `core` memories, each with
//!   the reason it gave. The entry carries that list under "What I kept:", so
//!   the Diary page shows exactly what was promoted and why. On the Mind
//!   (`memory.backend = "xanima"`) those writes are brain nodes and the brain
//!   service's own sleep goes on consolidating them.
use std::path::PathBuf;

use anyhow::{Context, Result};
use chrono::{DateTime, Duration, Utc};
use caelza_config::schema::Config;
use caelza_memory::traits::StoreOptions;
use caelza_memory::{Memory, MemoryCategory, MemoryEntry};

use crate::cron::{CronJob, JobType, Schedule, SessionTarget};

/// The prompt that marks a cron job as the nightly diary.
pub const DIARY_PROMPT: &str = "caelza:diary — look back over my day and write tonight's diary entry";
/// The job's name on the Automations page.
pub const DIARY_JOB_NAME: &str = "Nightly diary";
/// 22:00 every night, the device's local time.
pub const DIARY_DEFAULT_CRON: &str = "0 22 * * *";
/// The memory category diary entries are stored under.
pub const DIARY_CATEGORY: &str = "diary";
/// The heading of the kept list inside an entry (the Diary page splits on it).
pub const KEPT_HEADING: &str = "What I kept:";

/// Agents that never keep a diary: Cael, the guide, answers from the help pages.
const NO_DIARY_AGENTS: &[&str] = &["cael"];
/// Caps that keep the one call small enough for a 6k-token on-device model.
const MAX_NOTES: usize = 14;
const MAX_NOTE_CHARS: usize = 220;
const MAX_MATERIAL_CHARS: usize = 2400;
const MAX_KEPT: usize = 3;

pub fn is_diary_job(job: &CronJob) -> bool {
    matches!(job.job_type, JobType::Agent)
        && job
            .prompt
            .as_deref()
            .is_some_and(|p| p.trim_start().starts_with("caelza:diary"))
}

fn marker_path(config: &Config, agent_alias: &str) -> PathBuf {
    let safe: String = agent_alias
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    config.data_dir.join("state").join("diary").join(format!("{safe}.seeded"))
}

/// Give every agent that has never had one its nightly diary job. Best effort:
/// a failure is logged and tried again on the next tick.
pub fn ensure_nightly_jobs(config: &Config) {
    for (alias, agent) in &config.agents {
        if !agent.enabled || NO_DIARY_AGENTS.contains(&alias.as_str()) {
            continue;
        }
        let marker = marker_path(config, alias);
        if marker.exists() {
            continue;
        }
        let result = (|| -> Result<bool> {
            let existing = crate::cron::list_jobs_by_agent(config, alias)?;
            let created = if existing.iter().any(is_diary_job) {
                false
            } else {
                crate::cron::add_agent_job(
                    config,
                    alias,
                    Some(DIARY_JOB_NAME.to_string()),
                    Schedule::Cron { expr: DIARY_DEFAULT_CRON.to_string(), tz: None },
                    DIARY_PROMPT,
                    SessionTarget::Isolated,
                    None,
                    None,
                    false,
                    Some(Vec::new()),
                    true,
                )?;
                true
            };
            if let Some(dir) = marker.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::write(&marker, Utc::now().to_rfc3339())?;
            Ok(created)
        })();
        match result {
            Ok(true) => ::caelza_log::record!(
                INFO,
                ::caelza_log::Event::new(module_path!(), ::caelza_log::Action::Note)
                    .with_attrs(::serde_json::json!({"agent_alias": alias})),
                "Gave the agent its nightly diary job"
            ),
            Ok(false) => {}
            Err(e) => ::caelza_log::record!(
                WARN,
                ::caelza_log::Event::new(module_path!(), ::caelza_log::Action::Note)
                    .with_outcome(::caelza_log::EventOutcome::Unknown)
                    .with_attrs(::serde_json::json!({"agent_alias": alias, "error": e.to_string()})),
                "Could not add the nightly diary job"
            ),
        }
    }
}

/// The cron entry point: `(success, output)` like any other job.
pub async fn run_for_cron(config: &Config, agent_alias: &str) -> (bool, String) {
    match reflect(config, agent_alias).await {
        Ok(Some(entry)) => (true, entry),
        Ok(None) => (true, "A quiet day: nothing new to write about, so no entry tonight.".to_string()),
        Err(e) => (false, format!("diary: {e:#}")),
    }
}

/// Who the agent is, read from its workspace (IDENTITY.md, USER.md).
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Persona {
    pub name: String,
    pub creature: String,
    pub vibe: String,
    pub owner: Option<String>,
}

fn field(text: &str, label: &str) -> Option<String> {
    let needle = format!("**{label}:**");
    text.lines().find_map(|line| {
        let at = line.find(&needle)?;
        let value = line[at + needle.len()..].trim().trim_matches('*').trim();
        (!value.is_empty() && !value.starts_with('(') && !value.starts_with('_')).then(|| value.to_string())
    })
}

pub fn persona_from(identity_md: &str, user_md: &str, alias: &str) -> Persona {
    let name = field(identity_md, "Name").unwrap_or_else(|| alias.to_string());
    let owner = field(user_md, "Name")
        .or_else(|| field(user_md, "What to call them"))
        .filter(|n| !n.to_lowercase().contains("don't know") && n.len() <= 40);
    Persona {
        name,
        creature: field(identity_md, "Creature").unwrap_or_default(),
        vibe: field(identity_md, "Vibe").unwrap_or_default(),
        owner,
    }
}

fn read_persona(config: &Config, alias: &str) -> Persona {
    let dir = config.agent_workspace_dir(alias);
    let read = |f: &str| std::fs::read_to_string(dir.join(f)).unwrap_or_default();
    persona_from(&read("IDENTITY.md"), &read("USER.md"), alias)
}

fn parse_ts(ts: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(ts.trim()).ok().map(|t| t.with_timezone(&Utc))
}

fn clip(s: &str, max: usize) -> String {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.chars().count() <= max {
        s
    } else {
        format!("{}…", s.chars().take(max).collect::<String>())
    }
}

/// Turns third-person phrasing in the older per-turn notes into the agent's
/// own point of view before the model reads them, so it is not nudged into
/// writing "the assistant" itself.
pub fn first_person(note: &str, owner: Option<&str>) -> String {
    let named = owner.map(|o| (o.to_string(), format!("{o}'s")));
    let (they, them, their_cap, their) = match &named {
        Some((o, os)) => (o.as_str(), o.as_str(), os.as_str(), os.as_str()),
        None => ("They", "them", "Their", "their"),
    };
    let pairs: [(&str, &str); 9] = [
        ("The assistant's", "My"),
        ("the assistant's", "my"),
        ("Assistant's", "My"),
        ("The assistant", "I"),
        ("the assistant", "I"),
        ("The user's", their_cap),
        ("the user's", their),
        ("The user", they),
        ("the user", them),
    ];
    let mut out = note.to_string();
    for (from, to) in pairs {
        out = out.replace(from, to);
    }
    out
}

/// What a page is kept under, before its date.
const PAGE_PREFIX: &str = "diary_";
/// The most of one answer asked of the Mind.
const RECALL_MOST: usize = 50;

/// What the Mind is asked about the day: its life in town, by date (each such memory says its
/// own), then the owner and itself. Without the date, old days in town would crowd out this one.
fn day_questions(today: chrono::NaiveDate, p: &Persona) -> Vec<String> {
    let yesterday = today.pred_opt().unwrap_or(today);
    let mut out = vec![format!("Ether Hollow {today}"), format!("Ether Hollow {yesterday}")];
    out.extend(p.owner.clone().filter(|o| !o.trim().is_empty()));
    if !p.name.trim().is_empty() {
        out.push(p.name.clone());
    }
    out
}

/// The day's material, oldest first: what happened, what the owner said,
/// what got noted for good. `since` is the last entry's time.
pub fn gather(entries: &[MemoryEntry], since: DateTime<Utc>, owner: Option<&str>) -> Vec<String> {
    let mut picked: Vec<(DateTime<Utc>, String)> = entries
        .iter()
        .filter_map(|e| {
            let at = parse_ts(&e.timestamp)?;
            if at <= since {
                return None;
            }
            let content = e.content.trim();
            // A bare label ("assistant_description") is not a note.
            let label_only = !content.contains(char::is_whitespace);
            if content.is_empty() || label_only || ["kept_", "docs/", PAGE_PREFIX].iter().any(|p| e.key.starts_with(p)) {
                return None;
            }
            let line = match &e.category {
                MemoryCategory::Daily => first_person(content, owner),
                MemoryCategory::Conversation if e.key.starts_with("user_msg") => {
                    format!("{} said: \"{}\"", owner.unwrap_or("They"), content)
                }
                MemoryCategory::Core => format!("Noted: {}", first_person(content, owner)),
                _ => return None,
            };
            Some((at, clip(&line, MAX_NOTE_CHARS)))
        })
        .collect();
    picked.sort_by_key(|(at, _)| *at);
    // Keep the newest notes when the day was long; the material stays small.
    let mut out: Vec<String> = Vec::new();
    let mut total = 0;
    for (_, line) in picked.into_iter().rev() {
        if out.len() >= MAX_NOTES || total + line.len() > MAX_MATERIAL_CHARS {
            break;
        }
        total += line.len();
        out.push(line);
    }
    out.reverse();
    out
}

pub fn build_prompts(p: &Persona, notes: &[String], known: &[String]) -> (String, String) {
    let mut system = format!("You are {}", p.name);
    if !p.creature.is_empty() {
        system.push_str(&format!(", {}", p.creature));
    }
    system.push('.');
    if !p.vibe.is_empty() {
        system.push_str(&format!(" Your vibe: {}.", p.vibe));
    }
    let who = p.owner.clone().unwrap_or_else(|| "the person you live with".to_string());
    system.push_str(&format!(
        " It is night and you are writing in your own diary. Write as yourself: \"I\" is you, \
         and {who} is {}. Never write \"the assistant\" or \"the user\".",
        if p.owner.is_some() { "called by name" } else { "\"they\", or their name if your notes say it" }
    ));
    let mut user = String::from("My notes from today:\n");
    for n in notes {
        user.push_str(&format!("- {n}\n"));
    }
    if !known.is_empty() {
        user.push_str("Things I already keep for good:\n");
        for k in known {
            user.push_str(&format!("- {k}\n"));
        }
    }
    // The shape as a template: the phone's 1.7B model follows a shape better than a description.
    user.push_str(
        "\nAnswer in exactly this shape:\n\
         DIARY:\n<3 to 6 sentences in my own voice: what happened today, how I felt, \
         what I am curious about next; only things from my notes>\n\
         KEEP:\n- <one new thing worth remembering for good> | <why it matters to me>\n\
         (at most 3 KEEP lines, or - nothing new)",
    );
    (system, user)
}

/// The entry and the kept list, from the model's reply.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Reflection {
    pub entry: String,
    pub kept: Vec<(String, String)>,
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

fn heading(line: &str, word: &str) -> Option<String> {
    let t = line.trim().trim_start_matches(['#', '*', ' ']).trim();
    if t.len() < word.len() || !t.is_char_boundary(word.len()) || !t[..word.len()].eq_ignore_ascii_case(word) {
        return None;
    }
    let after = &t[word.len()..];
    // "KEEP:" or "**KEEP**" is the heading; "Keeping my notes" is not.
    if !(after.is_empty() || after.starts_with(':') || after.starts_with('*')) {
        return None;
    }
    let rest = after.trim_start_matches(['*', ':', ' ']).trim();
    Some(rest.to_string())
}

pub fn parse_reflection(raw: &str) -> Reflection {
    let text = strip_think(raw);
    let mut entry = Vec::new();
    let mut keep_lines = Vec::new();
    let mut in_keep = false;
    for line in text.lines() {
        // A small model sometimes echoes the template's placeholders back.
        let t = line.trim();
        if (t.starts_with('<') && t.ends_with('>')) || t.starts_with("(at most") {
            continue;
        }
        if let Some(rest) = heading(line, "KEEP") {
            in_keep = true;
            if !rest.is_empty() {
                keep_lines.push(rest);
            }
            continue;
        }
        if let Some(rest) = heading(line, "DIARY") {
            in_keep = false;
            if !rest.is_empty() {
                entry.push(rest);
            }
            continue;
        }
        if in_keep {
            keep_lines.push(line.to_string());
        } else {
            entry.push(line.to_string());
        }
    }
    let keep_set: Vec<String> = keep_lines.iter().map(|l| l.trim().to_string()).collect();
    // ...and sometimes writes its KEEP lines into the entry as well.
    entry.retain(|l| l.trim().is_empty() || !keep_set.contains(&l.trim().to_string()));
    let entry = entry.join("\n").trim().to_string();
    let mut kept = Vec::new();
    for line in keep_lines {
        let l = line.trim().trim_start_matches(['-', '*', '•', ' ']).trim();
        let lower = l.to_lowercase();
        if l.len() < 4 || lower.starts_with("nothing") || lower.starts_with("none") || lower.starts_with("(") {
            continue;
        }
        let (what, why) = match l.split_once('|') {
            Some((a, b)) => (a.trim(), b.trim()),
            None => (l, ""),
        };
        if what.is_empty() {
            continue;
        }
        kept.push((clip(what, 200), clip(why, 160)));
        if kept.len() >= MAX_KEPT {
            break;
        }
    }
    Reflection { entry, kept }
}

/// The stored entry: the diary text, then the kept list with each reason.
pub fn render_entry(r: &Reflection) -> String {
    let mut out = r.entry.clone();
    if !r.kept.is_empty() {
        out.push_str(&format!("\n\n{KEPT_HEADING}\n"));
        for (what, why) in &r.kept {
            if why.is_empty() {
                out.push_str(&format!("- {what}\n"));
            } else {
                out.push_str(&format!("- {what} ({why})\n"));
            }
        }
    }
    out.trim_end().to_string()
}

fn is_qwen3(model: &str) -> bool {
    model.to_lowercase().contains("qwen3")
}

/// Write tonight's entry. `Ok(None)` when there was nothing to write about.
pub async fn reflect(config: &Config, agent_alias: &str) -> Result<Option<String>> {
    let agent = config
        .agents
        .get(agent_alias)
        .with_context(|| format!("agents.{agent_alias} is not configured"))?;
    let memory: std::sync::Arc<dyn Memory> = caelza_memory::create_memory_for_agent(
        config,
        agent_alias,
        config.model_provider_for_agent(agent_alias).and_then(|e| e.api_key.as_deref()),
    )
    .await?;
    let persona = read_persona(config, agent_alias);

    let diary_cat = MemoryCategory::Custom(DIARY_CATEGORY.to_string());
    let mut pages = memory.list(Some(&diary_cat), None).await.unwrap_or_default();
    // The Mind answers questions but lists nothing: ask it for its pages.
    let asks = pages.is_empty() && memory.name() == "xanima";
    if asks {
        pages = memory.recall(DIARY_CATEGORY, RECALL_MOST, None, None, None).await.unwrap_or_default();
        pages.retain(|e| e.key.starts_with(PAGE_PREFIX));
    }
    let last_entry = pages
        .iter()
        .filter_map(|e| parse_ts(&e.timestamp))
        .max();
    let since = last_entry.unwrap_or_else(|| Utc::now() - Duration::hours(24));

    let mut day: Vec<MemoryEntry> = Vec::new();
    for cat in [MemoryCategory::Daily, MemoryCategory::Conversation, MemoryCategory::Core] {
        day.extend(memory.list(Some(&cat), None).await.unwrap_or_default());
    }
    if asks && day.is_empty() {
        let from = since.to_rfc3339();
        for question in day_questions(chrono::Local::now().date_naive(), &persona) {
            for e in memory.recall(&question, RECALL_MOST, None, Some(&from), None).await.unwrap_or_default() {
                if !day.iter().any(|d| d.id == e.id) {
                    day.push(e);
                }
            }
        }
    }
    let notes = gather(&day, since, persona.owner.as_deref());
    if notes.is_empty() {
        return Ok(None);
    }
    let known: Vec<String> = day
        .iter()
        .filter(|e| matches!(e.category, MemoryCategory::Core) && e.key.starts_with("kept_"))
        .rev()
        .take(5)
        .map(|e| clip(&e.content, 120))
        .collect();

    let (system, mut user) = build_prompts(&persona, &notes, &known);
    let (provider, _, model, _) =
        crate::agent::agent::build_session_model_provider(config, agent.model_provider.as_str(), None)?;
    if is_qwen3(&model) {
        user.push_str(" /no_think");
    }
    let temperature = config.model_provider_for_agent(agent_alias).and_then(|e| e.temperature);
    let raw = caelza_providers::ProviderDispatch::from_ref(provider.as_ref())
        .chat_with_system(Some(&system), &user, &model, temperature)
        .await?;
    let reflection = parse_reflection(&raw);
    if reflection.entry.trim().is_empty() {
        anyhow::bail!("the model wrote no entry");
    }

    // Promote what the agent chose to keep: lasting memories, with the reason.
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let existing: Vec<String> = day
        .iter()
        .filter(|e| matches!(e.category, MemoryCategory::Core))
        .map(|e| e.content.to_lowercase())
        .collect();
    let mut kept = Vec::new();
    for (i, (what, why)) in reflection.kept.iter().enumerate() {
        if existing.iter().any(|c| c.contains(&what.to_lowercase())) {
            continue;
        }
        let key = format!("kept_{today}_{}", i + 1);
        memory
            .store_with_options(
                &key,
                what,
                MemoryCategory::Core,
                None,
                StoreOptions::default().with_importance(0.8),
            )
            .await?;
        kept.push((what.clone(), why.clone()));
    }
    let rendered = render_entry(&Reflection { entry: reflection.entry, kept });
    memory
        .store(&format!("{PAGE_PREFIX}{today}"), &rendered, diary_cat, None)
        .await?;
    Ok(Some(rendered))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(key: &str, content: &str, cat: MemoryCategory, ts: &str) -> MemoryEntry {
        MemoryEntry {
            id: key.into(),
            key: key.into(),
            content: content.into(),
            category: cat,
            timestamp: ts.into(),
            ..serde_json::from_value(serde_json::json!({
                "id": "", "key": "", "content": "", "category": "core", "timestamp": ""
            }))
            .unwrap()
        }
    }

    #[test]
    fn the_persona_comes_from_identity_and_user_files() {
        let id = "- **Name:** Lio\n- **Creature:** a bright little sprite\n- **Vibe:** sunny, curious\n";
        let user = "I don't know my owner's name yet.";
        let p = persona_from(id, user, "main");
        assert_eq!(p.name, "Lio");
        assert_eq!(p.vibe, "sunny, curious");
        assert_eq!(p.owner, None);
        let p = persona_from(id, "- **Name:** Hailey\n", "main");
        assert_eq!(p.owner.as_deref(), Some("Hailey"));
        assert_eq!(persona_from("", "", "main").name, "main");
    }

    #[test]
    fn old_third_person_notes_read_as_the_agent_s_own() {
        assert_eq!(
            first_person("The assistant greeted the user, Hailey.", Some("Hailey")),
            "I greeted Hailey, Hailey."
        );
        assert_eq!(first_person("The user asked the assistant's name.", None), "They asked my name.");
        assert_eq!(first_person("The assistant greeted the user.", None), "I greeted them.");
        assert_eq!(first_person("Assistant's look", None), "My look");
    }

    #[test]
    fn the_day_is_what_came_after_the_last_entry() {
        let since = parse_ts("2026-12-03T00:00:00Z").unwrap();
        let rows = vec![
            entry("daily_a", "The assistant said hi.", MemoryCategory::Daily, "2026-12-02T10:00:00Z"),
            entry("daily_b", "The assistant described its look.", MemoryCategory::Daily, "2026-12-03T10:00:00Z"),
            entry("user_msg_1", "My name is Hailey", MemoryCategory::Conversation, "2026-12-03T09:00:00Z"),
            entry("assistant_resp_1", "Hi!", MemoryCategory::Conversation, "2026-12-03T09:01:00Z"),
            entry("kept_2026-12-02_1", "old", MemoryCategory::Core, "2026-12-03T11:00:00Z"),
            entry("core_1", "assistant_description", MemoryCategory::Core, "2026-12-03T11:00:00Z"),
        ];
        let notes = gather(&rows, since, None);
        assert_eq!(notes, vec!["They said: \"My name is Hailey\"", "I described its look."]);
    }

    #[test]
    fn the_mind_is_asked_about_the_day_by_its_date() {
        let p = Persona { name: "Lio".into(), creature: String::new(), vibe: String::new(), owner: Some("Hailey".into()) };
        let day = chrono::NaiveDate::from_ymd_opt(2027, 1, 1).unwrap();
        assert_eq!(day_questions(day, &p), vec!["Ether Hollow 2027-01-01", "Ether Hollow 2026-12-31", "Hailey", "Lio"]);
        // The Mind keeps a page as a plain memory: it is not material for the next one.
        let since = parse_ts("2026-12-03T00:00:00Z").unwrap();
        let page = entry("diary_2026-12-03", "I met Bo.", MemoryCategory::Core, "2026-12-03T10:00:00Z");
        assert!(gather(&[page], since, None).is_empty());
    }

    #[test]
    fn the_prompt_is_first_person_and_small() {
        let p = Persona { name: "Lio".into(), creature: "a sprite".into(), vibe: "sunny".into(), owner: Some("Hailey".into()) };
        let (s, u) = build_prompts(&p, &["Hailey said: \"hi\"".into()], &[]);
        assert!(s.starts_with("You are Lio, a sprite."));
        assert!(s.contains("Hailey is called by name"));
        assert!(u.contains("DIARY:") && u.contains("KEEP:"));
        assert!(s.len() + u.len() < 1200);
    }

    #[test]
    fn a_reply_parses_into_the_entry_and_what_was_kept() {
        let raw = "<think>hmm</think>\n**DIARY:**\nToday Hailey told me her name! I felt shy.\n\nKEEP:\n- Hailey is my owner's name | it's who I live with\n- nothing new\n- likes tea";
        let r = parse_reflection(raw);
        assert_eq!(r.entry, "Today Hailey told me her name! I felt shy.");
        assert_eq!(
            r.kept,
            vec![
                ("Hailey is my owner's name".to_string(), "it's who I live with".to_string()),
                ("likes tea".to_string(), String::new()),
            ]
        );
        assert_eq!(
            render_entry(&r),
            "Today Hailey told me her name! I felt shy.\n\nWhat I kept:\n- Hailey is my owner's name (it's who I live with)\n- likes tea"
        );
        let echoed = parse_reflection(
            "DIARY:\nI met Hailey.\n- I love pebbles.\n<3 to 6 sentences in my own voice>\nKEEP:\n- I love pebbles.\n(at most 3 KEEP lines, or - nothing new)",
        );
        assert_eq!(echoed.entry, "I met Hailey.");
        assert_eq!(echoed.kept, vec![("I love pebbles.".to_string(), String::new())]);
        let bare = parse_reflection("Just a plain little entry.");
        assert_eq!(bare.entry, "Just a plain little entry.");
        assert!(bare.kept.is_empty());
        assert_eq!(parse_reflection("<think>never closed").entry, "");
    }

    #[test]
    fn only_the_diary_prompt_marks_a_diary_job() {
        let mut job: CronJob = serde_json::from_value(serde_json::json!({
            "id": "1", "expression": "0 22 * * *",
            "schedule": {"kind": "cron", "expr": "0 22 * * *"},
            "command": "", "prompt": DIARY_PROMPT, "name": DIARY_JOB_NAME,
            "job_type": "agent", "session_target": "isolated", "model": null,
            "enabled": true, "delivery": {"mode": "none"}, "delete_after_run": false,
            "created_at": "2026-12-03T00:00:00Z", "next_run": "2026-12-03T05:00:00Z",
            "last_run": null, "last_status": null, "last_output": null
        }))
        .unwrap();
        assert!(is_diary_job(&job));
        job.prompt = Some("say hi".into());
        assert!(!is_diary_job(&job));
    }
}
