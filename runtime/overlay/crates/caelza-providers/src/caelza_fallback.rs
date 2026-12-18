//! Backup brains (Caelza 0059): when an agent's own key runs out of credit,
//! stops working, is busy or can't be reached, the agent carries on with the
//! next brain in its list (`[providers.models.<kind>.<alias>] fallback = [...]`,
//! the Runtime's own per-provider chain, which ReliableModelProvider already
//! walks). This module is the Caelza part on top of that walk:
//!
//! * [`switch_reason`] says why a brain failed, in four plain kinds, and
//!   `None` for an ordinary bad request (a malformed message, a request the
//!   provider rejects as such). An ordinary bad request stops the walk: the
//!   next brain would only get the same bad request, and the owner should see
//!   the real error instead of a quiet switch.
//! * [`remember_failure`] keeps the last reason per provider kind, so the note
//!   can say *why* it switched.
//! * [`switch_note`] gives the one short line the chat shows when an agent
//!   switches ("Switched to Caelza Free: your Anthropic credits ran out.") and
//!   when it is back on its first brain ("Back on your Anthropic key."). It
//!   speaks only when something changed: a turn served by the same backup as
//!   the turn before says nothing.
//!
//! Nothing here reads or prints a key: the classifier sees provider error text
//! only after `sanitize_api_error`, and the notes name companies, not secrets.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::OnceLock;

use crate::reliable::ProviderFallbackInfo;

/// Why a brain was left for the next one in the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SwitchReason {
    /// Out of credit / balance / quota, or a billing problem (402, "credit balance is too low").
    Credits,
    /// The key was refused (401 / 403, "invalid api key").
    Key,
    /// Busy or rate limited (429, Caelza Free's `pool_empty` / `upstream_busy`, overloaded).
    Busy,
    /// Down or unreachable (5xx, timeouts, refused connections, a model that isn't there).
    Down,
}

/// Words that mean the account ran out of money, whatever status carried them
/// (Anthropic says it with a 400, OpenAI with a 429, OpenRouter with a 402).
const CREDIT_HINTS: &[&str] = &[
    "credit balance",
    "insufficient credit",
    "insufficient_credit",
    "insufficient balance",
    "insufficient_balance",
    "insufficient funds",
    "insufficient_funds",
    "insufficient quota",
    "insufficient_quota",
    "exceeded your current quota",
    "out of credits",
    "out of credit",
    "no credits",
    "credits exhausted",
    "quota exhausted",
    "billing",
    "payment required",
    "purchase credits",
    "add credits",
    "plan does not include",
];

const KEY_HINTS: &[&str] = &[
    "invalid api key",
    "invalid x-api-key",
    "incorrect api key",
    "invalid_api_key",
    "api key not valid",
    "authentication failed",
    "authentication_error",
    "unauthorized",
    "permission denied",
    "permission_error",
    "invalid token",
    "token expired",
];

const BUSY_HINTS: &[&str] = &[
    "pool_empty",
    "upstream_busy",
    "slow_down",
    "too many requests",
    "rate limit",
    "rate_limit",
    "overloaded",
    "resource_exhausted",
    "busy right now",
];

const DOWN_HINTS: &[&str] = &[
    "timed out",
    "timeout",
    "connection refused",
    "connection reset",
    "error sending request",
    "failed to connect",
    "dns error",
    "unavailable",
    "bad gateway",
    "model not found",
    "model_not_found",
    "does not exist",
    "no such model",
    "paused",
];

/// HTTP statuses that mean "this request is wrong", not "this brain can't take it".
const BAD_REQUEST_STATUSES: &[u16] = &[400, 405, 409, 413, 415, 422];

/// The first status-shaped number (three digits, no letter or digit on either
/// side) in 400..600, the way provider errors embed it ("API error (402): ...").
fn status_in(text: &str) -> Option<u16> {
    let b = text.as_bytes();
    let mut i = 0;
    while i + 3 <= b.len() {
        let run = &b[i..i + 3];
        let left_ok = i == 0 || !b[i - 1].is_ascii_alphanumeric();
        let right_ok = i + 3 == b.len() || !b[i + 3].is_ascii_alphanumeric();
        if left_ok && right_ok && run.iter().all(u8::is_ascii_digit) {
            if let Ok(code) = text[i..i + 3].parse::<u16>()
                && (400..600).contains(&code)
            {
                return Some(code);
            }
        }
        i += 1;
    }
    None
}

fn typed_status(err: &anyhow::Error) -> Option<u16> {
    err.chain().find_map(|cause| {
        if let Some(e) = cause.downcast_ref::<reqwest::Error>() {
            return e.status().map(|s| s.as_u16());
        }
        cause
            .downcast_ref::<crate::reliable::ProviderHttpError>()
            .map(crate::reliable::ProviderHttpError::status)
    })
}

