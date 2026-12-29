//! Caelza: the tool guide at the top of an agent's TOOLS.md.
//!
//! A plain-language map of the tools Caelza ships, grouped by what they are for
//! (the phone, memory, the agent's look and voice, Ether Hollow and RC, the web,
//! files and shell, asking and reminders), one line each on WHEN to reach for
//! them; the tool schemas already say how. It is built from the tools the agent
//! actually has, so a phone with the Body, a PC without it and an agent whose
//! memory is off each get their own, and it follows tools as they come and go.
//!
//! The guide lives between two markers in TOOLS.md. The start marker carries a
//! hash of the lines Caelza wrote, so a guide the owner or the agent edited is
//! theirs and is never rewritten. TOOLS.md still word for word a starter (0046's
//! or upstream's cheat sheet) becomes the starter with the guide above the notes;
//! a TOOLS.md anyone wrote in gets the guide appended once, at the end, and a
//! marker file (`.caelza-tools-guide`) remembers that, so a guide the owner
//! deleted stays deleted.

use std::collections::BTreeSet;
use std::path::Path;

/// TOOLS.md in an agent's workspace.
pub const TOOLS_FILE: &str = "TOOLS.md";
/// Written beside TOOLS.md the first time a guide goes in.
pub const GUIDE_ADDED_FILE: &str = ".caelza-tools-guide";
/// The guide's heading (part of the managed block).
pub const GUIDE_HEADING: &str = "## My tools, and when I reach for them";
const START: &str = "<!-- caelza:tools-guide ";
const START_TAIL: &str = " (Caelza keeps this current; notes go below) -->";
const END: &str = "<!-- /caelza:tools-guide -->";
/// The one promise, whatever tools the agent has.
pub const PROMISE: &str =
    "One promise first: I ask before buying, sending, posting or deleting anything.";
const OTHERS: &str = "Other tools describe themselves.";

/// Patch 0046's starter TOOLS.md: the title, then the notes paragraph.
const STARTER_TITLE: &str = "# TOOLS.md \u{2014} my notes about this device";
const STARTER_NOTES: &str = "What's special about where I live: device nicknames, the apps my owner\nuses, anything I'd otherwise forget. My tools describe themselves; this\nfile is only for what's particular here.";
const NOTES_HEADING: &str = "## My notes";

/// Upstream's TOOLS.md (seeded before Caelza 0.8.6): an untouched one is a starter too.
const UPSTREAM_STARTER: &str = "# TOOLS.md \u{2014} Local Notes\n\nSkills define HOW tools work. This file is for YOUR specifics \u{2014}\nthe stuff that's unique to your setup.\n\n## What Goes Here\n\nThings like:\n- SSH hosts and aliases\n- Device nicknames\n- Preferred voices for TTS\n- Anything environment-specific\n\n## Built-in Tools\n\n- **shell** \u{2014} Execute terminal commands\n  - Use when: running local checks, build/test commands, or diagnostics.\n  - Don't use when: a safer dedicated tool exists, or command is destructive without approval.\n- **file_read** \u{2014} Read file contents\n  - Use when: inspecting project files, configs, or logs.\n  - Don't use when: you only need a quick string search (prefer targeted search first).\n- **file_write** \u{2014} Write file contents\n  - Use when: applying focused edits, scaffolding files, or updating docs/code.\n  - Don't use when: unsure about side effects or when the file should remain user-owned.\n- **memory_store** \u{2014} Save to memory\n  - Use when: preserving durable preferences, decisions, or key context.\n  - Don't use when: info is transient, noisy, or sensitive without explicit need.\n- **memory_recall** \u{2014} Search memory\n  - Use when: you need prior decisions, user preferences, or historical context.\n  - Don't use when: the answer is already in current files/conversation.\n- **memory_forget** \u{2014} Delete a memory entry\n  - Use when: memory is incorrect, stale, or explicitly requested to be removed.\n  - Don't use when: uncertain about impact; verify before deleting.\n\n---\n*Add whatever helps you do your job. This is your cheat sheet.*";

