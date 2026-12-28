//! Caelza: skills from ClawHub on the Skills page, behind a review.
//!
//! ClawHub (https://clawhub.ai) is the public registry of `SKILL.md` skills.
//! Its read API needs no key and its docs welcome third-party catalogs that
//! cache, respect `429`/`Retry-After`, link back to the canonical page and do
//! not claim ClawHub's endorsement. The dashboard's CSP keeps the browser on
//! this gateway, so the gateway is the one that talks to ClawHub, and the one
//! that holds the gate: nothing is written to an agent's skills without a
//! review of exactly that version and the owner's explicit yes.
//!
//! Routes (behind the dashboard's pairing auth):
//! Every route but the installed list takes the page's `layout` (`simple` |
//! `advanced`; missing means Simple). In Simple a skill from a maker ClawHub
//! hasn't verified is blocked (the review says why, the install is refused)
//! and the catalog is verified makers only; Advanced keeps "Be careful" with
//! the extra tick.
//!
//! - `GET    /api/clawhub/browse?q=&official=&layout=`  the catalog (search, or what is
//!   popular this week when `q` is empty), cached on disk; offline answers the
//!   last copy with `offline: true`
//! - `GET    /api/clawhub/review?owner=&slug=&layout=`   what one skill can do, who made
//!   it, its scan, the gate's verdict and the `token` naming what was reviewed
//! - `POST   /api/clawhub/install`               `{owner, slug, agent, token,
//!   confirm, accept_risk, layout}`: fetched again, checked again, every file's
//!   sha256 checked against ClawHub's listing, Caelza's own skill audit run,
//!   then moved into `<agent workspace>/skills/<slug>/`
//! - `GET    /api/clawhub/installed?agent=`      the skills this page installed
//! - `DELETE /api/clawhub/installed?agent=&name=` one removed (kept aside in
//!   `<install>/data/clawhub/removed/`, never deleted outright)
//!
//! The pure part (parsing ClawHub's answers, reading a skill's frontmatter,
//! the gate) has unit tests below; `cargo test -p caelza-gateway --lib
//! api_clawhub::` runs them.

use super::AppState;
use super::api::require_auth;
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const CLAWHUB: &str = "https://clawhub.ai";
/// A catalog answer younger than this is served from disk without asking ClawHub.
pub const CACHE_FRESH_SECS: u64 = 10 * 60;
/// What one skill may weigh, all files together, and how many files it may have.
pub const MAX_TOTAL_BYTES: u64 = 1024 * 1024;
pub const MAX_FILES: usize = 40;
/// How many results a catalog page carries.
pub const PAGE: usize = 30;
const ORIGIN_DIR: &str = ".clawhub";
const ORIGIN_FILE: &str = "origin.json";
const TIMEOUT: Duration = Duration::from_secs(15);

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// --- the catalog -------------------------------------------------------------------

/// One skill as the Skills page lists it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CatalogItem {
    pub owner: String,
    pub slug: String,
    pub name: String,
    pub summary: String,
    pub publisher: String,
    /// ClawHub marks the publisher official (a verified organisation or maker).
    pub official: bool,
    /// Picked out by ClawHub's staff.
    pub highlighted: bool,
    /// ClawHub's moderation flagged it.
    pub suspicious: bool,
    /// ClawHub's own scan verdict when the listing carries it (`clean`, `suspicious`, `malicious`, ...).
    pub verdict: Option<String>,
    pub downloads: u64,
    pub stars: u64,
    /// Hosted on ClawHub itself; listings mirrored from other sites are shown but not installed here.
    pub installable: bool,
    pub url: String,
}

fn s(v: &Value, path: &[&str]) -> Option<String> {
    let mut cur = v;
    for k in path {
        cur = cur.get(*k)?;
    }
    cur.as_str().map(str::to_string)
}

fn n(v: &Value, path: &[&str]) -> u64 {
    let mut cur = v;
    for k in path {
        match cur.get(*k) {
            Some(x) => cur = x,
            None => return 0,
        }
    }
    cur.as_u64().or_else(|| cur.as_f64().map(|f| f.max(0.0) as u64)).unwrap_or(0)
}

fn b(v: &Value, path: &[&str]) -> bool {
    let mut cur = v;
    for k in path {
        match cur.get(*k) {
            Some(x) => cur = x,
            None => return false,
        }
    }
    cur.as_bool().unwrap_or(false)
}

/// A handle or slug ClawHub could have minted: lowercase letters, digits, `-`, `_`, `.`.
pub fn safe_name(x: &str) -> bool {
    !x.is_empty()
        && x.len() <= 64
        && !x.starts_with('.')
        && x.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_' || c == '.')
        && !x.contains("..")
}

pub fn canonical_url(owner: &str, slug: &str) -> String {
    format!("{CLAWHUB}/{owner}/skills/{slug}")
}

