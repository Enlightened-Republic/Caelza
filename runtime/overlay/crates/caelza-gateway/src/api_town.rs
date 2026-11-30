//! Caelza: the Town tab. The dashboard shows Ether Hollow, the town's own web
//! build, in a frame once the owner has a resident; this module says which
//! town to show and lets the dashboard's CSP allow framing that one origin.
//!
//! - `GET /api/town` → `{url, origin, follow_param, source}`: the town's web
//!   address, its origin (what `frame-src` allows), the query parameter the
//!   town follows a resident by (`follow`: tripp/visitor_ghosts.gd reads
//!   `?follow=<name>` and a parent's `eh-follow:<name>` message) and where the
//!   address came from (`env`, `file` or `default`)
//!
//! The address is `CAELZA_TOWN_URL` when set, else `url` in
//! `<install root>/town.json`, else [`DEFAULT_TOWN_URL`]; `follow_param` is
//! `follow_param` in the same file (`[a-z_]`, up to 32; `""` or `null` for a
//! town that cannot follow), else [`DEFAULT_FOLLOW_PARAM`]. Only `https://` (or
//! `http://` to this machine, for a local copy of the town) is accepted, the
//! same rule as the support endpoint. The origin is remembered when the
//! gateway starts and on every read, and `security_headers.rs` (patch 0041)
//! appends `frame-src 'self' <origin>` to the dashboard's CSP, so a changed
//! address takes effect on the dashboard's next load. Nothing here talks to
//! the town; the frame is the browser's own visit.
use super::AppState;
use super::api::require_auth;
use axum::{
    extract::State,
    http::HeaderMap,
    response::{IntoResponse, Json, Response},
};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::RwLock;

pub const DEFAULT_TOWN_URL: &str = "https://etherhollow.enlightenedrepublic.online/";
pub const TOWN_URL_ENV: &str = "CAELZA_TOWN_URL";
pub const TOWN_FILE: &str = "town.json";
/// The parameter Ether Hollow follows a resident by (since 2026-11-30).
pub const DEFAULT_FOLLOW_PARAM: &str = "follow";
const MAX_URL: usize = 300;

/// The town's origin the dashboard's CSP frames; `None` until first resolved.
static FRAME_ORIGIN: RwLock<Option<String>> = RwLock::new(None);

/// The town the dashboard shows, and where that came from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Town {
    pub url: String,
    pub origin: String,
    pub follow_param: Option<String>,
    pub source: &'static str,
}

/// A host name or address a CSP source can carry: letters, digits, dots and hyphens.
fn host_ok(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && !host.starts_with('.')
        && !host.starts_with('-')
}

/// `scheme://host[:port]` of a town address, or `None` when it is not one we frame:
/// `https://` anywhere, `http://` only to localhost / 127.0.0.1. No user info, no
/// spaces, nothing a CSP header could be broken with.
pub fn origin_of(url: &str) -> Option<String> {
    let url = url.trim();
    if url.len() > MAX_URL || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let (scheme, rest) = if let Some(r) = url.strip_prefix("https://") {
        ("https", r)
    } else if let Some(r) = url.strip_prefix("http://") {
        ("http", r)
    } else {
        return None;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return None;
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    if !host_ok(host) {
        return None;
    }
    if let Some(p) = port {
        if p.is_empty() || p.len() > 5 || !p.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
    }
    if scheme == "http" && host != "localhost" && host != "127.0.0.1" {
        return None;
    }
    let host = host.to_ascii_lowercase();
    Some(match port {
        Some(p) => format!("{scheme}://{host}:{p}"),
        None => format!("{scheme}://{host}"),
    })
}

/// The follow parameter's name as the town would read it: `[a-z_]`, 1 to 32.
pub fn follow_param_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 32 && name.chars().all(|c| c.is_ascii_lowercase() || c == '_')
}

/// Which town: the env var, else town.json's `url`, else the live town.
pub fn resolve(env: Option<String>, root: &Path) -> Town {
    let file: Option<Value> = std::fs::read_to_string(root.join(TOWN_FILE))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok());
    let follow_param = match file.as_ref().and_then(|v| v.get("follow_param")) {
        // Said in the file: that one, or none ("", null, or a name the town would not read).
        Some(v) => v.as_str().map(|s| s.trim().to_string()).filter(|s| follow_param_ok(s)),
        None => Some(DEFAULT_FOLLOW_PARAM.to_string()),
    };
    let pick = |url: String, source: &'static str| -> Option<Town> {
        origin_of(&url).map(|origin| Town { url, origin, follow_param: follow_param.clone(), source })
    };
    if let Some(t) = env.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).and_then(|u| pick(u, "env")) {
        return t;
    }
    let from_file = file
        .as_ref()
        .and_then(|v| v.get("url").and_then(Value::as_str))
        .map(|s| s.trim().to_string())
        .and_then(|u| pick(u, "file"));
    if let Some(t) = from_file {
        return t;
    }
    pick(DEFAULT_TOWN_URL.to_string(), "default").expect("the default town address is framable")
}

