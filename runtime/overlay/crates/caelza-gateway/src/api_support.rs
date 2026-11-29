//! Caelza: "Report a problem". The dashboard's form posts a ticket here and the
//! Runtime forwards it to the support endpoint, server to server, so the
//! dashboard's CSP (`connect-src 'self'`) stays as it is and the endpoint can be
//! moved without a rebuild.
//!
//! - `GET  /api/support` → `{endpoint, email, contact_page, version, os, arch}`: where a ticket
//!   goes, the address (or page) the form offers when sending fails, and the facts the
//!   diagnostics start from
//! - `POST /api/support` ← `{app: "caelza", version, platform, category, summary, details,
//!   contact_email?, diagnostics?}` → `{ticket: "CZ-XXXXXX"}` from the endpoint, or
//!   `{error}` with the endpoint's own refusal (it is written for people) or a plain
//!   "could not reach" line
//!
//! The endpoint is `CAELZA_SUPPORT_URL` when set, else `endpoint` in
//! `<install root>/support.json`, else [`DEFAULT_ENDPOINT`]; the fallback's
//! address is `CAELZA_SUPPORT_EMAIL`, else `email` in the same file, else none
//! (the form then copies the report and links [`CONTACT_PAGE`]). Only `https://`
//! (or `http://` to this machine, for testing) is accepted. The ticket is
//! checked here with the endpoint's own limits so a bad form fails fast; the
//! endpoint checks everything again. Nothing is sent unless the owner presses
//! Send, and diagnostics only when they ticked the box (the dashboard builds
//! them, redacted, in lib/support.logic.ts).
use super::AppState;
use super::api::require_auth;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json, Response},
};
use serde_json::{Value, json};
use std::path::Path;

pub const DEFAULT_ENDPOINT: &str = "https://www.enlightenedrepublic.tech/api/support/";
/// The page the form links when sending fails and no support email is set.
pub const CONTACT_PAGE: &str = "https://www.enlightenedrepublic.tech/#start";
/// The address the form offers as a mailto when sending fails (unset: none, the page instead).
pub const EMAIL_ENV: &str = "CAELZA_SUPPORT_EMAIL";
pub const ENDPOINT_ENV: &str = "CAELZA_SUPPORT_URL";
pub const CATEGORIES: [&str; 4] = ["bug", "crash", "idea", "other"];
pub const MAX_SUMMARY: usize = 140;
pub const MAX_DETAILS: usize = 5000;
pub const MAX_DIAGNOSTICS: usize = 20 * 1024;
/// The whole ticket as JSON; the endpoint refuses more than 32 KB.
pub const MAX_TICKET: usize = 30 * 1024;
const SERVICE_KEY: &str = "caelza.support";
const CALL_TIMEOUT_SECS: u64 = 20;
const CONNECT_TIMEOUT_SECS: u64 = 10;

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({"error": message.into()}))).into_response()
}

/// `https://…`, or `http://` to localhost / 127.0.0.1 (a local test server).
pub fn endpoint_ok(url: &str) -> bool {
    let url = url.trim();
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) || url.len() > 300 {
        return false;
    }
    if let Some(rest) = url.strip_prefix("https://") {
        return !rest.is_empty() && !rest.starts_with('/') && !rest.contains('@');
    }
    if let Some(rest) = url.strip_prefix("http://") {
        let host = rest.split(['/', '?']).next().unwrap_or("");
        let name = host.rsplit_once(':').map_or(host, |(h, _)| h);
        return name == "127.0.0.1" || name == "localhost";
    }
    false
}

