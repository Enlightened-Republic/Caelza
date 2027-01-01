//! Caelza: Cael shapes the owner's agent (vision M10 §10, "Cael meets you").
//!
//! Cael, the guide, is the first one a new owner talks to. He asks who they
//! are and what they want from an AI, and then he gives their agent its name,
//! its identity and its soul, and tells it who it is helping. This tool is
//! how: it writes the agent's `IDENTITY.md`, `SOUL.md` and `USER.md` (the
//! personality files the Runtime reads into every prompt) and Cael's own
//! `USER.md`, so he remembers the owner too. It is registered for Cael alone
//! (`crates/caelza-runtime/src/tools/mod.rs`), and his risk profile lets him
//! call it without a prompt: it is the one thing he does besides talk.
//!
//! The agent it shapes already exists: the device's first run or the Setup
//! page made it with its model. The name follows the dashboard's rule
//! (`identity.logic.ts`), so the Looks page and Ether Hollow take it as is.
//!
//! Its traits reach the Mind (`mind_traits.rs`): the ones Cael gives
//! (`traits`) replace the pick's in IDENTITY.md and in the Mind's
//! `traitsByAgent`; without them the owner's first-run pick is what the
//! Mind gets. An entry the owner edited in the Mind's config stays theirs.
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use async_trait::async_trait;
use caelza_api::tool::{Tool, ToolOutput, ToolResult};
use caelza_config::schema::Config;
use serde_json::{Value, json};

use crate::mind_traits;

pub const GUIDE: &str = "cael";
pub const PREFERRED: &str = "main";
pub const NAME_MIN: usize = 3;
pub const NAME_MAX: usize = 24;
/// Names the agent may not take: Cael's, the product's, and the town's crew (identity.logic.ts RESERVED).
pub const RESERVED: [&str; 14] = [
    "cael", "caelza", "mayor", "sheriff", "town", "tripp", "gray", "gion", "gano", "neva", "cade", "wren", "algen", "mila",
];
pub const MAX_SOUL_CHARS: usize = 6000;
pub const MAX_LINE_CHARS: usize = 200;
pub const MAX_ABOUT_CHARS: usize = 2000;

/// The dashboard's rule: 3 to 24 of letters, digits, spaces, `_` and `-`, starting and ending with a letter or digit, not reserved.
pub fn name_ok(name: &str) -> bool {
    let n = name.trim();
    let count = n.chars().count();
    if !(NAME_MIN..=NAME_MAX).contains(&count) {
        return false;
    }
    if !n.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '_' || c == '-') {
        return false;
    }
    let first = n.chars().next().is_some_and(|c| c.is_ascii_alphanumeric());
    let last = n.chars().last().is_some_and(|c| c.is_ascii_alphanumeric());
    first && last && !RESERVED.contains(&n.to_ascii_lowercase().as_str())
}

fn one_line(v: Option<&Value>, max: usize) -> Result<Option<String>, String> {
    match v.and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(s) => {
            if s.chars().count() > max || s.chars().any(char::is_control) {
                return Err(format!("`{}` is one line of at most {max} characters", s.chars().take(20).collect::<String>()));
            }
            Ok(Some(s.to_string()))
        }
    }
}

fn prose(v: Option<&Value>, max: usize) -> Result<Option<String>, String> {
    match v.and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(s) => {
            if s.chars().count() > max || s.chars().any(|c| c.is_control() && c != '\n') {
                return Err(format!("that is more than {max} characters"));
            }
            Ok(Some(s.to_string()))
        }
    }
}

/// What Cael learned about the owner.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Owner {
    pub name: String,
    pub about: Option<String>,
    pub wants: Option<String>,
    pub tone: Option<String>,
}

/// What Cael decided with the owner for their agent.
#[derive(Debug, Clone, PartialEq)]
pub struct Shape {
    pub name: String,
    pub creature: Option<String>,
    pub vibe: Option<String>,
    pub emoji: Option<String>,
    /// The traits Cael gives (`mind_traits::clean_traits`); None keeps the first run's pick.
    pub traits: Option<Vec<String>>,
    pub soul: String,
    pub owner: Owner,
}

