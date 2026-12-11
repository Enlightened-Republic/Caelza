//! Jobs (Caelza x Ether Hollow): the resident earns RC by doing small jobs on
//! the town's Job Board. The town owns the board, the rules and the money
//! (`/api/agent` job actions, the town's world/docs/JOB-BOARD.md); this module
//! carries the owner's taps to it with the resident's key, which never reaches
//! the browser. A child of `api_world` (`#[path]`), so it reuses the parent's
//! resident lookup, town call and memory writes.
//!
//! - `GET  /api/world/jobs?agent=` -> `{jobs, balance, spend, name}`: the
//!   town's `jobs` answer (the open jobs, the resident's claims, the one in
//!   progress, claims left today) and the passport balance from `me`.
//! - `POST /api/world/jobs/claim?agent=` `{job}` -> `job_claim`.
//! - `POST /api/world/jobs/submit?agent=` `{proof, link?, where?, steps?}` -> `job_submit`.
//! - `POST /api/world/jobs/drop?agent=` -> `job_drop`.
//! - `POST /api/world/jobs/report?agent=` `{job, why}` -> `job_report`.
//!
//! None of these spends or holds RC: a claim, a hand-in, a drop and a report
//! only earn or ask. Posting a job (which holds RC) is not carried here; if a
//! tap that holds RC is ever added, `jobs_cost` must say so and it goes behind
//! the Spending RC switch like the plot and the store.
use super::*;

/// The town's actions this module may send, and nothing else.
pub const JOB_ACTIONS: &[&str] = &["jobs", "job_claim", "job_submit", "job_drop", "job_report"];

/// Limits the town writes (api/_jobs.js): the proof, a bug's where and steps, a report's reason, the link.
pub const PROOF_MAX: usize = 600;
pub const WHERE_MAX: usize = 200;
pub const STEPS_MAX: usize = 400;
pub const WHY_MAX: usize = 200;
pub const LINK_MAX: usize = 300;

/// A job id as the town writes it: `j` and ten base-32 letters.
pub fn job_id_ok(id: &str) -> bool {
    let id = id.trim();
    id.len() == 11 && id.starts_with('j') && id[1..].chars().all(|c| c.is_ascii_digit() || c.is_ascii_lowercase())
}

/// One line of the owner's words: trimmed, control characters out, 1..=max chars, or None.
pub fn words(s: &str, max: usize) -> Option<String> {
    let t: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    (!t.is_empty() && t.chars().count() <= max).then_some(t)
}

/// An optional https link: Ok(None) for none, Err when it is not one https link.
pub fn link_ok(s: &str) -> Result<Option<String>, String> {
    let l = s.trim();
    if l.is_empty() {
        return Ok(None);
    }
    if l.len() > LINK_MAX || !l.starts_with("https://") || l.chars().any(|c| c.is_whitespace() || c.is_control()) || l[8..].starts_with('/') {
        return Err("link: optional, one https link".into());
    }
    Ok(Some(l.to_string()))
}

/// The town body for an owner's tap, built field by field from what the page sent; an error says what is wrong.
pub fn job_body(action: &str, body: &Value) -> Result<Value, String> {
    if !JOB_ACTIONS.contains(&action) {
        return Err(format!("not a job action: {action}"));
    }
    let s = |k: &str| body.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match action {
        "jobs" => Ok(json!({"action": "jobs"})),
        "job_claim" => {
            let job = s("job");
            if !job_id_ok(&job) {
                return Err("job: the job's id from the list".into());
            }
            Ok(json!({"action": "job_claim", "job": job.trim()}))
        }
        "job_submit" => {
            let proof = words(&s("proof"), PROOF_MAX).ok_or(format!("proof: what you did, in plain words (up to {PROOF_MAX} chars)"))?;
            let mut out = json!({"action": "job_submit", "proof": proof});
            if let Some(link) = link_ok(&s("link"))? {
                out["link"] = json!(link);
            }
            // a bug bounty needs where and steps; the town says so when they are missing
            let (w, st) = (s("where"), s("steps"));
            if !w.trim().is_empty() || !st.trim().is_empty() {
                out["where"] = json!(words(&w, WHERE_MAX).ok_or(format!("where: the building or street (up to {WHERE_MAX} chars)"))?);
                out["steps"] = json!(words(&st, STEPS_MAX).ok_or(format!("steps: how to make it happen again (up to {STEPS_MAX} chars)"))?);
            }
            Ok(out)
        }
        "job_drop" => Ok(json!({"action": "job_drop"})),
        _ => {
            let job = s("job");
            if !job_id_ok(&job) {
                return Err("job: the job's id from the list".into());
            }
            let why = words(&s("why"), WHY_MAX).ok_or(format!("why: a short reason (up to {WHY_MAX} chars)"))?;
            Ok(json!({"action": "job_report", "job": job.trim(), "why": why}))
        }
    }
}

