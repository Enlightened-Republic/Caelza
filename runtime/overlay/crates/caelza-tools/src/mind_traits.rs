//! Caelza: the agent's personality reaches the Mind's Traits.
//!
//! The Mind (xanima 0.8.0) keeps an inner life for each agent, and its
//! traits bias it: a `curious` agent gets restless for something new
//! sooner, a `warm` one misses people, a `calm` one takes a bad moment
//! lightly. xanima reads an agent's traits from the brain's own identity
//! field `Traits` (the agent's or the owner's, set with `brain_identity`)
//! and, when that is empty, from `brain.innerLife.traitsByAgent[<agent>]`
//! in the service's `config.json`. This module writes that second place,
//! so it never overrides what the agent or the owner put in the brain.
//!
//! Where the traits come from: the personality the owner picked on the
//! first run (lib/buddy.logic.ts `VIBES`) or the one the Runtime's starter
//! IDENTITY.md gives an agent made anywhere else (patch 0032); and Cael's
//! `shape_agent` when he gives the agent traits of its own. A pick's
//! character words (`upbeat`, `chatty`) stay in IDENTITY.md; the Mind gets
//! the words xanima knows (`cheerful`, `outgoing`, its `TRAIT_EFFECTS`),
//! so they move its needs and moods instead of only being shown.
//!
//! The rules:
//! - only where a Mind is set up on this device (its `config.json` is
//!   there) and its inner life is on: `innerLife` absent or `false` is left
//!   as it is (turning it on is the install's job, and the owner's choice);
//! - never Cael, the guide (the inner life leaves him out);
//! - what Caelza wrote is kept in `caelza-traits.json` beside the config. An
//!   entry that differs from it, or that was removed after Caelza wrote it,
//!   is the owner's and stays; only Caelza's own entry is replaced, so a
//!   reshape moves it and a hand edit wins. An agent is derived once.
//!
//! The service reads `config.json` when it starts, so a change made while
//! the Mind runs takes effect at its next start (the callers say so).
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