/// Parse `/api/v1/search` (`results`) or `/api/v1/trending` (`items`): both carry
/// one row per skill with the publisher, the trust block and the counts.
pub fn parse_catalog(v: &Value) -> Vec<CatalogItem> {
    let rows = v
        .get("results")
        .or_else(|| v.get("items"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for r in rows {
        let slug = s(&r, &["slug"]).unwrap_or_default();
        let owner = s(&r, &["ownerHandle"])
            .or_else(|| s(&r, &["publisher", "handle"]))
            .or_else(|| s(&r, &["owner", "handle"]))
            .or_else(|| s(&r, &["sourceIdentity", "owner"]))
            .unwrap_or_default();
        if !safe_name(&slug) || !safe_name(&owner) {
            continue;
        }
        let source = s(&r, &["source"]).unwrap_or_else(|| "clawhub".into());
        let native = source == "clawhub"
            && s(&r, &["install", "kind"]).map_or(true, |k| k == "clawhub")
            && s(&r, &["trust", "installability"]).map_or(true, |i| i == "installable");
        let downloads = n(&r, &["downloads"])
            .max(n(&r, &["native", "skill", "stats", "downloads"]))
            .max(n(&r, &["stats", "downloads"]))
            .max(n(&r, &["metrics", "lifetimeInstalls"]));
        out.push(CatalogItem {
            name: s(&r, &["displayName"]).unwrap_or_else(|| slug.clone()),
            summary: s(&r, &["summary"]).unwrap_or_default(),
            publisher: s(&r, &["publisher", "displayName"])
                .or_else(|| s(&r, &["owner", "displayName"]))
                .unwrap_or_else(|| owner.clone()),
            official: b(&r, &["official"]) || b(&r, &["publisher", "official"]),
            highlighted: b(&r, &["featured"])
                || r.pointer("/native/skill/badges/highlighted").is_some(),
            suspicious: b(&r, &["native", "skill", "isSuspicious"]) || b(&r, &["isSuspicious"]),
            verdict: s(&r, &["trust", "clawHubVerdict"]),
            downloads,
            stars: n(&r, &["native", "skill", "stats", "stars"]).max(n(&r, &["stats", "stars"])),
            installable: native,
            url: canonical_url(&owner, &slug),
            owner,
            slug,
        });
    }
    out
}

/// The catalog the page shows: flagged listings never, official makers first
/// (only them when `official_only`), then by downloads.
pub fn shape_catalog(mut items: Vec<CatalogItem>, official_only: bool) -> Vec<CatalogItem> {
    items.retain(|i| !i.suspicious && !matches!(i.verdict.as_deref(), Some("malicious") | Some("suspicious")));
    if official_only {
        items.retain(|i| i.official);
    }
    items.sort_by(|a, b| b.official.cmp(&a.official).then(b.downloads.cmp(&a.downloads)));
    let mut seen = std::collections::HashSet::new();
    items.retain(|i| seen.insert(format!("{}/{}", i.owner, i.slug)));
    items.truncate(PAGE);
    items
}

// --- what a skill says it needs (its SKILL.md frontmatter) -----------------------------

/// The frontmatter block of a `SKILL.md`, without the fences.
pub fn frontmatter(md: &str) -> Option<&str> {
    let body = md.strip_prefix('\u{feff}').unwrap_or(md);
    let rest = body.strip_prefix("---")?;
    let rest = rest.strip_prefix("\r\n").or_else(|| rest.strip_prefix('\n'))?;
    let end = rest.find("\n---")?;
    Some(&rest[..end])
}

fn yaml_scalar(raw: &str) -> Value {
    let t = raw.trim();
    if t.is_empty() {
        return Value::Null;
    }
    if (t.starts_with('{') || t.starts_with('[')) && let Ok(v) = serde_json::from_str::<Value>(t) {
        return v;
    }
    if t.starts_with('[') && t.ends_with(']') {
        let items = t[1..t.len() - 1]
            .split(',')
            .map(|x| x.trim().trim_matches(|c| c == '"' || c == '\''))
            .filter(|x| !x.is_empty())
            .map(|x| Value::String(x.to_string()))
            .collect();
        return Value::Array(items);
    }
    match t {
        "true" => return Value::Bool(true),
        "false" => return Value::Bool(false),
        _ => {}
    }
    Value::String(t.trim_matches(|c| c == '"' || c == '\'').to_string())
}

/// A small YAML reader for frontmatter: nested maps by indentation, `- item`
/// lists (of scalars or of maps), inline `[a, b]` and inline JSON. Enough for
/// what ClawHub's skill format declares; anything it cannot read is skipped.
pub fn read_yaml(text: &str) -> Value {
    let lines: Vec<(usize, &str)> = text
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
        .map(|l| (l.len() - l.trim_start().len(), l.trim_end()))
        .collect();
    let mut i = 0;
    block(&lines, &mut i, 0)
}

fn block(lines: &[(usize, &str)], i: &mut usize, indent: usize) -> Value {
    if *i < lines.len() && lines[*i].1.trim_start().starts_with("- ") || (*i < lines.len() && lines[*i].1.trim() == "-") {
        let mut arr = Vec::new();
        let item_indent = lines[*i].0;
        while *i < lines.len() && lines[*i].0 == item_indent && lines[*i].1.trim_start().starts_with('-') {
            let rest = lines[*i].1.trim_start()[1..].trim_start();
            *i += 1;
            if let Some((k, v)) = split_key(rest) {
                // A list of maps: the first key on the dash line, the rest indented under it.
                let mut m = Map::new();
                m.insert(k.to_string(), if v.trim().is_empty() { block(lines, i, item_indent + 1) } else { yaml_scalar(v) });
                if *i < lines.len() && lines[*i].0 > item_indent && !lines[*i].1.trim_start().starts_with('-') {
                    if let Value::Object(more) = block(lines, i, lines[*i].0) {
                        m.extend(more);
                    }
                }
                arr.push(Value::Object(m));
            } else {
                arr.push(yaml_scalar(rest));
            }
        }
        return Value::Array(arr);
    }
    let mut m = Map::new();
    while *i < lines.len() && lines[*i].0 >= indent {
        let (ind, line) = lines[*i];
        let Some((k, v)) = split_key(line.trim_start()) else {
            *i += 1;
            continue;
        };
        *i += 1;
        let value = if v.trim().is_empty() {
            if *i < lines.len() && lines[*i].0 > ind {
                let child = lines[*i].0;
                block(lines, i, child)
            } else if *i < lines.len() && lines[*i].0 == ind && lines[*i].1.trim_start().starts_with('-') {
                block(lines, i, ind)
            } else {
                Value::Null
            }
        } else if v.trim() == "|" || v.trim() == ">" {
            let mut parts = Vec::new();
            while *i < lines.len() && lines[*i].0 > ind {
                parts.push(lines[*i].1.trim());
                *i += 1;
            }
            Value::String(parts.join(" "))
        } else {
            yaml_scalar(v)
        };
        m.insert(k.to_string(), value);
        // A sibling at a shallower indent ends this map.
        if *i < lines.len() && lines[*i].0 < indent {
            break;
        }
    }
    Value::Object(m)
}

fn split_key(line: &str) -> Option<(&str, &str)> {
    if line.starts_with('{') || line.starts_with('[') || line.starts_with('"') {
        return None;
    }
    let idx = line.find(':')?;
    let key = line[..idx].trim();
    if key.is_empty() || key.contains(' ') && !key.starts_with('"') {
        return None;
    }
    Some((key.trim_matches('"'), &line[idx + 1..]))
}

/// What a skill declares it needs, in the page's words.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Needs {
    /// Keys or passwords it expects (environment variables).
    pub keys: Vec<String>,
    /// Programs it runs on the device.
    pub programs: Vec<String>,
    /// Things it asks to have installed (`brew jq`, `node typescript`).
    pub installs: Vec<String>,
    /// Files of yours it reads.
    pub files: Vec<String>,
    /// Websites its instructions point at.
    pub websites: Vec<String>,
    /// Systems it says it works on; empty when it does not say.
    pub os: Vec<String>,
}

fn strings(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
        Some(Value::String(x)) if !x.is_empty() => vec![x.clone()],
        _ => vec![],
    }
}

fn push_unique(into: &mut Vec<String>, more: Vec<String>) {
    for m in more {
        let m = m.trim().to_string();
        if !m.is_empty() && m.len() <= 80 && !into.contains(&m) {
            into.push(m);
        }
    }
}

/// Website hosts named in the text (`https://host/...`), at most eight.
pub fn websites(md: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for scheme in ["https://", "http://"] {
        let mut rest = md;
        while let Some(at) = rest.find(scheme) {
            let after = &rest[at + scheme.len()..];
            let host: String = after
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-')
                .collect::<String>()
                .to_ascii_lowercase();
            if host.contains('.') && !host.ends_with('.') && !out.contains(&host) {
                out.push(host);
            }
            rest = after;
        }
    }
    out.sort();
    out.truncate(8);
    out
}

/// What the skill's `SKILL.md` declares: ClawHub's skill format puts it under
/// `metadata.openclaw` (or `.clawdbot` / `.clawdis`), with `requires.env`,
/// `requires.bins` / `anyBins`, `requires.config`, `primaryEnv`, `envVars`,
/// `install` and `os`.
pub fn needs_of(md: &str) -> Needs {
    let mut needs = Needs::default();
    let fm = frontmatter(md).map(read_yaml).unwrap_or(Value::Null);
    let meta = fm.get("metadata");
    let blocks: Vec<&Value> = ["openclaw", "clawdbot", "clawdis"]
        .iter()
        .filter_map(|k| meta.and_then(|m| m.get(*k)).or_else(|| fm.get(*k)))
        .collect();
    for blk in &blocks {
        let req = blk.get("requires");
        push_unique(&mut needs.keys, strings(req.and_then(|r| r.get("env"))));
        push_unique(&mut needs.keys, strings(blk.get("primaryEnv")));
        if let Some(Value::Array(vars)) = blk.get("envVars") {
            push_unique(
                &mut needs.keys,
                vars.iter().filter_map(|v| v.get("name").and_then(Value::as_str).map(str::to_string)).collect(),
            );
        }
        push_unique(&mut needs.programs, strings(req.and_then(|r| r.get("bins"))));
        push_unique(&mut needs.programs, strings(req.and_then(|r| r.get("anyBins"))));
        push_unique(&mut needs.files, strings(req.and_then(|r| r.get("config"))));
        push_unique(&mut needs.os, strings(blk.get("os")));
        if let Some(Value::Array(specs)) = blk.get("install") {
            push_unique(
                &mut needs.installs,
                specs
                    .iter()
                    .filter_map(|sp| {
                        let kind = sp.get("kind").and_then(Value::as_str)?;
                        let what = ["formula", "package", "module", "id"]
                            .iter()
                            .find_map(|k| sp.get(*k).and_then(Value::as_str))
                            .unwrap_or("?");
                        Some(format!("{kind} {what}"))
                    })
                    .collect(),
            );
        }
    }
    if blocks.is_empty() {
        // The skill format's shorthand: a top-level `env: NAME`.
        push_unique(&mut needs.keys, strings(fm.get("env")));
    }
    needs.websites = websites(md);
    needs
}