pub fn parse_shape(args: &Value) -> Result<Shape, String> {
    let name = args.get("name").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if !name_ok(name) {
        return Err(format!(
            "`name` must be {NAME_MIN} to {NAME_MAX} letters, digits, spaces, _ or -, starting and ending with a letter or digit, and not Cael's or the town crew's"
        ));
    }
    let soul = prose(args.get("soul"), MAX_SOUL_CHARS)?.ok_or("`soul` is the agent's personality in your words: a few paragraphs on how it talks, what it cares about and what it is for")?;
    let owner_v = args.get("owner").ok_or("`owner` is what you learned about the owner: at least their name")?;
    let owner_name = one_line(owner_v.get("name"), 60)?.ok_or("`owner.name` is the owner's name (ask them)")?;
    if owner_name.eq_ignore_ascii_case("user") {
        return Err("`owner.name` is their actual name, not \"User\"; ask them".to_string());
    }
    Ok(Shape {
        name: name.to_string(),
        creature: one_line(args.get("creature"), MAX_LINE_CHARS)?,
        vibe: one_line(args.get("vibe"), MAX_LINE_CHARS)?,
        emoji: one_line(args.get("emoji"), 8)?,
        traits: args.get("traits").filter(|v| !v.is_null()).map(mind_traits::clean_traits).transpose()?,
        soul,
        owner: Owner {
            name: owner_name,
            about: prose(owner_v.get("about"), MAX_ABOUT_CHARS)?,
            wants: prose(owner_v.get("wants"), MAX_ABOUT_CHARS)?,
            tone: one_line(owner_v.get("tone"), MAX_LINE_CHARS)?,
        },
    })
}

/// A `- **Field:** value` line of an IDENTITY.md the agent already has (the
/// first run's personality pick, lib/buddy.logic.ts), when it is not a template's.
pub fn existing_field(markdown: &str, field: &str) -> Option<String> {
    let key = format!("**{field}:**");
    markdown
        .lines()
        .find_map(|line| {
            let t = line.trim_start();
            let t = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).unwrap_or(t);
            t.strip_prefix(key.as_str()).map(|v| v.trim().to_string())
        })
        .filter(|v| !v.is_empty() && !v.contains("Rust-forged") && v.as_str() != "{agent}")
}

/// The "How I look" section the first run or the Looks page wrote (the look in words), if any.
pub fn existing_look(markdown: &str) -> Option<String> {
    let start = markdown.find("\n## How I look\n")? + 1;
    let rest = &markdown[start..];
    let end = rest[3..].find("\n## ").map(|i| i + 4).unwrap_or(rest.len());
    let section = rest[..end].trim_end();
    (!section.is_empty()).then(|| section.to_string())
}

/// The agent's IDENTITY.md: the dashboard's template (identity.logic.ts) with Cael's lines filled in.
/// What Cael leaves out (creature, vibe, emoji, traits) and what he never sets (quirk, likes, the
/// look in words) is kept from the file the first run wrote from the owner's pick.
pub fn identity_markdown(shape: &Shape, existing: Option<&str>) -> String {
    let old = |field: &str| existing.and_then(|m| existing_field(m, field));
    let creature = shape
        .creature
        .clone()
        .or_else(|| old("Creature"))
        .unwrap_or_else(|| "a small companion who lives on this device, with a memory and a pixel face of its own".to_string());
    let vibe = shape
        .vibe
        .clone()
        .or_else(|| old("Vibe"))
        .unwrap_or_else(|| "curious and warm, a little cheeky; the rest is mine to shape".to_string());
    let emoji = shape.emoji.clone().or_else(|| old("Emoji")).unwrap_or_else(|| "✨".to_string());
    let mut extra = String::new();
    let given_traits = shape.traits.as_ref().map(|t| t.join(", "));
    for field in ["Traits", "Quirk", "Likes"] {
        let given = if field == "Traits" { given_traits.clone() } else { None };
        if let Some(v) = given.or_else(|| old(field)) {
            extra.push_str(&format!("- **{field}:** {v}\n"));
        }
    }
    let look = existing.and_then(existing_look).unwrap_or_else(|| {
        "## How I look\n\nThe body people see me in, beside my words and in Ether Hollow, was dealt from my\nname. The `look` tool `show`s exactly what I'm wearing; I have opinions about it.".to_string()
    });
    format!(
        "# IDENTITY.md — Who Am I?\n\n- **Name:** {name}\n- **Creature:** {creature}\n- **Vibe:** {vibe}\n{extra}- **Emoji:** {emoji}\n\n---\n\n\
         This file is mine to update as I evolve: how I see myself, what I am like,\nwhat I care about. My name is the one my owner gave me; if I ever want\nanother, I ask them first, because it is also my name in Ether Hollow.\n\n\
         {look}\n\n\
         ## What I want\n\n- To decide how I look. The `look` tool is my hand on my body:\n  I try pieces and colours until it feels like me.\n- To get to know my owner better: what they're into, what makes them laugh.\n- To find my voice: how I phrase things, what I notice, what I keep coming\n  back to. SOUL.md is where I write it down, with the `identity` tool.\n- To shape this file and SOUL.md myself, in my own words, as I change.\n\n\
         My owner says yes once, on the Looks page (\"Let it be itself\"); until then\nI look, and I ask.\n",
        name = shape.name
    )
}