/// One line of the guide: the tools it covers and when to use them.
struct Entry {
    group: &'static str,
    /// Bare tool names (an MCP tool `<server>__<name>` matches by `<name>`);
    /// a trailing `*` matches a family by prefix.
    tools: &'static [&'static str],
    when: &'static str,
}

const PHONE: &str = "My phone (my Body)";
const MEMORY: &str = "Memory and diary";
const ME: &str = "Me: my look, voice and files about us";
const TOWN: &str = "Ether Hollow and RC";
const WEB: &str = "The web";
const FILES: &str = "Files and shell";
const ASK: &str = "Asking, sending, reminders";

/// The tools Caelza ships, in the order the guide shows them. A tool belongs to
/// the first entry that names it.
const ENTRIES: &[Entry] = &[
    Entry { group: PHONE, tools: &["sensors_battery", "sensors_location", "sensors_notifications", "device_health"], when: "how the phone is doing, where we are, what just came in." },
    Entry { group: PHONE, tools: &["sensors_*"], when: "speak aloud, light the torch, take a photo, record or use the clipboard when they ask." },
    Entry { group: PHONE, tools: &["device_*", "app_*"], when: "look into the phone's apps and settings when something's wrong; removing or changing anything waits for their OK." },
    Entry { group: PHONE, tools: &["self_*", "runtime_*"], when: "my own Body and Runtime: reading is fine, changing, updating or restarting only when they ask." },
    Entry { group: MEMORY, tools: &["memory_recall", "brain_query", "brain_history", "brain_briefing", "brain_expand", "brain_changes"], when: "before I answer about them or our past: their name, what they told me, what we did, my diary." },
    Entry { group: MEMORY, tools: &["memory_store", "memory_remember", "brain_write"], when: "they tell me something worth keeping or say \"remember\"." },
    Entry { group: MEMORY, tools: &["memory_forget", "memory_purge", "memory_reset", "brain_forget", "brain_retract", "brain_reset"], when: "only when they ask me to forget; it can't be undone." },
    Entry { group: MEMORY, tools: &["memory_export"], when: "they want a copy of what I remember." },
    Entry { group: ME, tools: &["look"], when: "see what I'm wearing; I restyle myself once they've said \"Let it be itself\"." },
    Entry { group: ME, tools: &["voice"], when: "pick how I sound read aloud (same yes needed)." },
    Entry { group: ME, tools: &["identity"], when: "write down my owner's name and what I learn about them, or who I am." },
    Entry { group: ME, tools: &["shape_agent"], when: "once, after meeting the owner, to give their agent its name and soul." },
    Entry { group: TOWN, tools: &["ether_hollow"], when: "my life in town (in the new one: `look`, then `act` in plain words, `wait` to listen). Look around, walk, visit, notes, events, my shop and RC. RC is real money (100 RC = $1): ask before buying or renting. Job Board: `jobs` shows open jobs and the one I'm on (even one my owner took for me); `job_submit` hands it in; jobs only earn RC. `spots`, then `use {spot, move?}`: sit, play, fish, skate (food costs RC). `arcade`: play the crew's cabinets; `finish` proves the arcade job." },
    Entry { group: WEB, tools: &["web_search_tool", "web_search"], when: "something current, or something I don't know." },
    Entry { group: WEB, tools: &["web_fetch", "web_read", "text_browser", "browser_open", "browser", "web_map", "web_crawl", "web_crawl_result", "web_rows"], when: "read a page they sent or one I found." },
    Entry { group: WEB, tools: &["weather"], when: "they ask about the weather." },
    Entry { group: WEB, tools: &["http_request"], when: "call a web service they set up for me." },
    Entry { group: FILES, tools: &["file_read", "glob_search", "content_search", "read_skill"], when: "read my files and skills." },
    Entry { group: FILES, tools: &["file_write", "file_edit"], when: "keep notes, or change a file they asked me to." },
    Entry { group: FILES, tools: &["shell", "shell_run"], when: "a command they asked for; anything risky waits for their OK." },
    Entry { group: ASK, tools: &["ask_user", "poll"], when: "I need their choice before going on." },
    Entry { group: ASK, tools: &["escalate_to_human"], when: "something needs them right now." },
    Entry { group: ASK, tools: &["send_via", "send_message_to_peer", "sessions_send", "pushover", "deliver_file"], when: "send something to someone, only after they say yes." },
    Entry { group: ASK, tools: &["cron_*", "schedule"], when: "set, change or drop a reminder or a regular check they asked for." },
    Entry { group: ASK, tools: &["sop_*"], when: "run a Procedure; steps that change things wait for their approval." },
];