/// Why `err` should move the agent to its next brain, or `None` for an
/// ordinary bad request that should stop the walk and be shown as it is.
pub fn switch_reason(err: &anyhow::Error) -> Option<SwitchReason> {
    let text = err
        .chain()
        .map(|c| c.to_string())
        .collect::<Vec<_>>()
        .join(" | ");
    reason_for(typed_status(err), &text)
}

/// [`switch_reason`] over a status (when the transport gave one) and the error's text.
pub fn reason_for(status: Option<u16>, text: &str) -> Option<SwitchReason> {
    let lower = text.to_lowercase();
    let has = |hints: &[&str]| hints.iter().any(|h| lower.contains(h));
    let status = status.or_else(|| status_in(&lower));

    if status == Some(402) || has(CREDIT_HINTS) {
        return Some(SwitchReason::Credits);
    }
    if matches!(status, Some(401 | 403)) || has(KEY_HINTS) {
        return Some(SwitchReason::Key);
    }
    if matches!(status, Some(429 | 529)) || has(BUSY_HINTS) {
        return Some(SwitchReason::Busy);
    }
    if matches!(status, Some(404 | 408)) || status.is_some_and(|s| s >= 500) || has(DOWN_HINTS) {
        return Some(SwitchReason::Down);
    }
    match status {
        Some(code) if BAD_REQUEST_STATUSES.contains(&code) => None,
        // Any other 4xx we don't know: treat it as the request's fault.
        Some(code) if (400..500).contains(&code) => None,
        // No status and no words we know: a transport failure. Better to keep talking.
        _ => Some(SwitchReason::Down),
    }
}

/// An ordinary bad request ends the walk (no quiet switch to a brain that
/// would get the same bad request). A typed model refusal is not ours to
/// judge: the Runtime's own safeguard fallback keeps moving on.
pub fn stops_the_chain(err: &anyhow::Error) -> bool {
    if err.downcast_ref::<crate::AnthropicRefusalError>().is_some() {
        return false;
    }
    switch_reason(err).is_none()
}

fn reasons() -> &'static Mutex<HashMap<String, SwitchReason>> {
    static R: OnceLock<Mutex<HashMap<String, SwitchReason>>> = OnceLock::new();
    R.get_or_init(|| Mutex::new(HashMap::new()))
}

fn on_backup() -> &'static Mutex<HashMap<String, String>> {
    static B: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    B.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Remember why `provider` (a provider kind, "anthropic", or a ref, "anthropic.default") just failed.
pub fn remember_failure(provider: &str, err: &anyhow::Error) {
    if let Some(reason) = switch_reason(err)
        && let Ok(mut map) = reasons().lock()
    {
        map.insert(kind_of(provider).to_string(), reason);
    }
}

fn take_reason(provider: &str) -> Option<SwitchReason> {
    reasons().lock().ok().and_then(|mut m| m.remove(kind_of(provider)))
}

fn kind_of(provider: &str) -> &str {
    provider.split('.').next().unwrap_or(provider).trim()
}

/// A brain's name in plain words: the company for a key, "Caelza Free", or
/// the model on this device / hub.
pub fn brain_name(provider: &str) -> String {
    // An agent's own copy of a brain (`<type>.<alias>__<agent>`, gateway api_caelza_brains.rs) is that brain.
    let p = provider.trim();
    let p = p.split_once("__").map_or(p, |(base, _)| base);
    if p == "custom.caelza_free" {
        return "Caelza Free".into();
    }
    if p == "custom.caelza_plus" {
        return "Caelza Plus".into();
    }
    match kind_of(p) {
        // Caelza writes only one custom brain, the free relay.
        "custom" => "Caelza Free".into(),
        "llamacpp" => "the model on this phone".into(),
        "ollama" => "the model on your hub".into(),
        "anthropic" => "Anthropic".into(),
        "openai" => "OpenAI".into(),
        "openrouter" => "OpenRouter".into(),
        "gemini" | "google" => "Google Gemini".into(),
        "minimax" => "MiniMax".into(),
        "deepseek" => "DeepSeek".into(),
        "nvidia" => "NVIDIA".into(),
        "xai" => "xAI".into(),
        "groq" => "Groq".into(),
        "mistral" => "Mistral".into(),
        "moonshot" => "Moonshot".into(),
        "zai" | "glm" => "Z.AI".into(),
        other => {
            let mut c = other.chars();
            match c.next() {
                Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                None => "your brain".into(),
            }
        }
    }
}

fn is_key_brain(provider: &str) -> bool {
    !matches!(kind_of(provider), "custom" | "llamacpp" | "ollama")
}

/// "your Anthropic key", "Caelza Free", "the model on this phone".
fn brain_phrase(provider: &str) -> String {
    let name = brain_name(provider);
    if is_key_brain(provider) { format!("your {name} key") } else { name }
}

