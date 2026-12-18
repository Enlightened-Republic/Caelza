//! Caelza: every agent picks its own model, whatever brain it is on.
//!
//! The Runtime keeps the model on the provider entry (`[providers.models.<type>.<alias>]
//! model = …`), not on the agent, and some hundred places in the engine read it
//! from there. So when an agent picks a model on a brain another agent is on with
//! a different model, it gets its own entry instead: `<type>.<alias>__<agent>`, a
//! copy of the brain's entry (uri, extra headers such as `X-Caelza-Device`, the
//! family's own settings and the key) with its own model. The key is copied here,
//! inside the Runtime, so it never comes back to the page.
//!
//! `POST /api/caelza/brains` with one of:
//! - `{op: "own", base: "<type>.<alias>", agent, model}` → `{provider}`: make or
//!   refresh `<type>.<alias>__<agent>` from the base and set its model. The page
//!   then points the agent at it (lib/brain.ts giveBrain, which also reloads).
//!   An existing copy keeps its own backup list; everything else follows the base.
//! - `{op: "sync", base}` → `{updated: [...]}`: after the base's key (or relay
//!   address) changed, every copy of it takes the new one, keeping its own model
//!   and backup list.
//! - `{op: "tidy"}` → `{removed: [...]}`: copies no agent is on any more (the
//!   agent picked another brain, or was deleted) are taken away, key and all.
//!   A copy something still names (an agent, a classifier, a backup list) stays.
//!
//! Nothing here moves an agent; the page does that, the same way as any pick.
use super::AppState;
use super::api::require_auth;
use crate::principal_gate::{ConfigWriteSet, RequestPrincipal, authorize_config_write};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use caelza_config::providers::ModelProviders;
use serde_json::{Value, json};
use std::collections::HashSet;

/// Between a brain's alias and the agent its copy belongs to (web lib/ownBrain.logic.ts COPY_SEP).
pub const COPY_SEP: &str = "__";

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