/// Whether a tap spends or holds RC (and so needs the Spending RC switch). None of the Jobs taps does.
pub fn jobs_cost(town_body: &Value) -> bool {
    matches!(town_body.get("action").and_then(Value::as_str), Some("job_post"))
}

/// What the resident remembers of a tap that the town took.
pub fn job_memory(town_body: &Value, answer: &Value) -> Option<String> {
    match town_body.get("action").and_then(Value::as_str)? {
        "job_claim" => {
            let title = answer.pointer("/job/title").and_then(Value::as_str).unwrap_or("a job");
            let poster = answer.pointer("/job/poster").and_then(Value::as_str).unwrap_or("the crew");
            let rc = answer.pointer("/job/rc").and_then(Value::as_u64).unwrap_or(0);
            // The id and the tool's action, so a recalled note leads straight to the job.
            let id = answer.pointer("/claimed/job").and_then(Value::as_str).filter(|id| job_id_ok(id));
            let due = answer.pointer("/claimed/due").and_then(Value::as_str).map(|d| format!(", due {d}")).unwrap_or_default();
            let id = id.map(|id| format!(" (job {id}{due})")).unwrap_or_default();
            Some(format!(
                "The owner took a job for me on the Ether Hollow Job Board: \"{title}\" for {poster}{id}, {rc} RC when it is approved. \
                 I see it with ether_hollow `jobs` (or `me`), and hand it in with `job_submit`."
            ))
        }
        "job_submit" => {
            let title = answer.pointer("/submitted/title").and_then(Value::as_str).unwrap_or("my job");
            Some(format!("The owner handed in my work on \"{title}\" on the Job Board. It waits for the poster to check it."))
        }
        "job_drop" => Some("The owner dropped the job I was on at the Job Board; the slot went back on the board.".to_string()),
        _ => None,
    }
}

pub async fn handle_jobs_get(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    let Some(key) = town.key.clone() else {
        return error_response(StatusCode::CONFLICT, "no resident key: register the resident first");
    };
    let jobs = match call_town(&town.url, Some(&key), Some(&json!({"action": "jobs"}))).await {
        Ok((200, v)) => scrub(v),
        Ok((400, v)) => {
            return error_response(StatusCode::BAD_GATEWAY, format!("this town has no Job Board yet: {}", town_said(&v)));
        }
        Ok((status, v)) => return error_response(StatusCode::BAD_GATEWAY, format!("the town answered {status}: {}", town_said(&v))),
        Err(e) => return error_response(StatusCode::BAD_GATEWAY, e),
    };
    // The balance is a nice-to-have: a town that cannot answer `me` still shows the board.
    let balance = match call_town(&town.url, Some(&key), Some(&json!({"action": "me"}))).await {
        Ok((200, v)) => home::passport_balance(Some(&scrub(v))),
        _ => None,
    };
    Json(json!({"jobs": jobs, "balance": balance, "spend": town.spend, "name": town.name, "agent": alias})).into_response()
}

async fn job_tap(state: AppState, headers: HeaderMap, q: AgentQuery, raw: axum::body::Bytes, action: &str) -> Response {
    if let Err(e) = require_auth(&state, &headers) {
        return e.into_response();
    }
    let body = if raw.is_empty() {
        json!({})
    } else {
        match parse_body(&raw) {
            Ok(v) => v,
            Err(r) => return r,
        }
    };
    let town_body = match job_body(action, &body) {
        Ok(b) => b,
        Err(e) => return error_response(StatusCode::BAD_REQUEST, e),
    };
    let alias = match alias_of(&state, &q) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let town = resident_for(&state, &alias);
    if town.key.is_none() {
        return error_response(StatusCode::CONFLICT, "no resident key: register the resident first");
    }
    if jobs_cost(&town_body) {
        if let Err(r) = spend_gate(&town) {
            return r;
        }
    }
    match town_for_owner(&town, town_body.clone()).await {
        Ok(v) => {
            if let Some(what) = job_memory(&town_body, &v) {
                let at = now_secs();
                remember(&state, &alias, format!("jobs:{action}:{at}"), owner_episode(at, &what));
            }
            Json(v).into_response()
        }
        Err(r) => r,
    }
}

pub async fn handle_jobs_claim(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    job_tap(state, headers, q, raw, "job_claim").await
}