/// Where tickets go: the env var, else support.json, else the default.
pub fn resolve_endpoint(env: Option<String>, root: &Path) -> String {
    if let Some(url) = env.map(|s| s.trim().to_string()).filter(|s| endpoint_ok(s)) {
        return url;
    }
    let from_file = std::fs::read_to_string(root.join("support.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|v| v.get("endpoint").and_then(Value::as_str).map(|s| s.trim().to_string()))
        .filter(|s| endpoint_ok(s));
    from_file.unwrap_or_else(|| DEFAULT_ENDPOINT.to_string())
}

/// A plain address for the mailto fallback (no spaces, one @, a dot after it).
pub fn email_ok(email: &str) -> bool {
    let e = email.trim();
    let Some((user, domain)) = e.split_once('@') else { return false };
    !user.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && e.len() <= 200
        && !e.chars().any(|c| c.is_whitespace() || c.is_control() || "<>\",;:()[]\\?&#/".contains(c))
        && e.matches('@').count() == 1
}

/// The mailto fallback's address: the env var, else `email` in support.json, else none.
pub fn resolve_email(env: Option<String>, root: &Path) -> Option<String> {
    if let Some(e) = env.map(|s| s.trim().to_string()).filter(|s| email_ok(s)) {
        return Some(e);
    }
    std::fs::read_to_string(root.join("support.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|v| v.get("email").and_then(Value::as_str).map(|s| s.trim().to_string()))
        .filter(|s| email_ok(s))
}

/// The same first checks the endpoint makes, so a bad form fails here.
pub fn check_ticket(body: &Value) -> Result<(), String> {
    if !body.is_object() {
        return Err("expected a JSON object".into());
    }
    if body.get("app").and_then(Value::as_str) != Some("caelza") {
        return Err("app must be \"caelza\"".into());
    }
    let category = body.get("category").and_then(Value::as_str).unwrap_or("");
    if !CATEGORIES.contains(&category) {
        return Err(format!("category must be one of {}", CATEGORIES.join(", ")));
    }
    let summary = body.get("summary").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if summary.is_empty() {
        return Err("summary is required".into());
    }
    if summary.chars().count() > MAX_SUMMARY {
        return Err(format!("summary is longer than {MAX_SUMMARY} characters"));
    }
    let details = body.get("details").and_then(Value::as_str).unwrap_or("");
    if details.chars().count() > MAX_DETAILS {
        return Err(format!("details are longer than {MAX_DETAILS} characters"));
    }
    match body.get("diagnostics") {
        None | Some(Value::Null) => {}
        Some(d @ Value::Object(_)) => {
            if serde_json::to_string_pretty(d).map_or(usize::MAX, |s| s.len()) > MAX_DIAGNOSTICS {
                return Err("diagnostics are larger than 20 KB".into());
            }
        }
        Some(_) => return Err("diagnostics must be an object".into()),
    }
    if serde_json::to_string(body).map_or(usize::MAX, |s| s.len()) > MAX_TICKET {
        return Err("the report is too large".into());
    }
    Ok(())
}

/// A ticket id the endpoint answered with, `CZ-` and six letters or digits.
pub fn ticket_ok(id: &str) -> bool {
    id.len() == 9 && id.starts_with("CZ-") && id[3..].chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}

/// GET /api/support: where a ticket goes and what the diagnostics start from.
pub async fn handle_support_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let root = state.config.read().install_root_dir();
    let endpoint = resolve_endpoint(std::env::var(ENDPOINT_ENV).ok(), &root);
    let build = option_env!("CAELZA_BUILD_ID").unwrap_or("");
    let version = if build.is_empty() {
        env!("CARGO_PKG_VERSION").to_string()
    } else {
        format!("{} ({build})", env!("CARGO_PKG_VERSION"))
    };
    Json(json!({
        "endpoint": endpoint,
        "email": resolve_email(std::env::var(EMAIL_ENV).ok(), &root),
        "contact_page": CONTACT_PAGE,
        "version": version,
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    }))
    .into_response()
}

/// POST /api/support: forward the owner's ticket and hand back its id.
pub async fn handle_support_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    if let Err(e) = check_ticket(&body) {
        return error_response(StatusCode::BAD_REQUEST, e);
    }
    let root = state.config.read().install_root_dir();
    let endpoint = resolve_endpoint(std::env::var(ENDPOINT_ENV).ok(), &root);
    let client = caelza_config::schema::build_runtime_proxy_client_with_timeouts(
        SERVICE_KEY,
        CALL_TIMEOUT_SECS,
        CONNECT_TIMEOUT_SECS,
    );
    let response = client
        .post(&endpoint)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .body(body.to_string())
        .send()
        .await;
    let response = match response {
        Ok(r) => r,
        Err(_) => return error_response(StatusCode::BAD_GATEWAY, "could not reach the support desk"),
    };
    let status = response.status().as_u16();
    let answer: Value = serde_json::from_str(&response.text().await.unwrap_or_default()).unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        if let Some(id) = answer.get("ticket").and_then(Value::as_str).filter(|id| ticket_ok(id)) {
            return Json(json!({"ticket": id})).into_response();
        }
        return error_response(StatusCode::BAD_GATEWAY, "the support desk sent an answer without a ticket");
    }
    // The endpoint's errors are short sentences for people ("Too many reports…").
    let said = answer
        .get("error")
        .and_then(Value::as_str)
        .filter(|s| s.chars().count() <= 200 && !s.chars().any(char::is_control))
        .map(str::to_string)
        .unwrap_or_else(|| format!("the support desk answered {status}"));
    let code = if status == 429 { StatusCode::TOO_MANY_REQUESTS } else { StatusCode::BAD_GATEWAY };
    error_response(code, said)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticket() -> Value {
        json!({"app": "caelza", "version": "0.8.6", "platform": "linux", "category": "bug",
               "summary": "The chat froze", "details": "after a photo"})
    }

    #[test]
    fn endpoints_are_https_or_this_machine() {
        assert!(endpoint_ok(DEFAULT_ENDPOINT));
        assert!(endpoint_ok("https://example.com/api/support"));
        assert!(endpoint_ok("http://127.0.0.1:8787/api/support"));
        assert!(endpoint_ok("http://localhost:3000"));
        assert!(!endpoint_ok("http://example.com/api/support"));
        assert!(!endpoint_ok("http://127.0.0.1.evil.example/"));
        assert!(!endpoint_ok("https://user:pw@example.com/"));
        assert!(!endpoint_ok("file:///etc/passwd"));
        assert!(!endpoint_ok("https://exa mple.com"));
        assert!(!endpoint_ok(""));
    }

    #[test]
    fn the_endpoint_is_the_env_then_the_file_then_the_default() {
        let dir = std::env::temp_dir().join(format!("caelza-support-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(resolve_endpoint(None, &dir), DEFAULT_ENDPOINT);
        std::fs::write(dir.join("support.json"), r#"{"endpoint": "https://desk.example/t"}"#).unwrap();
        assert_eq!(resolve_endpoint(None, &dir), "https://desk.example/t");
        assert_eq!(resolve_endpoint(Some("https://env.example/".into()), &dir), "https://env.example/");
        assert_eq!(resolve_endpoint(Some("http://not-local.example/".into()), &dir), "https://desk.example/t");
        std::fs::write(dir.join("support.json"), r#"{"endpoint": "ftp://x"}"#).unwrap();
        assert_eq!(resolve_endpoint(None, &dir), DEFAULT_ENDPOINT);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tickets_are_checked_with_the_endpoints_limits() {
        assert!(check_ticket(&ticket()).is_ok());
        let with = |k: &str, v: Value| {
            let mut t = ticket();
            t[k] = v;
            check_ticket(&t)
        };
        assert!(with("app", json!("other")).is_err());
        assert!(with("category", json!("rant")).is_err());
        assert!(with("summary", json!("  ")).is_err());
        assert!(with("summary", json!("x".repeat(141))).is_err());
        assert!(with("summary", json!("x".repeat(140))).is_ok());
        assert!(with("details", json!("x".repeat(5001))).is_err());
        assert!(with("diagnostics", json!([1])).is_err());
        assert!(with("diagnostics", json!({"log": "x".repeat(MAX_DIAGNOSTICS)})).is_err());
        assert!(with("diagnostics", json!({"os": "linux"})).is_ok());
        assert!(check_ticket(&json!("nope")).is_err());
    }

    #[test]
    fn the_fallback_address_is_configured_or_none() {
        let dir = std::env::temp_dir().join(format!("caelza-support-mail-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(resolve_email(None, &dir), None);
        std::fs::write(dir.join("support.json"), r#"{"email": "help@desk.example"}"#).unwrap();
        assert_eq!(resolve_email(None, &dir).as_deref(), Some("help@desk.example"));
        assert_eq!(resolve_email(Some("env@desk.example".into()), &dir).as_deref(), Some("env@desk.example"));
        assert_eq!(resolve_email(Some("not an address".into()), &dir).as_deref(), Some("help@desk.example"));
        assert!(!email_ok("a@b") && !email_ok("a b@c.de") && !email_ok("a@b.c?x=1") && !email_ok("a@@b.cd"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_a_real_ticket_id_is_passed_on() {
        assert!(ticket_ok("CZ-AB23CD"));
        assert!(!ticket_ok("CZ-ab23cd") && !ticket_ok("CZ-AB23C") && !ticket_ok("XX-AB23CD") && !ticket_ok("CZ-AB23CD<"));
    }
}
