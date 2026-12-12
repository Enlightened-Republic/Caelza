//! Caelza: check-ins, the agents' own messages to their person (the Runtime's
//! `check_in.rs` does the checking in; this is the dashboard's view of it).
//!
//! - `GET /api/check-in` → `{settings, agents, every_choices, free_min_every}`:
//!   the settings (`<install root>/check-in/settings.json`, defaults when there
//!   is none), and each agent that can check in with its name, whether it is
//!   on, whether its first meeting is over (`ready`), whether it runs on
//!   Caelza Free (its interval is at least 4 hours then) and its last check-in.
//! - `PUT /api/check-in` with the settings → the settings as kept, or 400 with
//!   what is wrong in plain words.
//! - `GET /api/check-in/messages?agent=<alias>&limit=<n>` → `{messages}`: the
//!   newest messages the agent wrote (oldest first, at most 50), for the chat
//!   page's "While you were away" strip. Held ones (waiting for the daily
//!   update) say so.
use super::AppState;
use super::api::require_auth;
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use caelza_runtime::check_in::{self, Settings};
use serde::Deserialize;
use serde_json::{Value, json};

const MAX_MESSAGES: usize = 50;

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

/// Each agent that could check in (not Cael), as the settings card lists them.
pub fn agents_json(config: &caelza_config::schema::Config, settings: &Settings, state: &check_in::State) -> Value {
    let mut out = Vec::new();
    for (alias, agent) in &config.agents {
        if !agent.enabled || check_in::NO_CHECK_IN_AGENTS.contains(&alias.as_str()) {
            continue;
        }
        let ws = config.agent_workspace_dir(alias);
        let identity = std::fs::read_to_string(ws.join("IDENTITY.md")).unwrap_or_default();
        let name = caelza_runtime::diary::persona_from(&identity, "", alias).name;
        let free = agent.model_provider.trim() == check_in::FREE_PROVIDER;
        out.push(json!({
            "alias": alias,
            "name": name,
            "on": settings.enabled && !settings.off.iter().any(|a| a == alias),
            "ready": check_in::onboarded(&ws),
            "free": free,
            "every_minutes": settings.every_for(free),
            "last_check": state.agents.get(alias).and_then(|s| s.last_check),
        }));
    }
    Value::Array(out)
}

/// GET /api/check-in
pub async fn handle_check_in_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let config = state.config.read().clone();
    let root = config.install_root_dir();
    let settings = check_in::load_settings(&root);
    let st = check_in::load_state(&root);
    Json(json!({
        "settings": settings,
        "agents": agents_json(&config, &settings, &st),
        "every_choices": check_in::EVERY_CHOICES,
        "free_min_every": check_in::FREE_MIN_EVERY,
        "max_cap": check_in::MAX_CAP,
    }))
    .into_response()
}

/// PUT /api/check-in
pub async fn handle_check_in_put(State(state): State<AppState>, headers: HeaderMap, raw: axum::body::Bytes) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let wanted: Settings = match serde_json::from_slice(&raw) {
        Ok(s) => s,
        Err(e) => return error_response(StatusCode::BAD_REQUEST, format!("those settings could not be read: {e}")),
    };
    let root = state.config.read().install_root_dir();
    match check_in::save_settings(&root, &wanted) {
        Ok(kept) => Json(json!({"settings": kept})).into_response(),
        Err(e) => error_response(StatusCode::BAD_REQUEST, e),
    }
}

#[derive(Debug, Deserialize)]
pub struct MessagesQuery {
    pub agent: Option<String>,
    pub limit: Option<usize>,
}

/// The newest `limit` messages of one agent (all agents when `agent` is none), oldest first.
pub fn messages_for(notes: Vec<check_in::Note>, agent: Option<&str>, limit: usize) -> Vec<check_in::Note> {
    let mut picked: Vec<check_in::Note> = notes.into_iter().filter(|n| agent.is_none_or(|a| n.agent == a)).collect();
    let limit = limit.clamp(1, MAX_MESSAGES);
    if picked.len() > limit {
        picked = picked.split_off(picked.len() - limit);
    }
    picked
}

/// GET /api/check-in/messages
pub async fn handle_check_in_messages(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<MessagesQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let root = state.config.read().install_root_dir();
    let agent = q.agent.as_deref().map(str::trim).filter(|a| !a.is_empty());
    let messages = messages_for(check_in::read_outbox(&root), agent, q.limit.unwrap_or(10));
    Json(json!({"messages": messages})).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: i64, agent: &str) -> check_in::Note {
        check_in::Note {
            id,
            at: id,
            agent: agent.into(),
            name: agent.into(),
            text: format!("m{id}"),
            kind: "note".into(),
            held: false,
            to: vec!["app".into()],
        }
    }

    #[test]
    fn messages_are_one_agents_newest_oldest_first_and_capped() {
        let notes: Vec<_> = (1..=80).map(|i| note(i, if i % 2 == 0 { "pip" } else { "rook" })).collect();
        let pip = messages_for(notes.clone(), Some("pip"), 3);
        assert_eq!(pip.iter().map(|n| n.id).collect::<Vec<_>>(), vec![76, 78, 80]);
        assert_eq!(messages_for(notes.clone(), None, 500).len(), MAX_MESSAGES);
        assert_eq!(messages_for(notes.clone(), Some("nobody"), 5).len(), 0);
        assert_eq!(messages_for(notes, Some("pip"), 0).len(), 1);
    }

    #[test]
    fn the_settings_go_over_the_wire_as_the_runtime_keeps_them() {
        let v = serde_json::to_value(Settings::default()).unwrap();
        for k in ["enabled", "every_minutes", "two_phase", "cap_per_day", "quiet_from", "quiet_to", "digest_at", "app", "channel", "to", "off"] {
            assert!(v.get(k).is_some(), "{k}");
        }
        // A partial body (an older dashboard) keeps the defaults for the rest.
        let s: Settings = serde_json::from_str(r#"{"every_minutes":120}"#).unwrap();
        assert_eq!(s.every_minutes, 120);
        assert!(s.two_phase && s.app && s.cap_per_day.is_none());
    }
}