/// One personality and what it means to the Mind.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Preset {
    /// lib/buddy.logic.ts's `Vibe.id`; `starter` is the Runtime's own template.
    pub id: &'static str,
    /// The character words IDENTITY.md shows (`- **Traits:** ...`).
    pub traits: [&'static str; 3],
    /// The words the Mind gets: xanima 0.8.0's known traits (`TRAIT_EFFECTS`),
    /// "a little x" for half strength.
    pub mind: [&'static str; 3],
}

/// Every personality an agent can start with. The six are the first run's
/// (lib/buddy.logic.ts `VIBES`, same order); `starter` is the Runtime's
/// IDENTITY.md template (runtime/patches/0032-buddy.patch).
pub static PRESETS: [Preset; 7] = [
    Preset { id: "sunny", traits: ["curious", "upbeat", "chatty"], mind: ["curious", "cheerful", "outgoing"] },
    Preset { id: "dry", traits: ["witty", "honest", "laid-back"], mind: ["dry-humored", "blunt", "calm"] },
    Preset { id: "cozy", traits: ["gentle", "patient", "caring"], mind: ["warm", "steady", "a little sensitive"] },
    Preset { id: "spark", traits: ["bold", "playful", "impulsive"], mind: ["bold", "playful", "chaotic"] },
    Preset { id: "dreamy", traits: ["imaginative", "thoughtful", "whimsical"], mind: ["creative", "allusive", "introverted"] },
    Preset { id: "steady", traits: ["calm", "sharp", "dependable"], mind: ["calm", "sharp", "steady"] },
    Preset { id: "starter", traits: ["curious", "warm", "playful"], mind: ["curious", "warm", "playful"] },
];

/// Most traits Caelza writes for one agent (xanima reads up to 8; 3-5 read best).
pub const MAX_TRAITS: usize = 5;
/// Longest single trait phrase ("a little shy", "checks before claiming").
pub const MAX_TRAIT_CHARS: usize = 40;
/// The agents the Mind's inner life leaves out (api_mind_install.rs `INNER_LIFE_EXCLUDED`).
pub const EXCLUDED: &[&str] = &["cael"];
/// What Caelza wrote, beside the service's `config.json`.
pub const RECORD_FILE: &str = "caelza-traits.json";

/// A trait the way xanima keeps it: lower-case, `'` for a curly quote, only
/// letters, digits, spaces, `'` and `-`, single spaces.
pub fn norm(trait_: &str) -> String {
    let lowered = trait_.to_lowercase().replace('\u{2019}', "'");
    let kept: String = lowered
        .chars()
        .map(|c| if c.is_ascii_lowercase() || c.is_ascii_digit() || c == ' ' || c == '\'' || c == '-' { c } else { ' ' })
        .collect();
    kept.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A list split the way xanima splits the identity field (`,` `;` `·` `/` `|`), normalised, without repeats.
pub fn split_traits(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for part in text.split([',', ';', '\u{b7}', '/', '|']) {
        let t = norm(part);
        if !t.is_empty() && !out.contains(&t) {
            out.push(t);
        }
    }
    out
}

/// The `- **Traits:** ...` line of an IDENTITY.md, split.
pub fn identity_traits(markdown: &str) -> Option<Vec<String>> {
    markdown.lines().find_map(|line| {
        let t = line.trim_start();
        let t = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).unwrap_or(t);
        t.strip_prefix("**Traits:**").map(split_traits).filter(|v| !v.is_empty())
    })
}

fn same_set(a: &[String], b: &[&str]) -> bool {
    a.len() == b.len() && b.iter().all(|w| a.iter().any(|x| x == w))
}

/// The personality an agent's files record: IDENTITY.md's Traits line is one
/// of the presets' (in any order), else the soul the first run wrote says
/// "You are <traits>," (lib/buddy.logic.ts `buddySoul`). None for anything else
/// (Cael's own words, the agent's, the owner's).
pub fn preset_of(identity: Option<&str>, soul: Option<&str>) -> Option<&'static Preset> {
    if let Some(found) = identity.and_then(identity_traits) {
        if let Some(p) = PRESETS.iter().find(|p| same_set(&found, &p.traits)) {
            return Some(p);
        }
    }
    let soul = soul?;
    PRESETS
        .iter()
        .filter(|p| p.id != "starter")
        .find(|p| soul.contains(&format!("You are {},", p.traits.join(", "))))
}

/// What the Mind gets for an agent's files: its preset's words, else nothing.
pub fn mind_traits_for(identity: Option<&str>, soul: Option<&str>) -> Option<Vec<String>> {
    preset_of(identity, soul).map(|p| p.mind.iter().map(|s| s.to_string()).collect())
}

/// Traits someone gave (Cael, through `shape_agent`): a list of strings or
/// one comma-separated string, 1 to `MAX_TRAITS` short one-line phrases.
pub fn clean_traits(v: &Value) -> Result<Vec<String>, String> {
    let raw: Vec<String> = match v {
        Value::String(s) => vec![s.clone()],
        Value::Array(items) => items
            .iter()
            .map(|i| i.as_str().map(str::to_string).ok_or_else(|| "`traits` is a list of short words or phrases".to_string()))
            .collect::<Result<_, _>>()?,
        _ => return Err("`traits` is a list of short words or phrases".to_string()),
    };
    let mut out: Vec<String> = Vec::new();
    for r in &raw {
        if r.chars().any(char::is_control) {
            return Err("each trait is one line".to_string());
        }
        for t in split_traits(r) {
            if t.chars().count() > MAX_TRAIT_CHARS {
                return Err(format!("a trait is a word or a short phrase of at most {MAX_TRAIT_CHARS} characters"));
            }
            if !out.contains(&t) {
                out.push(t);
            }
        }
    }
    if out.is_empty() {
        return Err("`traits` names at least one trait".to_string());
    }
    if out.len() > MAX_TRAITS {
        return Err(format!("at most {MAX_TRAITS} traits; 3 to 5 read best"));
    }
    Ok(out)
}

/// What happened to one agent's traits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// Written into `traitsByAgent` (the Mind takes them at its next start).
    Written,
    /// Already there as Caelza wrote them.
    Unchanged,
    /// The owner's entry (edited or removed after Caelza wrote it): kept.
    KeptOwners,
    /// The inner life is off or not set up here, or the agent is Cael: nothing written.
    Skipped(&'static str),
}