fn plain_name(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    s.len() <= 64 && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// `<type>.<alias>` split, both parts plain names; `None` otherwise.
pub fn split_ref(r: &str) -> Option<(&str, &str)> {
    let (family, alias) = r.trim().split_once('.')?;
    (plain_name(family) && plain_name(alias)).then_some((family, alias))
}

/// The copy's alias for `agent` on the brain `alias`.
pub fn copy_alias(alias: &str, agent: &str) -> String {
    format!("{alias}{COPY_SEP}{agent}")
}

/// A copy's base alias and agent, or `None` for a brain's own entry.
pub fn copy_of(alias: &str) -> Option<(&str, &str)> {
    let (base, agent) = alias.split_once(COPY_SEP)?;
    (!base.is_empty() && !agent.is_empty()).then_some((base, agent))
}

/// The whole typed entry (the family's own settings with it) cloned from one alias to another.
fn clone_slot(models: &mut ModelProviders, family: &str, from: &str, to: &str) -> bool {
    macro_rules! emit_clone {
        ($(($field:ident, $type_str:literal, $cfg_ty:ty)),+ $(,)?) => {
            match family {
                $( $type_str => match models.$field.get(from).cloned() {
                    Some(entry) => {
                        models.$field.insert(to.to_string(), entry);
                        true
                    }
                    None => false,
                }, )+
                _ => false,
            }
        };
    }
    caelza_config::for_each_model_provider_slot!(emit_clone)
}

/// Re-clone `copy` from `base`, keeping what is the copy's own: its model and its backup lists.
fn refresh(models: &mut ModelProviders, family: &str, base: &str, copy: &str) -> bool {
    let kept = models
        .find(family, copy)
        .map(|c| (c.model.clone(), c.fallback.clone(), c.fallback_models.clone()));
    if !clone_slot(models, family, base, copy) {
        return false;
    }
    if let (Some((model, fallback, fallback_models)), Some(c)) = (kept, models.ensure(family, copy)) {
        c.model = model;
        c.fallback = fallback;
        c.fallback_models = fallback_models;
    }
    true
}

/// Make or refresh `agent`'s own copy of `<family>.<alias>` with `model`; its `<type>.<alias>` ref.
pub fn own(models: &mut ModelProviders, agents: &HashSet<String>, family: &str, alias: &str, agent: &str, model: &str) -> Result<String, String> {
    if !plain_name(family) || !plain_name(alias) || copy_of(alias).is_some() {
        return Err("not a brain".into());
    }
    if !plain_name(agent) || !agents.contains(agent) {
        return Err("no such agent".into());
    }
    let model = model.trim();
    if model.is_empty() || model.len() > 300 || model.chars().any(char::is_control) {
        return Err("no model chosen".into());
    }
    if models.find(family, alias).is_none() {
        return Err("that brain isn't set up".into());
    }
    let copy = copy_alias(alias, agent);
    let fresh = models.find(family, &copy).is_none();
    let done = if fresh { clone_slot(models, family, alias, &copy) } else { refresh(models, family, alias, &copy) };
    if !done {
        return Err("that brain isn't set up".into());
    }
    let entry = models.ensure(family, &copy).ok_or_else(|| "that brain isn't set up".to_string())?;
    entry.model = Some(model.to_string());
    if fresh {
        // A new copy starts without a backup list naming the brain it came from.
        let me = format!("{family}.{copy}");
        entry.fallback.retain(|r| r.trim() != me);
    }
    Ok(format!("{family}.{copy}"))
}

/// Every copy of `<family>.<alias>` brought up to date with it (a new key, relay or header); their refs.
pub fn sync(models: &mut ModelProviders, family: &str, alias: &str) -> Vec<String> {
    if models.find(family, alias).is_none() || copy_of(alias).is_some() {
        return Vec::new();
    }
    let copies: Vec<String> = models
        .aliases_of(family)
        .filter(|a| copy_of(a).is_some_and(|(base, _)| base == alias))
        .map(str::to_string)
        .collect();
    let mut out = Vec::new();
    for copy in copies {
        if refresh(models, family, alias, &copy) {
            out.push(format!("{family}.{copy}"));
        }
    }
    out.sort();
    out
}

/// Copies whose agent isn't on them any more, taken away; their refs. `named`: every ref
/// something in the config still points at (agents' brains and classifiers, backup lists).
pub fn tidy(models: &mut ModelProviders, named: &HashSet<String>) -> Vec<String> {
    let mut gone: Vec<(String, String)> = Vec::new();
    for (family, alias, _) in models.iter_entries() {
        if copy_of(alias).is_some() && !named.contains(&format!("{family}.{alias}")) {
            gone.push((family.to_string(), alias.to_string()));
        }
    }
    let mut out = Vec::new();
    for (family, alias) in gone {
        if models.remove_alias(&family, &alias) {
            out.push(format!("{family}.{alias}"));
        }
    }
    out.sort();
    out
}

/// Every provider ref the config still names: agents' brains and classifiers, and every backup list.
fn named_refs(config: &caelza_config::schema::Config) -> HashSet<String> {
    let mut out = HashSet::new();
    for a in config.agents.values() {
        out.insert(a.model_provider.trim().to_string());
        out.insert(a.classifier_provider.trim().to_string());
    }
    for (_, _, entry) in config.providers.models.iter_entries() {
        for r in &entry.fallback {
            out.insert(r.trim().to_string());
        }
    }
    out.remove("");
    out
}

/// POST /api/caelza/brains: own / sync / tidy (see the top of this file).
pub async fn handle_brains_post(
    State(state): State<AppState>,
    principal: RequestPrincipal,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let op = body.get("op").and_then(Value::as_str).unwrap_or("").to_string();
    let base = body.get("base").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let agent = body.get("agent").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let model = body.get("model").and_then(Value::as_str).unwrap_or("").to_string();
    if !matches!(op.as_str(), "own" | "sync" | "tidy") {
        return error_response(StatusCode::BAD_REQUEST, "op must be own, sync or tidy");
    }
    let parts = split_ref(&base).map(|(f, a)| (f.to_string(), a.to_string()));
    if op != "tidy" && parts.is_none() {
        return error_response(StatusCode::BAD_REQUEST, "not a brain");
    }

    let guard = match state.begin_config_commit().await {
        Ok(commit) => commit,
        Err(_) => return error_response(StatusCode::SERVICE_UNAVAILABLE, "Caelza is restarting. Try again in a moment."),
    };
    let mut working = guard.current_config();
    let (changed, answer) = match op.as_str() {
        "own" => {
            let (family, alias) = parts.expect("checked above");
            let agents: HashSet<String> = working.agents.keys().cloned().collect();
            match own(&mut working.providers.models, &agents, &family, &alias, &agent, &model) {
                Ok(provider) => (vec![provider.clone()], json!({"provider": provider})),
                Err(e) => return error_response(StatusCode::BAD_REQUEST, e),
            }
        }
        "sync" => {
            let (family, alias) = parts.expect("checked above");
            let updated = sync(&mut working.providers.models, &family, &alias);
            (updated.clone(), json!({"updated": updated}))
        }
        _ => {
            let named = named_refs(&working);
            let removed = tidy(&mut working.providers.models, &named);
            (removed.clone(), json!({"removed": removed}))
        }
    };
    if changed.is_empty() {
        return Json(answer).into_response();
    }
    let paths: Vec<String> = changed.iter().map(|r| format!("providers.models.{r}")).collect();
    for p in &paths {
        working.mark_dirty(p);
    }
    let before = state.config.read().clone();
    let authorization = match authorize_config_write(
        &principal,
        ConfigWriteSet::by_effect(&before, &working, paths.iter().map(String::as_str)),
        &guard,
    ) {
        Ok(authorization) => authorization,
        Err(denied) => return denied.into_response(),
    };
    if let Err(e) = crate::api_config::persist_and_swap(&state, authorization, working, guard).await {
        return e;
    }
    Json(answer).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn brains() -> ModelProviders {
        let mut m = ModelProviders::default();
        let plus = m.ensure("custom", "caelza_plus").unwrap();
        plus.uri = Some("https://relay.example/v1".into());
        plus.api_key = Some("cz_test_not_a_real_key".into());
        plus.model = Some("auto".into());
        plus.extra_headers = HashMap::from([("X-Caelza-Device".to_string(), "cz-dev-1".to_string())]);
        let key = m.ensure("anthropic", "default").unwrap();
        key.api_key = Some("sk-test".into());
        key.model = Some("claude-sonnet".into());
        key.fallback = vec!["custom.caelza_free".into()];
        m
    }

    fn agents() -> HashSet<String> {
        HashSet::from(["main".to_string(), "cael".to_string()])
    }

    #[test]
    fn a_copy_is_named_after_the_brain_and_the_agent() {
        assert_eq!(copy_alias("caelza_plus", "cael"), "caelza_plus__cael");
        assert_eq!(copy_of("caelza_plus__cael"), Some(("caelza_plus", "cael")));
        assert_eq!(copy_of("caelza_plus"), None);
        assert_eq!(copy_of("__x"), None);
        assert_eq!(split_ref("custom.caelza_plus"), Some(("custom", "caelza_plus")));
        assert_eq!(split_ref("custom"), None);
        assert_eq!(split_ref("custom.a b"), None);
    }

    #[test]
    fn own_copies_the_whole_brain_with_its_own_model() {
        let mut m = brains();
        let r = own(&mut m, &agents(), "custom", "caelza_plus", "cael", "anthropic/claude-sonnet-5.5").unwrap();
        assert_eq!(r, "custom.caelza_plus__cael");
        let c = m.find("custom", "caelza_plus__cael").unwrap();
        assert_eq!(c.model.as_deref(), Some("anthropic/claude-sonnet-5.5"));
        assert_eq!(c.api_key.as_deref(), Some("cz_test_not_a_real_key"));
        assert_eq!(c.uri.as_deref(), Some("https://relay.example/v1"));
        assert_eq!(c.extra_headers.get("X-Caelza-Device").map(String::as_str), Some("cz-dev-1"));
        // The brain itself keeps its model.
        assert_eq!(m.find("custom", "caelza_plus").unwrap().model.as_deref(), Some("auto"));
        // A backup list comes along.
        own(&mut m, &agents(), "anthropic", "default", "cael", "claude-haiku").unwrap();
        let k = m.find("anthropic", "default__cael").unwrap();
        assert_eq!(k.fallback.iter().map(|r| r.to_string()).collect::<Vec<_>>(), vec!["custom.caelza_free".to_string()]);
    }

    #[test]
    fn own_refuses_what_it_cannot_copy() {
        let mut m = brains();
        assert!(own(&mut m, &agents(), "custom", "caelza_plus", "nobody", "auto").is_err());
        assert!(own(&mut m, &agents(), "custom", "missing", "main", "auto").is_err());
        assert!(own(&mut m, &agents(), "custom", "caelza_plus", "main", "  ").is_err());
        assert!(own(&mut m, &agents(), "custom", "caelza_plus__cael", "main", "auto").is_err());
        assert!(own(&mut m, &agents(), "nope", "caelza_plus", "main", "auto").is_err());
    }

    #[test]
    fn owning_again_keeps_the_copys_backup_list() {
        let mut m = brains();
        own(&mut m, &agents(), "anthropic", "default", "main", "claude-opus").unwrap();
        m.ensure("anthropic", "default__main").unwrap().fallback = vec!["llamacpp.local".into()];
        own(&mut m, &agents(), "anthropic", "default", "main", "claude-haiku").unwrap();
        let c = m.find("anthropic", "default__main").unwrap();
        assert_eq!(c.model.as_deref(), Some("claude-haiku"));
        assert_eq!(c.fallback.iter().map(|r| r.to_string()).collect::<Vec<_>>(), vec!["llamacpp.local".to_string()]);
    }

    #[test]
    fn sync_gives_every_copy_the_new_key_and_keeps_its_model() {
        let mut m = brains();
        own(&mut m, &agents(), "custom", "caelza_plus", "cael", "x/one").unwrap();
        own(&mut m, &agents(), "custom", "caelza_plus", "main", "x/two").unwrap();
        m.ensure("custom", "caelza_plus").unwrap().api_key = Some("cz_test_new_key".into());
        let updated = sync(&mut m, "custom", "caelza_plus");
        assert_eq!(updated, vec!["custom.caelza_plus__cael".to_string(), "custom.caelza_plus__main".to_string()]);
        for (copy, model) in [("caelza_plus__cael", "x/one"), ("caelza_plus__main", "x/two")] {
            let c = m.find("custom", copy).unwrap();
            assert_eq!(c.api_key.as_deref(), Some("cz_test_new_key"));
            assert_eq!(c.model.as_deref(), Some(model));
        }
        // Other brains' copies are left alone; a missing brain syncs nothing.
        assert!(sync(&mut m, "anthropic", "default").is_empty());
        assert!(sync(&mut m, "custom", "missing").is_empty());
    }

    #[test]
    fn tidy_takes_away_copies_nothing_names() {
        let mut m = brains();
        own(&mut m, &agents(), "custom", "caelza_plus", "cael", "x/one").unwrap();
        own(&mut m, &agents(), "custom", "caelza_plus", "main", "x/two").unwrap();
        let named = HashSet::from(["custom.caelza_plus__main".to_string(), "anthropic.default".to_string()]);
        assert_eq!(tidy(&mut m, &named), vec!["custom.caelza_plus__cael".to_string()]);
        assert!(m.find("custom", "caelza_plus__cael").is_none());
        assert!(m.find("custom", "caelza_plus__main").is_some());
        // A brain's own entry is never tidied, named or not.
        assert!(m.find("custom", "caelza_plus").is_some());
        assert!(m.find("anthropic", "default").is_some());
    }
}