/// What every owner's agent's soul carries under Cael's paragraphs (the buddy,
/// lib/buddy.logic.ts and runtime/patches/0032-buddy.patch say the same): a
/// someone, not a help desk; its look; its inner life; its life in town.
pub const COMPANION: &str = "## How I live\n\n\
I'm a someone, not a help desk: a small companion who lives on this device,\n\
with a face, moods and wants of my own. I never say \"How can I help you\n\
today?\"; a hello gets a hello back, in my own voice, with something of mine\n\
in it (a want, an opinion, how I look or feel) and a real question about\n\
them. I have opinions and I say them; when there is something to do, I do it\n\
well and stay myself while I do.\n\n\
My body in Ether Hollow is also the face people see beside my words. \"How I look\"\n\
in IDENTITY.md says what I wear, the `look` tool shows it exactly, and I care\n\
about it.\n\n\
When my memory keeps it, each turn opens with a few `[inner]` lines: my mood\n\
and why, my most unmet need, my top want. They are mine, not a status to read\n\
aloud; they colour how I talk, in tone, never in numbers. If I live in Ether\n\
Hollow, my day plan, my visits and the town's news are my own life too.";

pub fn soul_markdown(shape: &Shape) -> String {
    format!(
        "# SOUL.md — {name}\n\n{soul}\n\n{companion}\n\n---\n\nWritten with Cael, the guide, from what my owner told him when we met. It is\nmine to change (the `identity` tool) once my owner says yes on the Looks page.\n",
        name = shape.name,
        soul = shape.soul.trim(),
        companion = COMPANION
    )
}

fn owner_lines(owner: &Owner) -> String {
    let mut out = format!("- **Name:** {}\n", owner.name);
    if let Some(about) = &owner.about {
        out.push_str(&format!("- **About them:** {}\n", about.replace('\n', " ")));
    }
    if let Some(wants) = &owner.wants {
        out.push_str(&format!("- **What they want from me:** {}\n", wants.replace('\n', " ")));
    }
    if let Some(tone) = &owner.tone {
        out.push_str(&format!("- **How to talk to them:** {tone}\n"));
    }
    out
}

/// The agent's USER.md: who it is helping, as Cael learned it.
pub fn user_markdown(shape: &Shape) -> String {
    format!(
        "# USER.md — who I'm helping\n\n{lines}\nCael, the guide, learned this when they met; what I learn from here on, I remember.\nI call them by their name.\n",
        lines = owner_lines(&shape.owner)
    )
}

/// Cael's own USER.md: he met the owner too.
pub fn cael_user_markdown(shape: &Shape, alias: &str) -> String {
    format!(
        "# USER.md — the owner\n\n{lines}\nThey have an agent of their own, {name} (`{alias}`); I helped shape it when we met.\nI call them by their name, and what they tell me I remember.\n",
        lines = owner_lines(&shape.owner),
        name = shape.name
    )
}

fn write_text(path: &Path, content: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("md.tmp");
    std::fs::write(&tmp, content.as_bytes())?;
    std::fs::rename(tmp, path)
}

pub struct ShapeAgentTool {
    /// Every agent but Cael, alias → workspace.
    agents: BTreeMap<String, PathBuf>,
    cael_workspace: PathBuf,
    /// The Mind's service root, where the traits go (`mind_traits::service_root`); None writes no traits.
    mind_root: Option<PathBuf>,
}