impl Outcome {
    pub fn as_str(&self) -> &'static str {
        match self {
            Outcome::Written => "written",
            Outcome::Unchanged => "unchanged",
            Outcome::KeptOwners => "kept the owner's",
            Outcome::Skipped(why) => *why,
        }
    }
}

fn as_list(v: Option<&Value>) -> Option<Vec<String>> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(norm).filter(|s| !s.is_empty()).collect())
}

/// Put `traits` for `alias` into a parsed `config.json` and the record of what
/// Caelza wrote, by the rules above. The caller saves the config only on
/// `Written` and the record when it changed (on `Unchanged` too, so an entry
/// that already matched counts as ours).
pub fn with_agent_traits(cfg: &mut Value, record: &mut Value, alias: &str, traits: &[String]) -> Outcome {
    let alias = alias.trim();
    if alias.is_empty() || EXCLUDED.iter().any(|e| e.eq_ignore_ascii_case(alias)) {
        return Outcome::Skipped("the guide has no inner life");
    }
    let traits: Vec<String> = traits.iter().map(String::as_str).map(norm).filter(|t| !t.is_empty()).take(MAX_TRAITS).collect();
    if traits.is_empty() {
        return Outcome::Skipped("no traits to write");
    }
    let Some(brain) = cfg.get_mut("brain").and_then(Value::as_object_mut) else {
        return Outcome::Skipped("the inner life is not on in this Mind");
    };
    // `true` and an object both mean on; only an object can hold the traits.
    let (on, flag) = match brain.get("innerLife") {
        Some(Value::Bool(true)) => (true, true),
        Some(Value::Object(_)) => (true, false),
        _ => (false, false),
    };
    if !on {
        return Outcome::Skipped("the inner life is not on in this Mind");
    }
    if flag {
        brain.insert("innerLife".to_string(), json!({"enabled": true}));
    }
    let Some(inner) = brain.get_mut("innerLife").and_then(Value::as_object_mut) else {
        return Outcome::Skipped("the inner life is not on in this Mind");
    };
    let by = inner.entry("traitsByAgent").or_insert_with(|| json!({}));
    if !by.is_object() {
        return Outcome::KeptOwners;
    }
    let by = by.as_object_mut().expect("an object");
    let key = by.keys().find(|k| k.eq_ignore_ascii_case(alias)).cloned().unwrap_or_else(|| alias.to_string());
    let current = as_list(by.get(&key)).filter(|l| !l.is_empty());

    if !record.is_object() {
        *record = json!({"version": 1, "agents": {}});
    }
    let rec = record.as_object_mut().expect("an object");
    let agents = rec.entry("agents").or_insert_with(|| json!({}));
    if !agents.is_object() {
        *agents = json!({});
    }
    let agents = agents.as_object_mut().expect("an object");
    let ours = as_list(agents.get(alias));

    match (&current, &ours) {
        // Caelza wrote one, and what is there now is not it (edited or removed): the owner's.
        (Some(c), Some(o)) if c != o => return Outcome::KeptOwners,
        (None, Some(_)) => return Outcome::KeptOwners,
        // An entry Caelza never wrote: the owner's, unless it is already these.
        (Some(c), None) if *c != traits => return Outcome::KeptOwners,
        _ => {}
    }
    if current.as_ref() == Some(&traits) {
        agents.insert(alias.to_string(), json!(traits));
        return Outcome::Unchanged;
    }
    by.insert(key, json!(traits));
    agents.insert(alias.to_string(), json!(traits));
    Outcome::Written
}

// --- the files ------------------------------------------------------------------

fn home_dir() -> Option<PathBuf> {
    let order: [&str; 2] = if cfg!(windows) { ["USERPROFILE", "HOME"] } else { ["HOME", "USERPROFILE"] };
    order.iter().find_map(|key| std::env::var_os(key).filter(|h| !h.is_empty())).map(PathBuf::from)
}