// --- the scan and the gate -------------------------------------------------------------

/// ClawHub's security scan of the exact version, in short.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Scan {
    /// `clean`, `suspicious`, `malicious`, `pending`, `error`, or `none` (never scanned).
    pub status: String,
    pub has_warnings: bool,
    /// The scanner's one-paragraph summary and its advice to whoever installs it.
    pub summary: Option<String>,
    pub guidance: Option<String>,
    /// The points it raised (every check not rated ok), in its words.
    pub notes: Vec<String>,
}

pub fn parse_scan(security: Option<&Value>) -> Scan {
    let Some(sec) = security.filter(|v| v.is_object()) else {
        return Scan { status: "none".into(), ..Scan::default() };
    };
    let status = s(sec, &["status"]).unwrap_or_else(|| "none".into());
    let llm = sec.pointer("/scanners/llm");
    let mut notes = Vec::new();
    if let Some(Value::Array(dims)) = llm.and_then(|l| l.get("dimensions")) {
        for d in dims {
            let rating = d.get("rating").and_then(Value::as_str).unwrap_or("ok");
            if rating != "ok"
                && let Some(detail) = d.get("detail").and_then(Value::as_str)
            {
                notes.push(detail.chars().take(300).collect());
            }
        }
    }
    notes.truncate(6);
    Scan {
        status: if b(sec, &["hasScanResult"]) || status != "clean" { status } else { "none".into() },
        has_warnings: b(sec, &["hasWarnings"]),
        summary: llm.and_then(|l| s(l, &["summary"])).map(|x| x.chars().take(500).collect()),
        guidance: llm.and_then(|l| s(l, &["guidance"])).map(|x| x.chars().take(500).collect()),
        notes,
    }
}

/// ClawHub's moderation of the listing.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Moderation {
    pub malware_blocked: bool,
    pub suspicious: bool,
    pub hidden: bool,
    pub removed: bool,
    pub pending_scan: bool,
}

pub fn parse_moderation(v: Option<&Value>) -> Moderation {
    let Some(m) = v.filter(|v| v.is_object()) else { return Moderation::default() };
    Moderation {
        malware_blocked: b(m, &["isMalwareBlocked"]),
        suspicious: b(m, &["isSuspicious"]),
        hidden: b(m, &["isHiddenByMod"]),
        removed: b(m, &["isRemoved"]),
        pending_scan: b(m, &["isPendingScan"]),
    }
}

/// One file of the version as ClawHub lists it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