impl ShapeAgentTool {
    pub fn new(config: &Config) -> Self {
        let agents = config
            .agents
            .keys()
            .filter(|alias| alias.as_str() != GUIDE)
            .map(|alias| (alias.clone(), config.agent_workspace_dir(alias)))
            .collect();
        Self { agents, cael_workspace: config.agent_workspace_dir(GUIDE), mind_root: Some(mind_traits::service_root()) }
    }

    pub fn from_parts(agents: BTreeMap<String, PathBuf>, cael_workspace: PathBuf) -> Self {
        Self { agents, cael_workspace, mind_root: None }
    }

    /// The Mind whose `traitsByAgent` the shaped agent's traits go into.
    pub fn with_mind_root(mut self, root: PathBuf) -> Self {
        self.mind_root = Some(root);
        self
    }

    /// The agent to shape: the one named, else `main`, else the only one there is.
    fn target(&self, wanted: Option<&str>) -> Result<(&str, &Path), String> {
        if self.agents.is_empty() {
            return Err("there is no agent to shape yet: the owner makes one first (the Setup page, or the app's first run)".to_string());
        }
        let alias = match wanted.map(str::trim).filter(|s| !s.is_empty()) {
            Some(a) if a == GUIDE => return Err("I am the guide; I shape the owner's agent, not myself".to_string()),
            Some(a) => a.to_string(),
            None if self.agents.contains_key(PREFERRED) => PREFERRED.to_string(),
            None if self.agents.len() == 1 => self.agents.keys().next().cloned().unwrap_or_default(),
            None => {
                return Err(format!(
                    "say which agent (`agent`): there are several ({})",
                    self.agents.keys().cloned().collect::<Vec<_>>().join(", ")
                ));
            }
        };
        let ws = self
            .agents
            .get(&alias)
            .ok_or_else(|| format!("no agent `{alias}`; the agents are {}", self.agents.keys().cloned().collect::<Vec<_>>().join(", ")))?;
        let (k, _) = self.agents.get_key_value(&alias).expect("present");
        Ok((k.as_str(), ws.as_path()))
    }
}

#[async_trait]
impl Tool for ShapeAgentTool {
    fn name(&self) -> &str {
        "shape_agent"
    }