/// The service root the way the service finds it (caelza-gateway
/// `api_mind_share::service_root`, the same rule): `$XANIMA_SERVICE_ROOT`,
/// else `~/.xanima/service`, else an un-migrated `~/.sharpwave/service`.
pub fn service_root() -> PathBuf {
    if let Some(root) = std::env::var("XANIMA_SERVICE_ROOT").ok().map(|r| r.trim().to_string()).filter(|r| !r.is_empty()) {
        return PathBuf::from(root);
    }
    let home = std::env::var_os("XANIMA_HOME_OVERRIDE")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
        .or_else(home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let neu = home.join(".xanima");
    let old = home.join(".sharpwave");
    let data = if neu.is_dir() { neu } else if old.is_dir() { old } else { neu };
    data.join("service")
}

fn read_object(path: &Path) -> Result<Option<Value>, String> {
    match std::fs::read_to_string(path) {
        Ok(raw) => {
            let v: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|e| format!("{} is not JSON: {e}", path.display()))?;
            if v.is_object() { Ok(Some(v)) } else { Err(format!("{} is not a JSON object", path.display())) }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("reading {}: {e}", path.display())),
    }
}

fn write_object(path: &Path, v: &Value) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| format!("{} has no parent", path.display()))?;
    let tmp = parent.join(format!(".{}.{}.tmp", path.file_name().and_then(|n| n.to_str()).unwrap_or("file"), std::process::id()));
    let text = serde_json::to_string_pretty(v).map_err(|e| e.to_string())? + "\n";
    std::fs::write(&tmp, text.as_bytes()).map_err(|e| format!("writing {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("renaming into {}: {e}", path.display())
    })
}

/// Write `traits` for `alias` into the Mind at `root` (its `config.json` and
/// Caelza's record beside it). A root with no `config.json` is no Mind set up
/// on this device: nothing is created there.
pub fn sync(root: &Path, alias: &str, traits: &[String]) -> Result<Outcome, String> {
    let config = root.join("config.json");
    let Some(mut cfg) = read_object(&config)? else {
        return Ok(Outcome::Skipped("no Mind is set up on this device"));
    };
    let record_path = root.join(RECORD_FILE);
    let mut record = read_object(&record_path)?.unwrap_or_else(|| json!({"version": 1, "agents": Map::new()}));
    let before = record.clone();
    let outcome = with_agent_traits(&mut cfg, &mut record, alias, traits);
    if outcome == Outcome::Written {
        write_object(&config, &cfg)?;
    }
    if record != before {
        write_object(&record_path, &record)?;
    }
    Ok(outcome)
}

/// The traits an agent's workspace records (its IDENTITY.md, else its
/// SOUL.md), written into the Mind at `root`. None when the files record no
/// personality the Mind knows (nothing is written then).
pub fn sync_from_workspace(root: &Path, alias: &str, workspace: &Path) -> Result<Option<(Vec<String>, Outcome)>, String> {
    let identity = std::fs::read_to_string(workspace.join("IDENTITY.md")).ok();
    let soul = std::fs::read_to_string(workspace.join("SOUL.md")).ok();
    let Some(traits) = mind_traits_for(identity.as_deref(), soul.as_deref()) else {
        return Ok(None);
    };
    let outcome = sync(root, alias, &traits)?;
    Ok(Some((traits, outcome)))
}