pub fn parse_files(version: &Value) -> Vec<FileEntry> {
    version
        .pointer("/version/files")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|f| {
                    Some(FileEntry {
                        path: s(f, &["path"])?,
                        size: n(f, &["size"]),
                        sha256: s(f, &["sha256"])?.to_ascii_lowercase(),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// A relative path that stays inside the skill's folder.
pub fn safe_path(p: &str) -> bool {
    !p.is_empty()
        && p.len() <= 200
        && !p.starts_with('/')
        && !p.starts_with('\\')
        && !p.contains(':')
        && !p.contains('\\')
        && p.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != ".." && seg != ORIGIN_DIR)
}

/// Files Caelza's skill audit refuses unless `skills.allow_scripts` is on.
pub fn looks_like_script(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    [".sh", ".bash", ".zsh", ".fish", ".ps1", ".psm1", ".bat", ".cmd", ".exe", ".dll", ".so", ".dylib"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

/// The gate's verdict on one version.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    /// Clean scan, official maker, nothing raised: one plain confirm.
    Ok,
    /// Clean scan, but the maker is not verified or the scan raised points:
    /// the owner ticks that they read the warnings.
    Caution,
    /// Never scanned, or the scan could not finish: the same tick, louder words.
    Danger,
    /// Not installable from here at all.
    Blocked,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Gate {
    pub level: Level,
    /// Why, one plain sentence each.
    pub reasons: Vec<String>,
    /// The owner must also tick "I read the warnings".
    pub needs_extra_ok: bool,
}

pub fn gate(scan: &Scan, moderation: &Moderation, official: bool, files: &[FileEntry], allow_scripts: bool) -> Gate {
    let mut blocked = Vec::new();
    if moderation.malware_blocked || scan.status == "malicious" {
        blocked.push("ClawHub's safety check found harmful code in it.".to_string());
    }
    if moderation.removed || moderation.hidden {
        blocked.push("ClawHub has taken this skill down.".to_string());
    }
    if moderation.suspicious || scan.status == "suspicious" {
        blocked.push("ClawHub's safety check flagged it as suspicious.".to_string());
    }
    if moderation.pending_scan || scan.status == "pending" {
        blocked.push("ClawHub has not finished checking this version yet. Try again later.".to_string());
    }
    if !files.iter().any(|f| f.path.eq_ignore_ascii_case("SKILL.md")) {
        blocked.push("It has no SKILL.md, so Caelza can't read it.".to_string());
    }
    if files.len() > MAX_FILES || files.iter().map(|f| f.size).sum::<u64>() > MAX_TOTAL_BYTES {
        blocked.push("It is too big for a skill (over 40 files or 1 MB).".to_string());
    }
    if files.iter().any(|f| !safe_path(&f.path)) {
        blocked.push("One of its files would land outside its own folder.".to_string());
    }
    let scripts: Vec<&str> = files.iter().filter(|f| looks_like_script(&f.path)).map(|f| f.path.as_str()).collect();
    if !scripts.is_empty() && !allow_scripts {
        blocked.push(format!(
            "It comes with programs ({}). Caelza doesn't run programs from skills.",
            scripts.join(", ")
        ));
    }
    if !blocked.is_empty() {
        return Gate { level: Level::Blocked, reasons: blocked, needs_extra_ok: false };
    }
    let mut reasons = Vec::new();
    let level = if scan.status != "clean" {
        reasons.push("ClawHub couldn't run its safety check on this version, so nobody has looked at it for you.".into());
        Level::Danger
    } else {
        if !official {
            reasons.push("The maker isn't verified by ClawHub. Anyone can publish there.".into());
        }
        if scan.has_warnings {
            reasons.push("The safety check passed it but raised points worth reading.".into());
        }
        if reasons.is_empty() { Level::Ok } else { Level::Caution }
    };
    let needs_extra_ok = level != Level::Ok;
    Gate { level, reasons, needs_extra_ok }
}

/// The dashboard's layout, as the page sends it (`layout=simple|advanced`).
/// Anything but an explicit "advanced" is Simple, the same rule as the page's
/// own `parseLayout`: an old page or a request that names no layout gets the
/// stricter gate.
pub fn is_simple(layout: Option<&str>) -> bool {
    !layout.map(str::trim).is_some_and(|l| l.eq_ignore_ascii_case("advanced"))
}

/// What Simple says when it won't install a skill from an unverified maker.
pub const SIMPLE_UNVERIFIED: &str =
    "In Simple, Caelza only installs skills from makers ClawHub has verified, and this maker isn't verified. You can switch to Advanced (on the Dashboard, or the gear's Appearance tab) if you want to decide for yourself.";

/// The gate as the owner's layout sees it: in Simple an unverified maker is
/// blocked outright (no button, no tick); Advanced keeps "Be careful" and the
/// extra tick.
pub fn gate_for_layout(gate: Gate, official: bool, simple: bool) -> Gate {
    if !simple || official {
        return gate;
    }
    let mut reasons = vec![SIMPLE_UNVERIFIED.to_string()];
    if gate.level == Level::Blocked {
        reasons.extend(gate.reasons);
    }
    Gate { level: Level::Blocked, reasons, needs_extra_ok: false }
}

/// What was reviewed, in one hash: the skill, its version and every file's
/// hash. The install must name the same token, so a version published after
/// the review can never slip in under the owner's yes.
pub fn review_token(owner: &str, slug: &str, version: &str, files: &[FileEntry]) -> String {
    let mut h = Sha256::new();
    h.update(format!("{owner}\n{slug}\n{version}\n"));
    let mut sorted: Vec<&FileEntry> = files.iter().collect();
    sorted.sort_by(|a, b| a.path.cmp(&b.path));
    for f in sorted {
        h.update(format!("{}\n{}\n", f.path, f.sha256));
    }
    hex::encode(h.finalize())
}

#[derive(Debug, Clone, Deserialize)]
pub struct InstallRequest {
    pub owner: String,
    pub slug: String,
    pub agent: String,
    pub token: String,
    #[serde(default)]
    pub confirm: bool,
    #[serde(default)]
    pub accept_risk: bool,
    /// The page's layout (`simple` | `advanced`); missing means Simple.
    #[serde(default)]
    pub layout: Option<String>,
}

/// The gate applied to the owner's request, for the layout the request came
/// from. `Err` is the status and the sentence the page shows; nothing is
/// fetched or written before `Ok`.
pub fn check_install(req: &InstallRequest, current_token: &str, gate: &Gate, official: bool) -> Result<(), (StatusCode, String)> {
    if !req.confirm {
        return Err((StatusCode::BAD_REQUEST, "Nothing was installed: the install needs your OK on the review first.".into()));
    }
    let gate = &gate_for_layout(gate.clone(), official, is_simple(req.layout.as_deref()));
    if gate.level == Level::Blocked {
        return Err((StatusCode::FORBIDDEN, format!("Caelza won't install this skill. {}", gate.reasons.join(" "))));
    }
    if req.token != current_token {
        return Err((StatusCode::CONFLICT, "This skill changed on ClawHub since you looked at it. Open its review again.".into()));
    }
    if gate.needs_extra_ok && !req.accept_risk {
        return Err((StatusCode::BAD_REQUEST, "Nothing was installed: tick that you read the warnings first.".into()));
    }
    Ok(())
}

// --- the review --------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Review {
    pub owner: String,
    pub slug: String,
    pub name: String,
    pub summary: String,
    pub version: String,
    pub license: Option<String>,
    pub publisher: String,
    pub official: bool,
    pub downloads: u64,
    pub stars: u64,
    pub updated_at: Option<u64>,
    pub url: String,
    pub audit_url: String,
    pub scan: Scan,
    pub moderation: Moderation,
    pub needs: Needs,
    pub files: Vec<FileEntry>,
    pub gate: Gate,
    pub token: String,
    /// Read from the saved copy because ClawHub could not be reached: look, don't install.
    #[serde(default)]
    pub offline: bool,
}

/// Build the review from ClawHub's skill detail, its version (files + security)
/// and the version's `SKILL.md`.
pub fn build_review(owner: &str, detail: &Value, version: &Value, skill_md: &str, official: bool, allow_scripts: bool) -> Review {
    let slug = s(detail, &["skill", "slug"]).unwrap_or_default();
    let ver = s(version, &["version", "version"])
        .or_else(|| s(detail, &["latestVersion", "version"]))
        .unwrap_or_default();
    let files = parse_files(version);
    let scan = parse_scan(version.pointer("/version/security").or_else(|| version.get("security")));
    let moderation = parse_moderation(detail.get("moderation"));
    let gate = gate(&scan, &moderation, official, &files, allow_scripts);
    Review {
        name: s(detail, &["skill", "displayName"]).unwrap_or_else(|| slug.clone()),
        summary: s(detail, &["skill", "summary"]).unwrap_or_default(),
        license: s(version, &["version", "license"]).or_else(|| s(detail, &["latestVersion", "license"])),
        publisher: s(detail, &["owner", "displayName"]).unwrap_or_else(|| owner.to_string()),
        official,
        downloads: n(detail, &["skill", "stats", "downloads"]),
        stars: n(detail, &["skill", "stats", "stars"]),
        updated_at: detail.pointer("/skill/updatedAt").and_then(Value::as_f64).map(|f| (f / 1000.0) as u64),
        url: canonical_url(owner, &slug),
        audit_url: format!("{}/security-audit", canonical_url(owner, &slug)),
        needs: needs_of(skill_md),
        token: review_token(owner, &slug, &ver, &files),
        owner: owner.to_string(),
        slug,
        version: ver,
        scan,
        moderation,
        files,
        gate,
        offline: false,
    }
}

// --- talking to ClawHub ------------------------------------------------------------------

enum Fetch {
    Ok(Vec<u8>),
    /// ClawHub said slow down; the seconds it asked for.
    Slow(u64),
    Failed(String),
}

async fn fetch(url: &str) -> Fetch {
    let client = caelza_config::schema::build_runtime_proxy_client("clawhub");
    let res = client
        .get(url)
        .header("user-agent", "caelza-skills-page")
        .header("accept", "application/json, text/plain, */*")
        .timeout(TIMEOUT)
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(e) => return Fetch::Failed(format!("ClawHub could not be reached ({e})")),
    };
    let status = res.status();
    if status.as_u16() == 429 {
        let wait = res
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(60);
        return Fetch::Slow(wait);
    }
    if !status.is_success() {
        let text = res.text().await.unwrap_or_default();
        return Fetch::Failed(format!("ClawHub answered {status}: {}", text.chars().take(200).collect::<String>()));
    }
    match res.bytes().await {
        Ok(bytes) if bytes.len() as u64 <= 4 * MAX_TOTAL_BYTES => Fetch::Ok(bytes.to_vec()),
        Ok(_) => Fetch::Failed("ClawHub's answer was too large".into()),
        Err(e) => Fetch::Failed(format!("reading ClawHub's answer failed ({e})")),
    }
}

async fn fetch_json(url: &str) -> Result<Value, String> {
    match fetch(url).await {
        Fetch::Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("ClawHub's answer was not JSON ({e})")),
        Fetch::Slow(s) => Err(format!("ClawHub asked Caelza to wait {s} seconds")),
        Fetch::Failed(e) => Err(e),
    }
}

fn enc(x: &str) -> String {
    x.bytes()
        .map(|c| match c {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (c as char).to_string(),
            _ => format!("%{c:02X}"),
        })
        .collect()
}

fn clawhub_dir(state: &AppState) -> PathBuf {
    state.config.read().install_root_dir().join("data").join("clawhub")
}

fn cache_path(dir: &Path, key: &str) -> PathBuf {
    let h = hex::encode(Sha256::digest(key.as_bytes()));
    dir.join("cache").join(format!("{}.json", &h[..24]))
}

fn cache_read(path: &Path) -> Option<(u64, Value)> {
    let v: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    Some((v.get("fetched_at")?.as_u64()?, v.get("data")?.clone()))
}

fn cache_write(path: &Path, data: &Value) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, serde_json::to_vec(&json!({"fetched_at": now_secs(), "data": data})).unwrap_or_default());
}