/// Resolve the town and remember its origin for the CSP.
pub fn remember(root: &Path) -> Town {
    let town = resolve(std::env::var(TOWN_URL_ENV).ok(), root);
    if let Ok(mut slot) = FRAME_ORIGIN.write() {
        *slot = Some(town.origin.clone());
    }
    town
}

/// The origin `frame-src` allows besides 'self': the remembered town's, else the live town's.
pub fn frame_origin() -> String {
    FRAME_ORIGIN
        .read()
        .ok()
        .and_then(|slot| slot.clone())
        .or_else(|| origin_of(DEFAULT_TOWN_URL))
        .unwrap_or_default()
}

/// The `frame-src` directive the dashboard's CSP ends with.
pub fn frame_src_directive() -> String {
    let origin = frame_origin();
    if origin.is_empty() { "frame-src 'self'".to_string() } else { format!("frame-src 'self' {origin}") }
}

pub fn town_json(town: &Town) -> Value {
    json!({
        "url": town.url,
        "origin": town.origin,
        "follow_param": town.follow_param,
        "source": town.source,
    })
}

/// GET /api/town: the town the Town tab frames.
pub async fn handle_town_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let root = state.config.read().install_root_dir();
    Json(town_json(&remember(&root))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("caelza-town-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn origins_are_scheme_host_and_port_only() {
        assert_eq!(origin_of(DEFAULT_TOWN_URL).as_deref(), Some("https://etherhollow.enlightenedrepublic.online"));
        assert_eq!(origin_of("https://Town.Example/play?x=1").as_deref(), Some("https://town.example"));
        assert_eq!(origin_of("http://127.0.0.1:8060/").as_deref(), Some("http://127.0.0.1:8060"));
        assert_eq!(origin_of("http://localhost:3000").as_deref(), Some("http://localhost:3000"));
    }

    #[test]
    fn anything_a_header_could_break_on_is_refused() {
        for bad in [
            "http://town.example/",
            "ftp://town.example/",
            "https://",
            "https://user@town.example/",
            "https://town.example; script-src *",
            "https://town.example:80a/",
            "https://town example/",
            "javascript:alert(1)",
            "https://town.example'/",
        ] {
            assert_eq!(origin_of(bad), None, "{bad}");
        }
    }

    #[test]
    fn env_beats_the_file_and_the_file_beats_the_default() {
        let dir = tmp("order");
        let t = resolve(None, &dir);
        assert_eq!((t.url.as_str(), t.source), (DEFAULT_TOWN_URL, "default"));
        assert_eq!(t.follow_param.as_deref(), Some(DEFAULT_FOLLOW_PARAM), "the live town follows by ?follow=");
        std::fs::write(dir.join(TOWN_FILE), r#"{"url": "https://copy.example/town/", "follow_param": "follow"}"#).unwrap();
        let t = resolve(None, &dir);
        assert_eq!((t.origin.as_str(), t.source), ("https://copy.example", "file"));
        assert_eq!(t.follow_param.as_deref(), Some("follow"));
        let t = resolve(Some("http://127.0.0.1:8060/".into()), &dir);
        assert_eq!((t.origin.as_str(), t.source), ("http://127.0.0.1:8060", "env"));
        // A bad env value falls through to the file, a bad file to the default.
        assert_eq!(resolve(Some("http://evil.example/".into()), &dir).source, "file");
        std::fs::write(dir.join(TOWN_FILE), r#"{"url": "ftp://x", "follow_param": "Follow Me"}"#).unwrap();
        let t = resolve(None, &dir);
        assert_eq!(t.source, "default");
        assert_eq!(t.follow_param, None, "a name the town would not read: no follow");
        std::fs::write(dir.join(TOWN_FILE), r#"{"url": "https://copy.example/", "follow_param": null}"#).unwrap();
        assert_eq!(resolve(None, &dir).follow_param, None, "a town that cannot follow says so");
        std::fs::write(dir.join(TOWN_FILE), r#"{"url": "https://copy.example/"}"#).unwrap();
        assert_eq!(resolve(None, &dir).follow_param.as_deref(), Some(DEFAULT_FOLLOW_PARAM));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_csp_frames_the_remembered_town() {
        let dir = tmp("csp");
        std::fs::write(dir.join(TOWN_FILE), r#"{"url": "https://copy.example/"}"#).unwrap();
        let t = remember(&dir);
        assert_eq!(t.origin, "https://copy.example");
        assert_eq!(frame_src_directive(), "frame-src 'self' https://copy.example");
        let _ = std::fs::remove_dir_all(&dir);
        let t = remember(&tmp("csp-default"));
        assert_eq!(frame_src_directive(), format!("frame-src 'self' {}", t.origin));
    }
}