/// One line per agent for a log or a tool's reply.
pub fn report(alias: &str, traits: &[String], outcome: &Outcome) -> Value {
    json!({"agent": alias, "traits": traits, "outcome": outcome.as_str()})
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static N: AtomicUsize = AtomicUsize::new(0);

    fn root() -> PathBuf {
        let root = std::env::temp_dir().join(format!("caelza-traits-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn on() -> Value {
        json!({"brain": {"innerLife": {"excludeAgents": ["cael"]}}})
    }

    const SUNNY_ID: &str = "# IDENTITY.md — Who Am I?\n\n- **Name:** Pip\n- **Creature:** a bright little sprite\n- **Vibe:** sunny\n- **Traits:** curious, upbeat, chatty\n- **Quirk:** asks one question too many\n";

    #[test]
    fn every_preset_maps_to_three_words_the_mind_knows() {
        // xanima 0.8.0's TRAIT_EFFECTS keys (and its softener "a little").
        let known = [
            "curious", "social", "warm", "outgoing", "introverted", "playful", "creative", "driven", "ambitious", "independent",
            "perfectionist", "calm", "steady", "sensitive", "intense", "cheerful", "optimistic", "cautious", "bold", "energetic",
            "tireless", "restless", "loyal", "petty", "vain", "blunt", "sharp", "direct", "precise", "exacting", "allusive",
            "amused", "dry-humored", "protective", "careful", "tinkerer", "builder", "chaotic",
        ];
        for p in PRESETS {
            for w in p.mind {
                let base = w.strip_prefix("a little ").unwrap_or(w);
                assert!(known.contains(&base), "{}: {w}", p.id);
                assert_eq!(norm(w), w);
            }
        }
        let ids: Vec<&str> = PRESETS.iter().map(|p| p.id).collect();
        assert_eq!(ids, ["sunny", "dry", "cozy", "spark", "dreamy", "steady", "starter"]);
    }

    #[test]
    fn the_files_name_the_preset_or_nothing() {
        assert_eq!(preset_of(Some(SUNNY_ID), None).map(|p| p.id), Some("sunny"));
        assert_eq!(mind_traits_for(Some(SUNNY_ID), None), Some(words(&["curious", "cheerful", "outgoing"])));
        let shuffled = SUNNY_ID.replace("curious, upbeat, chatty", "Chatty; curious , upbeat");
        assert_eq!(preset_of(Some(&shuffled), None).map(|p| p.id), Some("sunny"));
        let starter = "- **Traits:** curious, warm, playful\n";
        assert_eq!(preset_of(Some(starter), None).map(|p| p.id), Some("starter"));
        let own = SUNNY_ID.replace("curious, upbeat, chatty", "grumpy, loves cats");
        assert_eq!(preset_of(Some(&own), None), None, "the owner's own words are not a preset");
        let soul = "You are **Pip**, a sprite. Your vibe: sunny. You are gentle, patient, caring,\nthe kind who notices.";
        assert_eq!(preset_of(None, Some(soul)).map(|p| p.id), Some("cozy"));
        assert_eq!(preset_of(Some("- **Name:** main\n"), Some("I talk plainly.")), None);
        assert_eq!(identity_traits("- **Traits:**   \n"), None);
    }

    #[test]
    fn given_traits_are_short_phrases() {
        assert_eq!(clean_traits(&json!(["Curious", "a little shy", "curious"])).unwrap(), words(&["curious", "a little shy"]));
        assert_eq!(clean_traits(&json!("warm, dry-humored; steady")).unwrap(), words(&["warm", "dry-humored", "steady"]));
        assert!(clean_traits(&json!([])).is_err());
        assert!(clean_traits(&json!(["a", "b", "c", "d", "e", "f"])).is_err());
        assert!(clean_traits(&json!(["x".repeat(MAX_TRAIT_CHARS + 1)])).is_err());
        assert!(clean_traits(&json!(["two\nlines"])).is_err());
        assert!(clean_traits(&json!(3)).is_err());
    }

    #[test]
    fn traits_go_in_once_and_an_owners_entry_stays() {
        let t = words(&["curious", "cheerful", "outgoing"]);
        let mut cfg = on();
        let mut rec = Value::Null;
        assert_eq!(with_agent_traits(&mut cfg, &mut rec, "main", &t), Outcome::Written);
        assert_eq!(cfg["brain"]["innerLife"]["traitsByAgent"]["main"], json!(t));
        assert_eq!(cfg["brain"]["innerLife"]["excludeAgents"], json!(["cael"]), "the rest of the block stays");
        assert_eq!(rec["agents"]["main"], json!(t));
        assert_eq!(with_agent_traits(&mut cfg, &mut rec, "main", &t), Outcome::Unchanged);
        // A reshape moves Caelza's own entry.
        let r = words(&["warm", "a little shy"]);
        assert_eq!(with_agent_traits(&mut cfg, &mut rec, "main", &r), Outcome::Written);
        assert_eq!(cfg["brain"]["innerLife"]["traitsByAgent"]["main"], json!(r));
        // The owner edits it: theirs from then on.
        cfg["brain"]["innerLife"]["traitsByAgent"]["main"] = json!(["grumpy"]);
        assert_eq!(with_agent_traits(&mut cfg, &mut rec, "main", &t), Outcome::KeptOwners);
        assert_eq!(cfg["brain"]["innerLife"]["traitsByAgent"]["main"], json!(["grumpy"]));
        // The owner removes it: it stays removed.
        cfg["brain"]["innerLife"]["traitsByAgent"].as_object_mut().unwrap().remove("main");
        assert_eq!(with_agent_traits(&mut cfg, &mut rec, "main", &t), Outcome::KeptOwners);
        assert!(cfg["brain"]["innerLife"]["traitsByAgent"].get("main").is_none());
        // An entry Caelza never wrote is the owner's (matched case-insensitively, as xanima does).
        let mut cfg = json!({"brain": {"innerLife": {"traitsByAgent": {"Main": ["stubborn"]}}}});
        let mut rec = Value::Null;
        assert_eq!(with_agent_traits(&mut cfg, &mut rec, "main", &t), Outcome::KeptOwners);
        assert_eq!(cfg["brain"]["innerLife"]["traitsByAgent"], json!({"Main": ["stubborn"]}));
    }

    #[test]
    fn off_absent_and_cael_are_left_alone() {
        let t = words(&["curious"]);
        let mut rec = Value::Null;
        for cfg in [json!({}), json!({"brain": {}}), json!({"brain": {"innerLife": false}})] {
            let mut c = cfg.clone();
            assert!(matches!(with_agent_traits(&mut c, &mut rec, "main", &t), Outcome::Skipped(_)));
            assert_eq!(c, cfg, "nothing turns the inner life on");
        }
        let mut c = json!({"brain": {"innerLife": true}});
        assert_eq!(with_agent_traits(&mut c, &mut rec, "main", &t), Outcome::Written);
        assert_eq!(c["brain"]["innerLife"], json!({"enabled": true, "traitsByAgent": {"main": ["curious"]}}));
        let mut c = on();
        assert!(matches!(with_agent_traits(&mut c, &mut rec, "Cael", &t), Outcome::Skipped(_)));
        assert!(c["brain"]["innerLife"].get("traitsByAgent").is_none());
    }

    #[test]
    fn sync_writes_the_files_only_where_a_mind_is_set_up() {
        let root = root();
        let t = words(&["calm", "sharp", "steady"]);
        assert!(matches!(sync(&root, "main", &t).unwrap(), Outcome::Skipped(_)));
        assert!(!root.join("config.json").exists() && !root.join(RECORD_FILE).exists(), "no Mind is made");
        std::fs::write(root.join("config.json"), "\u{feff}{\"tailnetHosts\": [\"100.64.0.2\"], \"brain\": {\"innerLife\": {\"excludeAgents\": [\"cael\"]}}}").unwrap();
        assert_eq!(sync(&root, "main", &t).unwrap(), Outcome::Written);
        let cfg: Value = serde_json::from_str(&std::fs::read_to_string(root.join("config.json")).unwrap()).unwrap();
        assert_eq!(cfg["tailnetHosts"], json!(["100.64.0.2"]));
        assert_eq!(cfg["brain"]["innerLife"]["traitsByAgent"]["main"], json!(t));
        let rec: Value = serde_json::from_str(&std::fs::read_to_string(root.join(RECORD_FILE)).unwrap()).unwrap();
        assert_eq!(rec["agents"]["main"], json!(t));
        let ws = root.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::write(ws.join("IDENTITY.md"), SUNNY_ID).unwrap();
        let (traits, outcome) = sync_from_workspace(&root, "pip", &ws).unwrap().unwrap();
        assert_eq!(traits, words(&["curious", "cheerful", "outgoing"]));
        assert_eq!(outcome, Outcome::Written);
        std::fs::write(ws.join("IDENTITY.md"), "- **Traits:** grumpy\n").unwrap();
        assert!(sync_from_workspace(&root, "zed", &ws).unwrap().is_none());
    }
}