// --- routes ------------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct BrowseQuery {
    #[serde(default)]
    pub q: String,
    /// `1`/`true` (the default): official makers only. Always on in Simple.
    #[serde(default)]
    pub official: Option<String>,
    #[serde(default)]
    pub layout: Option<String>,
}

/// `GET /api/clawhub/browse`
pub async fn handle_browse(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<BrowseQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let query: String = q.q.trim().chars().take(100).collect();
    let official_only = is_simple(q.layout.as_deref()) || !matches!(q.official.as_deref(), Some("0") | Some("false"));
    let url = if query.is_empty() {
        format!("{CLAWHUB}/api/v1/trending?kind=skills&limit=100")
    } else {
        format!("{CLAWHUB}/api/v1/search?q={}&limit=60&nonSuspiciousOnly=true", enc(&query))
    };
    let path = cache_path(&clawhub_dir(&state), &url);
    let cached = cache_read(&path);
    let answer = |data: &Value, fetched_at: u64, offline: bool, note: Option<String>| {
        Json(json!({
            "items": shape_catalog(parse_catalog(data), official_only),
            "official_only": official_only,
            "fetched_at": fetched_at,
            "offline": offline,
            "note": note,
            "source": CLAWHUB,
        }))
        .into_response()
    };
    if let Some((at, data)) = &cached
        && now_secs().saturating_sub(*at) < CACHE_FRESH_SECS
    {
        return answer(data, *at, false, None);
    }
    match fetch(&url).await {
        Fetch::Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(data) => {
                cache_write(&path, &data);
                answer(&data, now_secs(), false, None)
            }
            Err(e) => error_response(StatusCode::BAD_GATEWAY, format!("ClawHub's answer was not JSON ({e})")),
        },
        Fetch::Slow(wait) => match &cached {
            Some((at, data)) => answer(data, *at, true, Some(format!("ClawHub asked us to slow down for {wait} s; this is the saved list."))),
            None => error_response(StatusCode::SERVICE_UNAVAILABLE, format!("ClawHub is busy. Try again in {wait} seconds.")),
        },
        Fetch::Failed(e) => match &cached {
            Some((at, data)) => answer(data, *at, true, Some("You're offline or ClawHub is down; this is the saved list.".into())),
            None => error_response(StatusCode::SERVICE_UNAVAILABLE, format!("Can't reach ClawHub right now, and there's no saved list yet. ({e})")),
        },
    }
}

#[derive(Debug, Deserialize)]
pub struct SkillQuery {
    pub owner: String,
    pub slug: String,
    #[serde(default)]
    pub layout: Option<String>,
}

/// Whether ClawHub calls this publisher official: the search row carries it,
/// the skill detail does not, so the review asks the search for the exact slug.
async fn publisher_official(owner: &str, slug: &str) -> bool {
    let url = format!("{CLAWHUB}/api/v1/search?q={}&limit=20", enc(slug));
    let Ok(v) = fetch_json(&url).await else { return false };
    parse_catalog(&v).iter().any(|i| i.owner == owner && i.slug == slug && i.official)
}

async fn live_review(owner: &str, slug: &str, allow_scripts: bool) -> Result<(Review, String), String> {
    let base = format!("{CLAWHUB}/api/v1/skills/{}", enc(slug));
    let o = enc(owner);
    let detail = fetch_json(&format!("{base}?owner={o}")).await?;
    let got_owner = s(&detail, &["owner", "handle"]).unwrap_or_default();
    if got_owner != owner || s(&detail, &["skill", "slug"]).as_deref() != Some(slug) {
        return Err("ClawHub answered for a different skill than the one asked for.".into());
    }
    let ver = s(&detail, &["latestVersion", "version"]).ok_or("ClawHub lists no version of this skill.")?;
    let version = fetch_json(&format!("{base}/versions/{}?owner={o}", enc(&ver))).await?;
    let md_path = parse_files(&version)
        .into_iter()
        .find(|f| f.path.eq_ignore_ascii_case("SKILL.md"))
        .map(|f| f.path)
        .unwrap_or_else(|| "SKILL.md".into());
    let md = match fetch(&format!("{base}/file?path={}&version={}&owner={o}", enc(&md_path), enc(&ver))).await {
        Fetch::Ok(b) => String::from_utf8_lossy(&b).into_owned(),
        _ => String::new(),
    };
    let official = publisher_official(owner, slug).await;
    Ok((build_review(owner, &detail, &version, &md, official, allow_scripts), ver))
}

/// `GET /api/clawhub/review`
pub async fn handle_review(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<SkillQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    if !safe_name(&q.owner) || !safe_name(&q.slug) {
        return error_response(StatusCode::BAD_REQUEST, "That isn't a ClawHub skill name.");
    }
    let allow_scripts = state.config.read().skills.allow_scripts;
    let path = cache_path(&clawhub_dir(&state), &format!("review:{}/{}", q.owner, q.slug));
    // The cache keeps the layout-free review; the owner's layout is applied on the way out.
    let simple = is_simple(q.layout.as_deref());
    match live_review(&q.owner, &q.slug, allow_scripts).await {
        Ok((mut review, _)) => {
            cache_write(&path, &serde_json::to_value(&review).unwrap_or(Value::Null));
            review.gate = gate_for_layout(review.gate, review.official, simple);
            Json(review).into_response()
        }
        Err(e) => match cache_read(&path).and_then(|(_, v)| serde_json::from_value::<Review>(v).ok()) {
            Some(mut saved) => {
                saved.offline = true;
                saved.gate = gate_for_layout(saved.gate, saved.official, simple);
                Json(saved).into_response()
            }
            None => error_response(StatusCode::SERVICE_UNAVAILABLE, format!("Can't look this skill up right now. ({e})")),
        },
    }
}