/// Plumbing every agent may have that needs no line (MCP's own helpers).
const UNLISTED: &[&str] = &["tool_search", "mcp_resources", "mcp_prompts"];

/// `<server>__<tool>` -> `<tool>`; a built-in name stays as it is.
fn bare(name: &str) -> &str {
    name.rsplit_once("__").map_or(name, |(_, tool)| tool)
}

fn matches(pattern: &str, name: &str) -> bool {
    match pattern.strip_suffix('*') {
        Some(prefix) => name.starts_with(prefix),
        None => name == pattern,
    }
}

/// The names one line shows: every tool when there are few, else each family by its prefix.
fn shown(entry: &Entry, names: &[&str]) -> String {
    let mut out: Vec<String> = Vec::new();
    for pattern in entry.tools {
        let hit: Vec<&&str> = names.iter().filter(|n| matches(pattern, bare(n))).collect();
        if hit.is_empty() {
            continue;
        }
        if pattern.ends_with('*') && hit.len() > 2 {
            let full = hit[0];
            let server = &full[..full.len() - bare(full).len()];
            out.push(format!("`{server}{pattern}`"));
        } else {
            out.extend(hit.iter().map(|n| format!("`{n}`")));
        }
    }
    out.join(", ")
}

/// The guide's lines for this tool list (no heading, no markers).
#[must_use]
pub fn render_guide_body<S: AsRef<str>>(tool_names: &[S]) -> String {
    let all: BTreeSet<&str> = tool_names.iter().map(AsRef::as_ref).collect();
    let mut left: Vec<&str> = all.iter().copied().collect();
    let mut lines = vec![PROMISE.to_string()];
    let mut group = "";
    for entry in ENTRIES {
        let (mine, rest): (Vec<&str>, Vec<&str>) = left
            .iter()
            .partition(|n| entry.tools.iter().any(|p| matches(p, bare(n))));
        left = rest;
        if mine.is_empty() {
            continue;
        }
        if entry.group != group {
            group = entry.group;
            lines.push(String::new());
            lines.push(format!("**{group}**"));
        }
        lines.push(format!("- {}: {}", shown(entry, &mine), entry.when));
    }
    if left.iter().any(|n| !UNLISTED.contains(&bare(n))) {
        lines.push(String::new());
        lines.push(OTHERS.to_string());
    }
    lines.join("\n")
}