fn why(reason: Option<SwitchReason>, from: &str) -> String {
    let name = brain_name(from);
    let key = is_key_brain(from);
    match (reason, key) {
        (Some(SwitchReason::Credits), true) => format!("your {name} credits ran out"),
        (Some(SwitchReason::Credits), false) => format!("{name} ran out for now"),
        (Some(SwitchReason::Key), true) => format!("your {name} key stopped working"),
        (Some(SwitchReason::Key), false) => format!("{name} turned us away"),
        (Some(SwitchReason::Busy), _) => format!("{name} is busy right now"),
        (Some(SwitchReason::Down), _) => format!("{name} couldn't be reached"),
        (None, _) => format!("{name} didn't answer"),
    }
}

/// The one-line note for this turn, or `None` when nothing changed.
///
/// `agent` keys the memory of which brain the agent was on last turn;
/// `primary` is the agent's own brain (`agents.<name>.model_provider`);
/// `fallback` is the Runtime's record of a turn served by another provider.
/// A record that stays on the same provider kind (a `fallback_models` swap,
/// a plain retry) is not a switch of brains and is left to the Runtime's own notice.
pub fn switch_note(agent: &str, primary: &str, fallback: Option<&ProviderFallbackInfo>) -> Option<String> {
    let crossed = fallback.filter(|f| kind_of(&f.actual_provider) != kind_of(&f.requested_provider));
    let mut map = on_backup().lock().ok()?;
    match crossed {
        Some(f) => {
            let now = f.actual_provider.clone();
            let reason = take_reason(&f.requested_provider);
            if map.get(agent).is_some_and(|was| kind_of(was) == kind_of(&now)) {
                return None;
            }
            map.insert(agent.to_string(), now.clone());
            let from = if f.requested_provider.trim().is_empty() { primary } else { f.requested_provider.as_str() };
            Some(format!("Switched to {}: {}.", brain_name(&now), why(reason, from)))
        }
        None => {
            // A same-kind record means the first brain answered after all.
            map.remove(agent)?;
            Some(format!("Back on {}.", brain_phrase(primary)))
        }
    }
}

/// `response` with the switch / back note after it (a blank line between), unchanged when there is none.
pub fn with_switch_note(response: String, note: Option<&str>) -> String {
    match note {
        None => response,
        Some(n) if response.is_empty() => format!("_{n}_"),
        Some(n) => format!("{response}\n\n_{n}_"),
    }
}