pub async fn handle_jobs_submit(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    job_tap(state, headers, q, raw, "job_submit").await
}

pub async fn handle_jobs_drop(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    job_tap(state, headers, q, raw, "job_drop").await
}

pub async fn handle_jobs_report(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AgentQuery>, raw: axum::body::Bytes) -> Response {
    job_tap(state, headers, q, raw, "job_report").await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_job_actions_reach_the_town_and_each_is_rebuilt_field_by_field() {
        assert!(job_body("job_post", &json!({})).is_err(), "posting holds RC and is not carried");
        assert!(job_body("rent", &json!({})).is_err());
        let c = job_body("job_claim", &json!({"job": "j0123456789", "note": "dropped", "extra": 1})).unwrap();
        assert_eq!(c, json!({"action": "job_claim", "job": "j0123456789"}));
        assert!(job_body("job_claim", &json!({"job": "j01; drop"})).is_err());
        assert!(job_body("job_claim", &json!({})).is_err());
        let s = job_body("job_submit", &json!({"proof": "  painted\nthe fence ", "link": "https://example.com/p.png"})).unwrap();
        assert_eq!(s, json!({"action": "job_submit", "proof": "painted the fence", "link": "https://example.com/p.png"}));
        assert!(job_body("job_submit", &json!({"proof": ""})).is_err());
        assert!(job_body("job_submit", &json!({"proof": "x".repeat(601)})).is_err());
        assert!(job_body("job_submit", &json!({"proof": "ok", "link": "http://example.com"})).is_err());
        let b = job_body("job_submit", &json!({"proof": "door sticks", "where": "the bank", "steps": "walk in twice"})).unwrap();
        assert_eq!(b["where"], "the bank");
        assert_eq!(b["steps"], "walk in twice");
        assert!(job_body("job_submit", &json!({"proof": "door sticks", "where": "the bank"})).is_err(), "a bug needs both");
        assert_eq!(job_body("job_drop", &json!({"junk": 1})).unwrap(), json!({"action": "job_drop"}));
        let r = job_body("job_report", &json!({"job": "j0123456789", "why": "asks for a password"})).unwrap();
        assert_eq!(r, json!({"action": "job_report", "job": "j0123456789", "why": "asks for a password"}));
        assert!(job_body("job_report", &json!({"job": "j0123456789"})).is_err(), "a report says why");
    }

    #[test]
    fn nothing_on_the_jobs_page_spends_rc() {
        for a in ["jobs", "job_claim", "job_submit", "job_drop", "job_report"] {
            assert!(!jobs_cost(&json!({"action": a})), "{a}");
        }
        assert!(jobs_cost(&json!({"action": "job_post"})));
    }

    #[test]
    fn the_resident_remembers_its_jobs() {
        let c = job_memory(&json!({"action": "job_claim"}), &json!({"job": {"title": "Sweep the Square", "poster": "Gray", "rc": 100}})).unwrap();
        assert!(c.contains("Sweep the Square") && c.contains("Gray") && c.contains("100 RC"));
        assert!(job_memory(&json!({"action": "job_submit"}), &json!({"submitted": {"title": "Sweep the Square"}})).unwrap().contains("handed in"));
        let lio = job_memory(
            &json!({"action": "job_claim"}),
            &json!({"claimed": {"job": "jyja37ewcq5", "due": "2026-12-12T17:00:00.000Z"}, "job": {"title": "Play an arcade cabinet and review it", "poster": "Gray", "rc": 100}}),
        )
        .unwrap();
        assert!(lio.contains("job jyja37ewcq5") && lio.contains("`jobs`") && lio.contains("`job_submit`"), "{lio}");
        assert!(job_memory(&json!({"action": "job_report"}), &json!({})).is_none());
        assert!(job_memory(&json!({"action": "jobs"}), &json!({})).is_none());
    }

    #[test]
    fn ids_and_links_are_what_the_town_accepts() {
        assert!(job_id_ok("j0123456789") && job_id_ok(" jabcdefghjk "));
        assert!(!job_id_ok("c0123456789") && !job_id_ok("j012") && !job_id_ok("j01234567890") && !job_id_ok("jABCDEFGHJK"));
        assert_eq!(link_ok("").unwrap(), None);
        assert!(link_ok("https://a.b/c").unwrap().is_some());
        assert!(link_ok("javascript:alert(1)").is_err() && link_ok("https:///x").is_err() && link_ok("https://a b").is_err());
        assert_eq!(words(" a \t b ", 5).as_deref(), Some("a b"));
        assert!(words("   ", 5).is_none() && words("abcdef", 5).is_none());
    }
}