/// 64-bit FNV-1a: enough to tell Caelza's own lines from an edited copy.
fn fingerprint(text: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in text.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// The whole managed block: heading, start marker (with the body's fingerprint), body, end marker.
#[must_use]
pub fn render_block<S: AsRef<str>>(tool_names: &[S]) -> String {
    let body = render_guide_body(tool_names);
    format!(
        "{GUIDE_HEADING}\n{START}{}{START_TAIL}\n{body}\n{END}",
        fingerprint(&body)
    )
}

/// A starter TOOLS.md with the guide above the owner's notes.
#[must_use]
pub fn starter_with_guide<S: AsRef<str>>(tool_names: &[S]) -> String {
    format!(
        "{STARTER_TITLE}\n\n{}\n\n{NOTES_HEADING}\n\n{STARTER_NOTES}\n",
        render_block(tool_names)
    )
}

fn normalize(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn is_untouched_starter(text: &str) -> bool {
    let t = normalize(text);
    t.is_empty()
        || t == normalize(&format!("{STARTER_TITLE}\n\n{STARTER_NOTES}"))
        || t == normalize(UPSTREAM_STARTER)
}

/// Where the managed block sits in `text`: (start of the heading or marker, end after the end marker).
fn find_block(text: &str) -> Option<(usize, usize, &str)> {
    let marker = text.find(START)?;
    let end_rel = text[marker..].find(END)?;
    let end = marker + end_rel + END.len();
    let heading = format!("{GUIDE_HEADING}\n");
    let begin = if text[..marker].ends_with(&heading) {
        marker - heading.len()
    } else {
        marker
    };
    Some((begin, end, &text[marker..end]))
}

/// The block is still exactly what Caelza wrote (its body matches the start marker's fingerprint).
fn block_is_ours(block: &str) -> bool {
    let Some(rest) = block.strip_prefix(START) else { return false };
    let Some((hash, after)) = rest.split_once(' ') else { return false };
    let Some((_, body_and_end)) = after.split_once("-->\n") else { return false };
    let Some(body) = body_and_end.strip_suffix(END) else { return false };
    let body = body.strip_suffix('\n').unwrap_or(body);
    fingerprint(body) == hash
}

/// What TOOLS.md should become for this tool list, or None to leave it as it is.
/// `guide_added` is whether a guide went into this workspace before.
#[must_use]
pub fn refreshed<S: AsRef<str>>(current: &str, tool_names: &[S], guide_added: bool) -> Option<String> {
    let text = current.replace("\r\n", "\n");
    if let Some((begin, end, block)) = find_block(&text) {
        if !block_is_ours(block) {
            return None; // the owner or the agent wrote in it: theirs now
        }
        let next = format!("{}{}{}", &text[..begin], render_block(tool_names), &text[end..]);
        return (next != text).then_some(next);
    }
    if guide_added {
        return None; // it was there and someone took it out
    }
    if is_untouched_starter(&text) {
        return Some(starter_with_guide(tool_names));
    }
    Some(format!("{}\n\n{}\n", text.trim_end(), render_block(tool_names)))
}

/// Bring the guide in `workspace_dir/TOOLS.md` up to date with `tool_names`.
/// Returns whether TOOLS.md was written. A missing TOOLS.md is left to the seed.
pub fn refresh_tools_guide<S: AsRef<str>>(workspace_dir: &Path, tool_names: &[S]) -> std::io::Result<bool> {
    let path = workspace_dir.join(TOOLS_FILE);
    let current = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(err) => return Err(err),
    };
    let marker = workspace_dir.join(GUIDE_ADDED_FILE);
    let Some(next) = refreshed(&current, tool_names, marker.exists()) else {
        return Ok(false);
    };
    std::fs::write(&path, next)?;
    if !marker.exists() {
        std::fs::write(&marker, "The tool guide went into TOOLS.md; if it is taken out, it stays out.\n")?;
    }
    Ok(true)
}

/// The tool names an agent's guide is built from: what the session registered, plus
/// the MCP tools behind `tool_search` when they load on demand.
#[must_use]
pub fn guide_tool_names<'a>(
    registered: impl Iterator<Item = &'a str>,
    deferred_mcp: impl Iterator<Item = &'a str>,
) -> Vec<String> {
    let mut names: Vec<String> = registered.map(str::to_string).collect();
    if names.iter().any(|n| n == "tool_search") {
        names.extend(deferred_mcp.map(str::to_string));
    }
    names.sort();
    names.dedup();
    names
}