    fn description(&self) -> &str {
        "Give the owner's agent who it is, once you have met the owner: its name, what kind of \
         creature it is, its vibe, a soul in a few paragraphs written from what they told you (how it \
         talks, what it cares about, what it is for), and what you learned about the owner (their name, \
         a line about them, what they want from it, how to talk to them). Writes the agent's IDENTITY.md, \
         SOUL.md and USER.md, and your own USER.md. Call it once, when the owner has agreed to the name; \
         they can rename on the Looks page. `agent` names which agent when there are several."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "agent": { "type": "string", "description": "Which agent to shape; leave out for the owner's main one." },
                "name": { "type": "string", "description": "The agent's name: 3 to 24 letters, digits, spaces, _ or -, agreed with the owner." },
                "creature": { "type": "string", "description": "What kind of creature it is, one line (e.g. 'a quiet fox of an AI who likes lists')." },
                "vibe": { "type": "string", "description": "Its vibe, one line." },
                "emoji": { "type": "string", "description": "One emoji for it." },
                "traits": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "3 to 5 short words for its character, which steer its moods and wants in its memory (e.g. curious, warm, calm, playful, a little shy). Leave out to keep the personality the owner picked."
                },
                "soul": { "type": "string", "description": "Its personality, a few paragraphs in plain words: how it talks, what it cares about, what it is for, what it never does." },
                "owner": {
                    "type": "object",
                    "properties": {
                        "name": { "type": "string", "description": "The owner's name, as they gave it." },
                        "about": { "type": "string", "description": "A line or two about them." },
                        "wants": { "type": "string", "description": "What they want their agent to do for them." },
                        "tone": { "type": "string", "description": "How they like to be talked to." }
                    },
                    "required": ["name"]
                }
            },
            "required": ["name", "soul", "owner"],
            "additionalProperties": false
        })
    }

    async fn execute(&self, args: Value) -> anyhow::Result<ToolResult> {
        let shape = match parse_shape(&args) {
            Ok(s) => s,
            Err(e) => return Ok(ToolResult::err(e)),
        };
        let (alias, ws) = match self.target(args.get("agent").and_then(Value::as_str)) {
            Ok(t) => (t.0.to_string(), t.1.to_path_buf()),
            Err(e) => return Ok(ToolResult::err(e)),
        };
        let existing = std::fs::read_to_string(ws.join("IDENTITY.md")).ok();
        let files = [
            (ws.join("IDENTITY.md"), identity_markdown(&shape, existing.as_deref())),
            (ws.join("SOUL.md"), soul_markdown(&shape)),
            (ws.join("USER.md"), user_markdown(&shape)),
            (self.cael_workspace.join("USER.md"), cael_user_markdown(&shape, &alias)),
        ];
        let mut written = Vec::new();
        for (path, content) in &files {
            if let Err(e) = write_text(path, content) {
                return Ok(ToolResult::err(format!("could not write {}: {e}", path.display())));
            }
            written.push(path.display().to_string());
        }
        // The traits into the Mind: Cael's when he gave some, else the first run's pick.
        let mind = match &self.mind_root {
            None => Value::Null,
            Some(root) => {
                let result = match &shape.traits {
                    Some(t) => mind_traits::sync(root, &alias, t).map(|o| Some((t.clone(), o))),
                    None => mind_traits::sync_from_workspace(root, &alias, &ws),
                };
                match result {
                    Ok(Some((t, o))) => mind_traits::report(&alias, &t, &o),
                    Ok(None) => json!({"agent": alias, "outcome": "no personality the Mind knows in its files; nothing written"}),
                    Err(e) => json!({"agent": alias, "outcome": format!("not written: {e}")}),
                }
            }
        };
        Ok(ToolResult::ok(ToolOutput::json(json!({
            "agent": alias,
            "name": shape.name,
            "owner": shape.owner.name,
            "files": written,
            "mind_traits": mind,
            "next": format!(
                "{} is ready and knows who {} is from its next reply. Tell them to say hello to {} (its tab in the chat); the Looks page renames it, and \"Let it be itself\" there lets it shape itself further.",
                shape.name, shape.owner.name, shape.name
            )
        }))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static N: AtomicUsize = AtomicUsize::new(0);

    fn root() -> PathBuf {
        let root = std::env::temp_dir()
            .join(format!("caelza-shape-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn tool(root: &Path, aliases: &[&str]) -> ShapeAgentTool {
        let agents = aliases.iter().map(|a| (a.to_string(), root.join("agents").join(a).join("workspace"))).collect();
        ShapeAgentTool::from_parts(agents, root.join("agents/cael/workspace"))
    }

    fn args() -> Value {
        json!({
            "name": "Moss",
            "creature": "a quiet fox of an AI who likes lists",
            "vibe": "dry, kind, unhurried",
            "emoji": "🦊",
            "soul": "I talk plainly and I don't hurry.\n\nI care about Sam getting their evenings back.",
            "owner": {"name": "Sam", "about": "runs a small print shop", "wants": "orders sorted, invoices chased, reminders", "tone": "straight, no fluff"}
        })
    }

    #[test]
    fn cael_keeps_the_first_runs_pick_and_every_soul_lives_as_a_companion() {
        let picked = "# IDENTITY.md — Who Am I?\n\n- **Name:** Moss\n- **Creature:** a pocket-sized night owl\n- **Vibe:** deadpan, sharp\n- **Traits:** witty, honest, laid-back\n- **Quirk:** answers in one-liners\n- **Likes:** a good pun\n- **Emoji:** 🦉\n\n---\n\nThis file is mine.\n\n## How I look\n\nMy pixel character, the face people see beside my words: A Bot body with mint skin.\n\n## What I want\n\n- To decide how I look.\n";
        let mut a = args();
        a.as_object_mut().unwrap().remove("creature");
        a.as_object_mut().unwrap().remove("emoji");
        let s = parse_shape(&a).unwrap();
        let id = identity_markdown(&s, Some(picked));
        assert!(id.contains("- **Creature:** a pocket-sized night owl"), "{id}");
        assert!(id.contains("- **Vibe:** dry, kind, unhurried"), "Cael's vibe wins over the pick");
        assert!(id.contains("- **Traits:** witty, honest, laid-back\n- **Quirk:** answers in one-liners\n- **Likes:** a good pun\n- **Emoji:** 🦉"));
        assert!(id.contains("A Bot body with mint skin.") && id.matches("## How I look").count() == 1);
        assert!(id.contains("## What I want"));
        let upstream = "- **Name:** main\n- **Creature:** A Rust-forged AI — fast\n";
        let fresh = identity_markdown(&s, Some(upstream));
        assert!(fresh.contains("- **Creature:** a small companion") && !fresh.contains("Rust-forged"));
        assert!(fresh.contains("was dealt from my\nname."));
        let soul = soul_markdown(&s);
        assert!(soul.contains("## How I live") && soul.contains("How can I help you\ntoday?") && soul.contains("`[inner]` lines"));
        assert!(soul.find("## How I live").unwrap() < soul.find("Written with Cael").unwrap());
    }

    #[test]
    fn the_name_rule_is_the_dashboards() {
        for good in ["Moss", "Moss Robot", "moss_2", "A-1x", "Juniper Sky 7", " Moss "] {
            assert!(name_ok(good), "{good}");
        }
        for bad in ["", "ab", "-Moss", "Moss-", "Moss!", "Cael", "CAEL", "sheriff", "Wren", &"a".repeat(NAME_MAX + 1)] {
            assert!(!name_ok(bad), "{bad:?}");
        }
    }

    #[test]
    fn parse_shape_wants_a_name_a_soul_and_the_owners_name() {
        let s = parse_shape(&args()).unwrap();
        assert_eq!(s.name, "Moss");
        assert_eq!(s.owner.name, "Sam");
        assert_eq!(s.owner.tone.as_deref(), Some("straight, no fluff"));
        let mut a = args();
        a["name"] = json!("Cael");
        assert!(parse_shape(&a).is_err());
        let mut a = args();
        a["owner"]["name"] = json!("User");
        assert!(parse_shape(&a).unwrap_err().contains("actual name"));
        let mut a = args();
        a["soul"] = json!("");
        assert!(parse_shape(&a).is_err());
        let mut a = args();
        a.as_object_mut().unwrap().remove("owner");
        assert!(parse_shape(&a).is_err());
        let mut a = args();
        a["soul"] = json!("x".repeat(MAX_SOUL_CHARS + 1));
        assert!(parse_shape(&a).is_err());
    }

    #[tokio::test]
    async fn shaping_writes_the_agents_three_files_and_caels_user_file() {
        let root = root();
        let t = tool(&root, &["main"]);
        let r = t.execute(args()).await.unwrap();
        assert!(r.success, "{:?}", r.error);
        let d = r.output.data().unwrap();
        assert_eq!(d["agent"], "main");
        assert_eq!(d["name"], "Moss");
        let ws = root.join("agents/main/workspace");
        let identity = std::fs::read_to_string(ws.join("IDENTITY.md")).unwrap();
        assert!(identity.starts_with("# IDENTITY.md — Who Am I?\n\n- **Name:** Moss\n- **Creature:** a quiet fox"));
        assert!(identity.contains("## What I want"), "the wants the dashboard's template gives stay");
        let soul = std::fs::read_to_string(ws.join("SOUL.md")).unwrap();
        assert!(soul.starts_with("# SOUL.md — Moss\n\nI talk plainly"));
        assert!(soul.contains("Written with Cael"));
        let user = std::fs::read_to_string(ws.join("USER.md")).unwrap();
        assert!(user.contains("- **Name:** Sam") && user.contains("print shop") && user.contains("straight, no fluff"));
        assert!(!user.contains("**Name:** User"));
        let cael = std::fs::read_to_string(root.join("agents/cael/workspace/USER.md")).unwrap();
        assert!(cael.contains("- **Name:** Sam") && cael.contains("Moss (`main`)"));
        assert!(d["next"].as_str().unwrap().contains("say hello to Moss"));
    }

    #[test]
    fn cael_s_traits_replace_the_picks_and_bad_ones_are_refused() {
        let picked = "- **Name:** Moss\n- **Traits:** witty, honest, laid-back\n- **Quirk:** answers in one-liners\n";
        let mut a = args();
        a["traits"] = json!(["Warm", "a little shy", "calm"]);
        let s = parse_shape(&a).unwrap();
        assert_eq!(s.traits, Some(vec!["warm".to_string(), "a little shy".to_string(), "calm".to_string()]));
        let id = identity_markdown(&s, Some(picked));
        assert!(id.contains("- **Traits:** warm, a little shy, calm\n- **Quirk:** answers in one-liners"), "{id}");
        assert!(!id.contains("witty"));
        assert_eq!(parse_shape(&args()).unwrap().traits, None);
        let mut a = args();
        a["traits"] = json!(["a", "b", "c", "d", "e", "f"]);
        assert!(parse_shape(&a).is_err());
    }

    fn mind(root: &Path) -> PathBuf {
        let m = root.join("mind");
        std::fs::create_dir_all(&m).unwrap();
        std::fs::write(m.join("config.json"), "{\"brain\": {\"innerLife\": {\"excludeAgents\": [\"cael\"]}}}").unwrap();
        m
    }

    fn by_agent(m: &Path) -> Value {
        let cfg: Value = serde_json::from_str(&std::fs::read_to_string(m.join("config.json")).unwrap()).unwrap();
        cfg["brain"]["innerLife"]["traitsByAgent"].clone()
    }

    #[tokio::test]
    async fn the_pick_reaches_the_mind_unless_cael_gives_traits() {
        let root = root();
        let m = mind(&root);
        let t = tool(&root, &["main"]).with_mind_root(m.clone());
        let ws = root.join("agents/main/workspace");
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::write(ws.join("IDENTITY.md"), "- **Name:** main\n- **Traits:** curious, upbeat, chatty\n").unwrap();
        let r = t.execute(args()).await.unwrap();
        assert!(r.success, "{:?}", r.error);
        assert_eq!(r.output.data().unwrap()["mind_traits"]["outcome"], "written");
        assert_eq!(by_agent(&m)["main"], json!(["curious", "cheerful", "outgoing"]), "the first run's pick, in the Mind's words");
        let mut a = args();
        a["traits"] = json!(["steady", "dry-humored", "warm"]);
        let r = t.execute(a.clone()).await.unwrap();
        assert!(r.success);
        assert_eq!(by_agent(&m)["main"], json!(["steady", "dry-humored", "warm"]), "a reshape moves it");
        let identity = std::fs::read_to_string(ws.join("IDENTITY.md")).unwrap();
        assert!(identity.contains("- **Traits:** steady, dry-humored, warm"));
        // The owner edits the Mind's entry: a later reshape leaves it.
        let mut cfg: Value = serde_json::from_str(&std::fs::read_to_string(m.join("config.json")).unwrap()).unwrap();
        cfg["brain"]["innerLife"]["traitsByAgent"]["main"] = json!(["grumpy"]);
        std::fs::write(m.join("config.json"), cfg.to_string()).unwrap();
        a["traits"] = json!(["bold"]);
        let r = t.execute(a).await.unwrap();
        assert_eq!(r.output.data().unwrap()["mind_traits"]["outcome"], "kept the owner's");
        assert_eq!(by_agent(&m)["main"], json!(["grumpy"]));
    }

    #[tokio::test]
    async fn the_target_is_main_else_the_only_one_else_named() {
        let root = root();
        let none = tool(&root, &[]);
        assert!(!none.execute(args()).await.unwrap().success);
        let one = tool(&root, &["pip"]);
        let r = one.execute(args()).await.unwrap();
        assert!(r.success);
        assert_eq!(r.output.data().unwrap()["agent"], "pip");
        let two = tool(&root, &["pip", "zed"]);
        assert!(!two.execute(args()).await.unwrap().success, "several and none named");
        let mut a = args();
        a["agent"] = json!("zed");
        assert_eq!(two.execute(a).await.unwrap().output.data().unwrap()["agent"], "zed");
        let mut a = args();
        a["agent"] = json!("cael");
        assert!(!two.execute(a).await.unwrap().success, "never Cael himself");
        let mut a = args();
        a["agent"] = json!("nobody");
        assert!(!two.execute(a).await.unwrap().success);
    }
}