fn agent_skills_dir(state: &AppState, agent: &str) -> Result<PathBuf, Response> {
    let config = state.config.read();
    if !safe_name(agent) && !agent.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(error_response(StatusCode::BAD_REQUEST, "That isn't an agent name."));
    }
    if !config.agents.contains_key(agent) {
        return Err(error_response(StatusCode::NOT_FOUND, format!("There's no agent called {agent}.")));
    }
    Ok(config.agent_workspace_dir(agent).join("skills"))
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// `POST /api/clawhub/install`
pub async fn handle_install(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<InstallRequest>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    // No yes, no network: refused before anything is fetched.
    if !req.confirm {
        return error_response(StatusCode::BAD_REQUEST, "Nothing was installed: the install needs your OK on the review first.");
    }
    if !safe_name(&req.owner) || !safe_name(&req.slug) {
        return error_response(StatusCode::BAD_REQUEST, "That isn't a ClawHub skill name.");
    }
    let skills_dir = match agent_skills_dir(&state, &req.agent) {
        Ok(d) => d,
        Err(r) => return r,
    };
    let allow_scripts = state.config.read().skills.allow_scripts;
    // Fetched again, checked again: the review the owner saw is not trusted.
    let (review, version) = match live_review(&req.owner, &req.slug, allow_scripts).await {
        Ok(r) => r,
        Err(e) => return error_response(StatusCode::SERVICE_UNAVAILABLE, format!("Nothing was installed: can't reach ClawHub to check it again. ({e})")),
    };
    if let Err((status, msg)) = check_install(&req, &review.token, &review.gate, review.official) {
        return error_response(status, msg);
    }
    let target = skills_dir.join(&req.slug);
    let ours = target.join(ORIGIN_DIR).join(ORIGIN_FILE).is_file();
    if target.exists() && !ours {
        return error_response(StatusCode::CONFLICT, format!("Your agent already has a skill called {} that didn't come from here; Caelza leaves it alone.", req.slug));
    }
    let root = clawhub_dir(&state);
    let staging = root.join("staging").join(format!("{}-{}-{}", req.agent, req.slug, now_secs()));
    let cleanup = |p: &Path| {
        let _ = std::fs::remove_dir_all(p);
    };
    // Every file, checked against the hash ClawHub lists for it.
    let base = format!("{CLAWHUB}/api/v1/skills/{}", enc(&req.slug));
    for f in &review.files {
        let url = format!("{base}/file?path={}&version={}&owner={}", enc(&f.path), enc(&version), enc(&req.owner));
        let bytes = match fetch(&url).await {
            Fetch::Ok(b) => b,
            Fetch::Slow(s) => {
                cleanup(&staging);
                return error_response(StatusCode::SERVICE_UNAVAILABLE, format!("Nothing was installed: ClawHub asked us to wait {s} s."));
            }
            Fetch::Failed(e) => {
                cleanup(&staging);
                return error_response(StatusCode::BAD_GATEWAY, format!("Nothing was installed: {e}"));
            }
        };
        if sha256_hex(&bytes) != f.sha256 {
            cleanup(&staging);
            return error_response(StatusCode::BAD_GATEWAY, format!("Nothing was installed: {} didn't match what ClawHub lists for it.", f.path));
        }
        let dest = staging.join(&f.path);
        if let Some(parent) = dest.parent()
            && let Err(e) = std::fs::create_dir_all(parent)
        {
            cleanup(&staging);
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, format!("Nothing was installed: {e}"));
        }
        if let Err(e) = std::fs::write(&dest, &bytes) {
            cleanup(&staging);
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, format!("Nothing was installed: {e}"));
        }
    }
    // Caelza's own skill audit, the one the Runtime runs before loading a skill.
    let opts = caelza_runtime::skills::audit::SkillAuditOptions { allow_scripts };
    match caelza_runtime::skills::audit::audit_skill_directory_with_options(&staging, opts) {
        Ok(report) if report.is_clean() => {}
        Ok(report) => {
            cleanup(&staging);
            return error_response(StatusCode::UNPROCESSABLE_ENTITY, format!("Nothing was installed: Caelza's own check refused it ({}).", report.summary()));
        }
        Err(e) => {
            cleanup(&staging);
            return error_response(StatusCode::UNPROCESSABLE_ENTITY, format!("Nothing was installed: Caelza's own check couldn't read it ({e})."));
        }
    }
    let origin = json!({
        "registry": CLAWHUB,
        "owner": req.owner,
        "slug": req.slug,
        "version": version,
        "name": review.name,
        "publisher": review.publisher,
        "official": review.official,
        "scan": review.scan.status,
        "level": review.gate.level,
        "accepted_warnings": req.accept_risk,
        "token": review.token,
        "url": review.url,
        "installed_at": now_secs(),
    });
    let origin_dir = staging.join(ORIGIN_DIR);
    if std::fs::create_dir_all(&origin_dir).is_err()
        || std::fs::write(origin_dir.join(ORIGIN_FILE), serde_json::to_vec_pretty(&origin).unwrap_or_default()).is_err()
    {
        cleanup(&staging);
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Nothing was installed: couldn't write its record.");
    }
    if ours && let Err(r) = set_aside(&root, &req.agent, &req.slug, &target) {
        cleanup(&staging);
        return r;
    }
    if let Err(e) = std::fs::create_dir_all(&skills_dir).and_then(|_| std::fs::rename(&staging, &target)) {
        cleanup(&staging);
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, format!("Nothing was installed: {e}"));
    }
    caelza_runtime::skills::cache::invalidate();
    Json(json!({"ok": true, "installed": origin})).into_response()
}

fn set_aside(root: &Path, agent: &str, name: &str, dir: &Path) -> Result<PathBuf, Response> {
    let removed = root.join("removed");
    let to = removed.join(format!("{agent}-{name}-{}", now_secs()));
    std::fs::create_dir_all(&removed)
        .and_then(|_| std::fs::rename(dir, &to))
        .map_err(|e| error_response(StatusCode::INTERNAL_SERVER_ERROR, format!("Couldn't move the old copy aside: {e}")))?;
    Ok(to)
}

#[derive(Debug, Deserialize)]
pub struct AgentQuery {
    pub agent: String,
    #[serde(default)]
    pub name: Option<String>,
}

/// The skills under `dir` that this page installed: their `origin.json`.
pub fn installed_in(dir: &Path) -> Vec<Value> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else { return out };
    for e in entries.flatten() {
        let origin = e.path().join(ORIGIN_DIR).join(ORIGIN_FILE);
        if let Ok(bytes) = std::fs::read(&origin)
            && let Ok(mut v) = serde_json::from_slice::<Value>(&bytes)
        {
            if let Some(m) = v.as_object_mut() {
                m.insert("dir_name".into(), Value::String(e.file_name().to_string_lossy().into_owned()));
                m.remove("token");
            }
            out.push(v);
        }
    }
    out.sort_by(|a, b| a.get("dir_name").and_then(Value::as_str).cmp(&b.get("dir_name").and_then(Value::as_str)));
    out
}

/// `GET /api/clawhub/installed`
pub async fn handle_installed(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    match agent_skills_dir(&state, &q.agent) {
        Ok(dir) => Json(json!({"agent": q.agent, "skills": installed_in(&dir)})).into_response(),
        Err(r) => r,
    }
}