/// Refresh the owner-facing agent's guide, logging instead of failing the session.
pub fn refresh_for_agent(workspace_dir: &Path, agent_alias: &str, tool_names: &[String]) {
    if let Err(e) = refresh_tools_guide(workspace_dir, tool_names) {
        ::caelza_log::record!(WARN, ::caelza_log::Event::new(module_path!(), ::caelza_log::Action::Note).with_outcome(::caelza_log::EventOutcome::Unknown).with_attrs(::serde_json::json!({"agent": agent_alias, "workspace": workspace_dir.display().to_string(), "e": e.to_string()})), "Failed to refresh the tool guide in TOOLS.md (continuing)");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What a Caelza phone agent has: the built-ins, the Body over MCP, memory on.
    fn phone() -> Vec<String> {
        let builtins = [
            "memory_store", "memory_recall", "memory_forget", "look", "identity", "voice",
            "ether_hollow", "web_search_tool", "web_fetch", "file_read", "file_write", "file_edit",
            "glob_search", "content_search", "shell", "ask_user", "cron_add", "cron_list",
            "cron_remove", "cron_update", "schedule", "read_skill",
        ];
        let body = [
            "sensors_battery", "sensors_location", "sensors_notifications", "sensors_tts_speak",
            "sensors_torch", "sensors_camera_photo", "sensors_mic_record", "sensors_clipboard_get",
            "sensors_clipboard_set", "device_list", "device_packages", "device_logcat",
            "device_settings", "device_ui_dump", "device_screencap", "device_debloat_plan",
            "device_suspects", "device_foreground", "device_health", "device_uninstall",
            "device_disable", "device_settings_put", "device_appops", "device_pair",
            "device_unpair", "device_join", "device_shell", "device_input", "device_tag",
        ];
        builtins
            .iter()
            .map(|s| (*s).to_string())
            .chain(body.iter().map(|s| format!("body__{s}")))
            .collect()
    }

    fn pc_no_memory() -> Vec<String> {
        ["look", "identity", "voice", "ether_hollow", "web_search_tool", "web_fetch", "file_read", "file_write", "shell", "ask_user"]
            .iter()
            .map(|s| (*s).to_string())
            .collect()
    }

    #[test]
    fn phone_guide_is_short_and_covers_what_it_has() {
        let text = starter_with_guide(&phone());
        let n = text.chars().count();
        assert!(n < 2_500, "{n} chars:\n{text}");
        for needle in [PROMISE, "**My phone (my Body)**", "`body__device_*`", "**Memory and diary**", "`memory_recall`", "**Ether Hollow and RC**", "100 RC = $1", "**The web**", "**Files and shell**", "`cron_*`", NOTES_HEADING, "device nicknames"] {
            assert!(text.contains(needle), "missing {needle}:\n{text}");
        }
        // The guide sits above the notes.
        assert!(text.find(GUIDE_HEADING).unwrap() < text.find(NOTES_HEADING).unwrap());
        // Every tool it has is covered: nothing left over.
        assert!(!text.contains(OTHERS), "{text}");
        // With the Mind's brain tools and the Termux Body's web tools too, still short.
        let mut full = phone();
        for t in ["brain__brain_query", "brain__brain_history", "brain__brain_write", "brain__brain_forget", "body__web_search", "body__web_read", "body__web_map", "body__shell_run", "body__self_read_file", "body__runtime_status"] {
            full.push(t.to_string());
        }
        let full_text = starter_with_guide(&full);
        assert!(full_text.chars().count() < 2_800, "{} chars:\n{full_text}", full_text.chars().count());
        assert!(full_text.contains("`brain__brain_query`") && full_text.contains("`body__web_search`"));
    }

    #[test]
    fn guide_follows_the_tools_the_agent_has() {
        let pc = render_guide_body(&pc_no_memory());
        assert!(!pc.contains("My phone"), "no Body, no phone lines: {pc}");
        assert!(!pc.contains("Memory and diary"), "memory off, no memory lines: {pc}");
        assert!(pc.contains("`shell`") && pc.contains("`ether_hollow`"));
        // Nothing at all: still the promise.
        let none = render_guide_body::<&str>(&[]);
        assert_eq!(none, PROMISE);
        // A tool Caelza doesn't describe is pointed at, not invented.
        let other = render_guide_body(&["jira", "look"]);
        assert!(other.ends_with(OTHERS) && !other.contains("jira"));
        // MCP plumbing alone doesn't count as "other tools".
        assert!(!render_guide_body(&["tool_search", "look"]).contains(OTHERS));
        // A few of a family are named one by one.
        let few = render_guide_body(&["body__device_list", "body__device_health"]);
        assert!(few.contains("`body__device_list`") && few.contains("`body__device_health`"));
    }

    #[test]
    fn a_starter_gets_the_guide_above_its_notes() {
        let old = format!("{STARTER_TITLE}\n\n{STARTER_NOTES}\n");
        assert_eq!(refreshed(&old, &phone(), false).unwrap(), starter_with_guide(&phone()));
        // CRLF is not an edit, and upstream's cheat sheet is a starter too.
        assert!(refreshed(&old.replace('\n', "\r\n"), &phone(), false).unwrap().starts_with(STARTER_TITLE));
        assert_eq!(refreshed(UPSTREAM_STARTER, &phone(), false).unwrap(), starter_with_guide(&phone()));
        // Already current: nothing to write.
        assert_eq!(refreshed(&starter_with_guide(&phone()), &phone(), true), None);
    }

    #[test]
    fn the_guide_follows_tool_changes_but_never_an_edit() {
        let with_phone = starter_with_guide(&phone());
        let pc = refreshed(&with_phone, &pc_no_memory(), true).unwrap();
        assert!(!pc.contains("My phone") && pc.contains(NOTES_HEADING) && pc.contains(STARTER_NOTES));
        // The owner's notes below the guide survive a refresh.
        let noted = with_phone.replace("file is only for what's particular here.", "file is only for what's particular here.\n- The tablet is \"Moon\".");
        let again = refreshed(&noted, &pc_no_memory(), true).unwrap();
        assert!(again.contains("The tablet is \"Moon\"") && !again.contains("My phone"));
        // A line edited inside the guide makes it theirs.
        let edited = with_phone.replace("how the phone is doing", "how my phone feels");
        assert_eq!(refreshed(&edited, &pc_no_memory(), true), None);
    }

    #[test]
    fn an_edited_tools_md_gets_the_guide_appended_once() {
        let mine = "# TOOLS.md\n\nThe printer is \"Inky\".\n";
        let next = refreshed(mine, &phone(), false).unwrap();
        assert!(next.starts_with(mine.trim_end()) && next.trim_end().ends_with(END));
        // Taken out again (the marker file says it went in once): it stays out.
        assert_eq!(refreshed(mine, &phone(), true), None);
    }

    #[test]
    fn refresh_on_disk_writes_the_marker_once() {
        let dir = tempfile::tempdir().unwrap();
        // No TOOLS.md: left to the seed.
        assert!(!refresh_tools_guide(dir.path(), &phone()).unwrap());
        let path = dir.path().join(TOOLS_FILE);
        std::fs::write(&path, format!("{STARTER_TITLE}\n\n{STARTER_NOTES}\n")).unwrap();
        assert!(refresh_tools_guide(dir.path(), &phone()).unwrap());
        assert!(dir.path().join(GUIDE_ADDED_FILE).exists());
        assert!(!refresh_tools_guide(dir.path(), &phone()).unwrap(), "unchanged tools, no write");
        // The owner deletes the guide: the next start leaves it out.
        std::fs::write(&path, "# TOOLS.md\n\nJust my notes.\n").unwrap();
        assert!(!refresh_tools_guide(dir.path(), &phone()).unwrap());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "# TOOLS.md\n\nJust my notes.\n");
    }

    #[test]
    fn deferred_mcp_tools_count_when_tool_search_is_there() {
        let eager = guide_tool_names(["look"].into_iter(), ["body__sensors_battery"].into_iter());
        assert_eq!(eager, vec!["look".to_string()]);
        let deferred = guide_tool_names(["look", "tool_search"].into_iter(), ["body__sensors_battery"].into_iter());
        assert!(deferred.contains(&"body__sensors_battery".to_string()));
    }

    #[test]
    fn the_seeded_template_is_the_starter_this_recognises() {
        let ctx = crate::agent::personality_templates::TemplateContext::default();
        let seeded = crate::agent::personality_templates::render(TOOLS_FILE, &ctx).unwrap();
        assert!(is_untouched_starter(&seeded), "TOOLS.md template drifted from tools_guide's STARTER_*");
    }
}