/// The Runtime's own model-fallback notice is for a model swap inside one
/// provider. Across providers the plain [`switch_note`] replaces it, once per switch.
pub fn runtime_notice_wanted(fallback: &ProviderFallbackInfo) -> bool {
    kind_of(&fallback.actual_provider) == kind_of(&fallback.requested_provider)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(req: &str, act: &str) -> ProviderFallbackInfo {
        ProviderFallbackInfo {
            requested_provider: req.into(),
            requested_model: "m1".into(),
            actual_provider: act.into(),
            actual_model: "m2".into(),
        }
    }

    #[test]
    fn credits_are_caught_whatever_status_carries_them() {
        // Anthropic: a 400 with the words.
        assert_eq!(
            reason_for(None, "Anthropic API error (400): Your credit balance is too low to access the Anthropic API."),
            Some(SwitchReason::Credits)
        );
        // OpenRouter: 402.
        assert_eq!(reason_for(Some(402), "Insufficient credits"), Some(SwitchReason::Credits));
        assert_eq!(reason_for(None, "OpenRouter API error (402 Payment Required)"), Some(SwitchReason::Credits));
        // OpenAI: a 429 that is really an empty account.
        assert_eq!(
            reason_for(Some(429), "You exceeded your current quota, please check your plan and billing details. insufficient_quota"),
            Some(SwitchReason::Credits)
        );
        // DeepSeek.
        assert_eq!(reason_for(None, "API error (402): Insufficient Balance"), Some(SwitchReason::Credits));
    }

    #[test]
    fn a_refused_key_busy_and_down_are_told_apart() {
        assert_eq!(reason_for(Some(401), "Unauthorized"), Some(SwitchReason::Key));
        assert_eq!(reason_for(None, "Anthropic API error (401): invalid x-api-key"), Some(SwitchReason::Key));
        assert_eq!(reason_for(Some(403), ""), Some(SwitchReason::Key));
        assert_eq!(reason_for(Some(429), "Too Many Requests"), Some(SwitchReason::Busy));
        // Caelza Free's relay (relay/lib/relay.mjs).
        assert_eq!(
            reason_for(None, "Custom API error (429): {\"error\":{\"code\":\"pool_empty\"}}"),
            Some(SwitchReason::Busy)
        );
        assert_eq!(reason_for(None, "Custom API error (502): upstream_busy"), Some(SwitchReason::Busy));
        assert_eq!(reason_for(Some(503), "paused"), Some(SwitchReason::Down));
        assert_eq!(reason_for(Some(500), "internal"), Some(SwitchReason::Down));
        assert_eq!(reason_for(None, "error sending request for url: operation timed out"), Some(SwitchReason::Down));
        assert_eq!(reason_for(None, "connection refused (os error 111)"), Some(SwitchReason::Down));
        assert_eq!(reason_for(Some(404), "model not found"), Some(SwitchReason::Down));
    }

    #[test]
    fn an_ordinary_bad_request_stays_put() {
        assert_eq!(reason_for(Some(400), "messages: text content blocks must be non-empty"), None);
        assert_eq!(reason_for(None, "API error (422): Unprocessable Entity: bad field"), None);
        assert_eq!(reason_for(Some(413), "request too large"), None);
        assert_eq!(reason_for(Some(418), "teapot"), None);
        let e = anyhow::anyhow!("Anthropic API error (400): invalid_request_error: tool_use ids must be unique");
        assert!(stops_the_chain(&e));
        let e = anyhow::anyhow!("Anthropic API error (400): Your credit balance is too low");
        assert!(!stops_the_chain(&e));
        // Timing numbers are not statuses.
        assert_eq!(status_in("idle for 480s"), None);
        assert_eq!(status_in("error (402):"), Some(402));
    }

    #[test]
    fn names_are_plain() {
        assert_eq!(brain_name("custom.caelza_free"), "Caelza Free");
        assert_eq!(brain_name("custom.caelza_free__cael"), "Caelza Free");
        assert_eq!(brain_name("custom.caelza_plus__main"), "Caelza Plus");
        assert_eq!(brain_name("anthropic.default__main"), "Anthropic");
        assert_eq!(brain_name("llamacpp.local"), "the model on this phone");
        assert_eq!(brain_name("ollama"), "the model on your hub");
        assert_eq!(brain_name("anthropic.default"), "Anthropic");
        assert_eq!(brain_name("fireworks"), "Fireworks");
        assert_eq!(brain_phrase("anthropic.default"), "your Anthropic key");
        assert_eq!(brain_phrase("custom.caelza_free"), "Caelza Free");
    }

    #[test]
    fn one_note_on_the_switch_none_while_on_backup_one_on_the_way_back() {
        let agent = "test-agent-switch";
        let e = anyhow::anyhow!("Anthropic API error (400): Your credit balance is too low");
        remember_failure("anthropic", &e);
        let f = info("anthropic", "custom");
        assert_eq!(
            switch_note(agent, "anthropic.default", Some(&f)).as_deref(),
            Some("Switched to Caelza Free: your Anthropic credits ran out.")
        );
        // Still on Caelza Free next turn: quiet.
        assert_eq!(switch_note(agent, "anthropic.default", Some(&f)), None);
        // Caelza Free ran dry too: down to the phone's own model.
        remember_failure("anthropic", &e);
        let g = info("anthropic", "llamacpp");
        assert_eq!(
            switch_note(agent, "anthropic.default", Some(&g)).as_deref(),
            Some("Switched to the model on this phone: your Anthropic credits ran out.")
        );
        // The key works again.
        assert_eq!(switch_note(agent, "anthropic.default", None).as_deref(), Some("Back on your Anthropic key."));
        assert_eq!(switch_note(agent, "anthropic.default", None), None);
    }

    #[test]
    fn free_first_agents_get_free_words() {
        let agent = "test-agent-free";
        let e = anyhow::anyhow!("Custom API error (429): pool_empty");
        remember_failure("custom", &e);
        assert_eq!(
            switch_note(agent, "custom.caelza_free", Some(&info("custom", "llamacpp"))).as_deref(),
            Some("Switched to the model on this phone: Caelza Free is busy right now.")
        );
        assert_eq!(switch_note(agent, "custom.caelza_free", None).as_deref(), Some("Back on Caelza Free."));
    }

    #[test]
    fn a_model_swap_inside_one_provider_is_not_a_switch_of_brains() {
        let agent = "test-agent-same";
        let f = info("anthropic", "anthropic");
        assert_eq!(switch_note(agent, "anthropic.default", Some(&f)), None);
        assert!(runtime_notice_wanted(&f));
        assert!(!runtime_notice_wanted(&info("anthropic", "custom")));
    }

    #[test]
    fn the_note_sits_after_the_reply() {
        assert_eq!(with_switch_note("hi".into(), Some("Back on Caelza Free.")), "hi\n\n_Back on Caelza Free._");
        assert_eq!(with_switch_note("hi".into(), None), "hi");
        assert_eq!(with_switch_note(String::new(), Some("x")), "_x_");
    }
}