/// `DELETE /api/clawhub/installed`
pub async fn handle_remove(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let dir = match agent_skills_dir(&state, &q.agent) {
        Ok(d) => d,
        Err(r) => return r,
    };
    let Some(name) = q.name.filter(|x| safe_name(x)) else {
        return error_response(StatusCode::BAD_REQUEST, "Which skill?");
    };
    let target = dir.join(&name);
    if !target.join(ORIGIN_DIR).join(ORIGIN_FILE).is_file() {
        return error_response(StatusCode::NOT_FOUND, "That skill wasn't installed from this page, so it isn't removed here.");
    }
    match set_aside(&clawhub_dir(&state), &q.agent, &name, &target) {
        Ok(_) => {
            caelza_runtime::skills::cache::invalidate();
            Json(json!({"ok": true, "removed": name})).into_response()
        }
        Err(r) => r,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WEATHER_MD: &str = "---\nname: weather\ndescription: Get current weather and forecasts (no API key required).\nhomepage: https://wttr.in/:help\nmetadata: {\"clawdbot\":{\"emoji\":\"🌤️\",\"requires\":{\"bins\":[\"curl\"]}}}\n---\n\n# Weather\n\ncurl -s \"https://api.open-meteo.com/v1/forecast?latitude=51.5\"\n";

    const TODOIST_MD: &str = "---\nname: todoist-cli\ndescription: Manage Todoist tasks.\nmetadata:\n  openclaw:\n    requires:\n      env:\n        - TODOIST_API_KEY\n      bins:\n        - curl\n      config: [~/.todoist.json]\n    primaryEnv: TODOIST_API_KEY\n    envVars:\n      - name: TODOIST_PROJECT_ID\n        required: false\n    install:\n      - kind: brew\n        formula: jq\n        bins: [jq]\n    os: [\"macos\", \"linux\"]\n---\n# Todoist\n";

    fn search_fixture() -> Value {
        json!({"results": [
            {"slug": "weather", "ownerHandle": "steipete", "displayName": "Weather", "summary": "Get weather.",
             "downloads": 175194, "featured": true, "official": false, "source": "clawhub",
             "install": {"kind": "clawhub"}, "publisher": {"displayName": "Peter", "official": true},
             "native": {"skill": {"isSuspicious": false, "stats": {"stars": 432}}},
             "trust": {"clawHubVerdict": null, "installability": "installable"}},
            {"slug": "weather", "ownerHandle": "someone", "displayName": "Weather 2", "summary": "x",
             "downloads": 50, "source": "clawhub", "publisher": {"displayName": "Some One", "official": false},
             "native": {"skill": {"isSuspicious": false}}, "trust": {"clawHubVerdict": "clean", "installability": "installable"}},
            {"slug": "wallet", "ownerHandle": "starchild-ai-agent", "displayName": "Wallet", "source": "skills-sh",
             "install": {"kind": "github"}, "trust": {"installability": "installable"}},
            {"slug": "bad", "ownerHandle": "evil", "displayName": "Bad", "source": "clawhub",
             "native": {"skill": {"isSuspicious": true}}, "trust": {"clawHubVerdict": "malicious"}},
            {"slug": "../etc", "ownerHandle": "x", "displayName": "Path"}
        ]})
    }

    #[test]
    fn catalog_rows_parse_with_their_trust_signals() {
        let items = parse_catalog(&search_fixture());
        assert_eq!(items.len(), 4, "the unsafe slug is dropped");
        let w = &items[0];
        assert_eq!((w.owner.as_str(), w.slug.as_str()), ("steipete", "weather"));
        assert!(w.official, "publisher.official counts");
        assert!(w.highlighted && w.installable && !w.suspicious);
        assert_eq!((w.downloads, w.stars), (175194, 432));
        assert_eq!(w.url, "https://clawhub.ai/steipete/skills/weather");
        assert!(!items[2].installable, "a listing mirrored from another site is not installed here");
        assert!(items[3].suspicious);
    }

    #[test]
    fn trending_items_parse_too() {
        let v = json!({"items": [{"slug": "clawcall-dev", "displayName": "ClawCall", "source": "clawhub",
            "publisher": {"handle": "clawcall-dev", "official": false}, "metrics": {"lifetimeInstalls": 693},
            "trust": {"clawHubVerdict": "clean", "installability": "installable"}}]});
        let items = parse_catalog(&v);
        assert_eq!(items[0].owner, "clawcall-dev");
        assert_eq!(items[0].downloads, 693);
        assert_eq!(items[0].verdict.as_deref(), Some("clean"));
    }

    #[test]
    fn the_catalog_hides_flagged_skills_and_puts_official_first() {
        let all = shape_catalog(parse_catalog(&search_fixture()), false);
        assert!(all.iter().all(|i| i.slug != "bad"), "flagged never listed");
        assert!(all[0].official);
        let official = shape_catalog(parse_catalog(&search_fixture()), true);
        assert_eq!(official.len(), 1);
        assert_eq!(official[0].owner, "steipete");
    }

    #[test]
    fn needs_read_inline_json_metadata() {
        let n = needs_of(WEATHER_MD);
        assert_eq!(n.programs, vec!["curl"]);
        assert!(n.keys.is_empty());
        assert_eq!(n.websites, vec!["api.open-meteo.com", "wttr.in"]);
    }

    #[test]
    fn needs_read_nested_yaml_metadata() {
        let n = needs_of(TODOIST_MD);
        assert_eq!(n.keys, vec!["TODOIST_API_KEY", "TODOIST_PROJECT_ID"]);
        assert_eq!(n.programs, vec!["curl"]);
        assert_eq!(n.files, vec!["~/.todoist.json"]);
        assert_eq!(n.installs, vec!["brew jq"]);
        assert_eq!(n.os, vec!["macos", "linux"]);
    }

    #[test]
    fn needs_without_frontmatter_are_empty_not_an_error() {
        let n = needs_of("# Just text\nNo frontmatter here.");
        assert_eq!(n, Needs::default());
    }

    fn files(paths: &[&str]) -> Vec<FileEntry> {
        paths.iter().map(|p| FileEntry { path: p.to_string(), size: 100, sha256: "ab".repeat(32) }).collect()
    }

    fn clean() -> Scan {
        Scan { status: "clean".into(), ..Scan::default() }
    }

    #[test]
    fn a_clean_official_skill_needs_one_plain_yes() {
        let g = gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md"]), false);
        assert_eq!(g.level, Level::Ok);
        assert!(!g.needs_extra_ok);
    }

    #[test]
    fn an_unverified_maker_or_scan_warnings_need_the_extra_tick() {
        let g = gate(&clean(), &Moderation::default(), false, &files(&["SKILL.md"]), false);
        assert_eq!(g.level, Level::Caution);
        assert!(g.needs_extra_ok);
        let warned = Scan { has_warnings: true, ..clean() };
        assert_eq!(gate(&warned, &Moderation::default(), true, &files(&["SKILL.md"]), false).level, Level::Caution);
    }

    #[test]
    fn an_unscanned_skill_is_danger() {
        for status in ["none", "error"] {
            let s = Scan { status: status.into(), ..Scan::default() };
            let g = gate(&s, &Moderation::default(), true, &files(&["SKILL.md"]), false);
            assert_eq!(g.level, Level::Danger, "{status}");
            assert!(g.needs_extra_ok);
        }
    }

    #[test]
    fn flagged_malicious_pending_or_taken_down_skills_are_blocked() {
        let f = files(&["SKILL.md"]);
        for status in ["malicious", "suspicious", "pending"] {
            let s = Scan { status: status.into(), ..Scan::default() };
            assert_eq!(gate(&s, &Moderation::default(), true, &f, false).level, Level::Blocked, "{status}");
        }
        for m in [
            Moderation { malware_blocked: true, ..Moderation::default() },
            Moderation { suspicious: true, ..Moderation::default() },
            Moderation { hidden: true, ..Moderation::default() },
            Moderation { removed: true, ..Moderation::default() },
            Moderation { pending_scan: true, ..Moderation::default() },
        ] {
            assert_eq!(gate(&clean(), &m, true, &f, false).level, Level::Blocked, "{m:?}");
        }
    }

    #[test]
    fn programs_paths_and_size_block() {
        assert_eq!(gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md", "run.sh"]), false).level, Level::Blocked);
        assert_eq!(gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md", "run.sh"]), true).level, Level::Ok);
        assert_eq!(gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md", "../x.md"]), false).level, Level::Blocked);
        assert_eq!(gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md", ".clawhub/origin.json"]), false).level, Level::Blocked);
        assert_eq!(gate(&clean(), &Moderation::default(), true, &files(&["README.md"]), false).level, Level::Blocked);
        let big = vec![FileEntry { path: "SKILL.md".into(), size: MAX_TOTAL_BYTES + 1, sha256: String::new() }];
        assert_eq!(gate(&clean(), &Moderation::default(), true, &big, false).level, Level::Blocked);
    }

    /// A request from the Advanced layout (Simple has its own tests below).
    fn req(confirm: bool, accept_risk: bool, token: &str) -> InstallRequest {
        req_from(confirm, accept_risk, token, Some("advanced"))
    }

    fn req_from(confirm: bool, accept_risk: bool, token: &str, layout: Option<&str>) -> InstallRequest {
        InstallRequest {
            owner: "o".into(),
            slug: "s".into(),
            agent: "main".into(),
            token: token.into(),
            confirm,
            accept_risk,
            layout: layout.map(str::to_string),
        }
    }

    #[test]
    fn no_install_without_the_owners_yes() {
        let ok = gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md"]), false);
        let e = check_install(&req(false, true, "t"), "t", &ok, true).unwrap_err();
        assert_eq!(e.0, StatusCode::BAD_REQUEST);
        assert!(check_install(&req(true, false, "t"), "t", &ok, true).is_ok());
    }

    #[test]
    fn warned_skills_need_the_tick_and_blocked_ones_never_install() {
        let caution = gate(&clean(), &Moderation::default(), false, &files(&["SKILL.md"]), false);
        assert!(check_install(&req(true, false, "t"), "t", &caution, false).is_err());
        assert!(check_install(&req(true, true, "t"), "t", &caution, false).is_ok());
        let blocked = gate(&Scan { status: "malicious".into(), ..Scan::default() }, &Moderation::default(), true, &files(&["SKILL.md"]), false);
        let e = check_install(&req(true, true, "t"), "t", &blocked, true).unwrap_err();
        assert_eq!(e.0, StatusCode::FORBIDDEN);
    }

    #[test]
    fn only_an_explicit_advanced_is_advanced() {
        assert!(is_simple(None));
        assert!(is_simple(Some("simple")));
        assert!(is_simple(Some("")));
        assert!(is_simple(Some("anything")));
        assert!(!is_simple(Some("advanced")));
        assert!(!is_simple(Some(" Advanced ")));
    }

    #[test]
    fn simple_blocks_unverified_makers_and_advanced_keeps_the_tick() {
        let caution = gate(&clean(), &Moderation::default(), false, &files(&["SKILL.md"]), false);
        // Simple (or a request naming no layout): refused even with both ticks.
        for layout in [Some("simple"), None] {
            let e = check_install(&req_from(true, true, "t", layout), "t", &caution, false).unwrap_err();
            assert_eq!(e.0, StatusCode::FORBIDDEN, "{layout:?}");
            assert!(e.1.contains("only installs skills from makers ClawHub has verified"), "{}", e.1);
        }
        // Advanced: "Be careful" with the extra tick, as before.
        assert!(check_install(&req_from(true, false, "t", Some("advanced")), "t", &caution, false).is_err());
        assert!(check_install(&req_from(true, true, "t", Some("advanced")), "t", &caution, false).is_ok());
        // A verified maker installs in Simple the same as before.
        let ok = gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md"]), false);
        assert!(check_install(&req_from(true, false, "t", Some("simple")), "t", &ok, true).is_ok());
        let warned = gate(&Scan { has_warnings: true, ..clean() }, &Moderation::default(), true, &files(&["SKILL.md"]), false);
        assert!(check_install(&req_from(true, true, "t", Some("simple")), "t", &warned, true).is_ok());
    }

    #[test]
    fn the_review_shows_simple_its_block_with_no_button() {
        let caution = gate(&clean(), &Moderation::default(), false, &files(&["SKILL.md"]), false);
        let g = gate_for_layout(caution.clone(), false, true);
        assert_eq!(g.level, Level::Blocked);
        assert!(!g.needs_extra_ok);
        assert_eq!(g.reasons[0], SIMPLE_UNVERIFIED);
        assert_eq!(gate_for_layout(caution.clone(), false, false), caution, "Advanced is unchanged");
        let ok = gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md"]), false);
        assert_eq!(gate_for_layout(ok.clone(), true, true), ok, "verified makers are unchanged");
        // Already blocked for another reason: both reasons are said.
        let bad = gate(&Scan { status: "malicious".into(), ..Scan::default() }, &Moderation::default(), false, &files(&["SKILL.md"]), false);
        assert_eq!(gate_for_layout(bad, false, true).reasons.len(), 2);
    }

    #[test]
    fn a_skill_that_changed_since_the_review_is_refused() {
        let ok = gate(&clean(), &Moderation::default(), true, &files(&["SKILL.md"]), false);
        assert_eq!(check_install(&req(true, true, "old"), "new", &ok, true).unwrap_err().0, StatusCode::CONFLICT);
        let a = review_token("o", "s", "1.0.0", &files(&["SKILL.md"]));
        let b = review_token("o", "s", "1.0.1", &files(&["SKILL.md"]));
        assert_ne!(a, b);
        assert_eq!(a, review_token("o", "s", "1.0.0", &files(&["SKILL.md"])));
    }

    #[test]
    fn the_review_reads_clawhubs_answers() {
        let detail = json!({"skill": {"slug": "weather", "displayName": "Weather", "summary": "Get weather.",
            "stats": {"downloads": 10, "stars": 2}, "updatedAt": 1789594554485.0},
            "latestVersion": {"version": "1.0.0", "license": null},
            "owner": {"handle": "steipete", "displayName": "Peter"}, "moderation": null});
        let version = json!({"version": {"version": "1.0.0", "files": [
            {"path": "SKILL.md", "size": 1169, "sha256": "1CA0"}],
            "security": {"status": "clean", "hasWarnings": true, "hasScanResult": true, "scanners": {"llm": {
                "summary": "A weather helper.", "guidance": "Fine if you are OK sending locations.",
                "dimensions": [{"rating": "note", "detail": "Network access via curl."}, {"rating": "ok", "detail": "fine"}]}}}}});
        let r = build_review("steipete", &detail, &version, WEATHER_MD, true, false);
        assert_eq!(r.version, "1.0.0");
        assert_eq!(r.files[0].sha256, "1ca0");
        assert_eq!(r.scan.status, "clean");
        assert_eq!(r.scan.notes, vec!["Network access via curl."]);
        assert_eq!(r.gate.level, Level::Caution, "scan warnings");
        assert_eq!(r.audit_url, "https://clawhub.ai/steipete/skills/weather/security-audit");
        assert_eq!(r.needs.programs, vec!["curl"]);
        assert_eq!(r.token.len(), 64);
    }

    #[test]
    fn names_and_paths_stay_inside() {
        assert!(safe_name("steipete") && safe_name("alibabacloud-iqs-weather-query"));
        assert!(!safe_name("../x") && !safe_name("A") && !safe_name("") && !safe_name(".hidden"));
        assert!(safe_path("SKILL.md") && safe_path("references/a.md"));
        assert!(!safe_path("/etc/passwd") && !safe_path("a/../../b") && !safe_path("C:/x") && !safe_path("a\\b"));
    }

    #[test]
    fn installed_lists_only_what_this_page_put_there() {
        let dir = std::env::temp_dir().join(format!("caelza-clawhub-test-{}", now_secs()));
        let ours = dir.join("weather").join(ORIGIN_DIR);
        std::fs::create_dir_all(&ours).unwrap();
        std::fs::write(ours.join(ORIGIN_FILE), br#"{"slug":"weather","token":"secret-ish"}"#).unwrap();
        std::fs::create_dir_all(dir.join("handmade")).unwrap();
        let list = installed_in(&dir);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["dir_name"], "weather");
        assert!(list[0].get("token").is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
