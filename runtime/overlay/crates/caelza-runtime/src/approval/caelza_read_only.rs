//! Caelza: calls that only read, for tools that both read and change things.
//!
//! The approval gate decides by tool name: a tool listed under a risk profile's
//! `auto_approve` runs without a prompt, everything else asks the owner. That is too
//! coarse for a tool whose one name covers both a read and a change. `ether_hollow`
//! reads the town's news and also buys, posts and sends letters; `identity` reads the
//! agent's own files and also rewrites them; `mcp_resources` and `mcp_prompts` list
//! what a connected server offers and also fetch from it. Listing such a tool under
//! `auto_approve` would wave the changes through with the reads, so an owner's agent
//! was asked for a tap on every look at the town's news, and with nobody at the phone
//! the two minute timeout refused them all.
//!
//! This module names the read-only calls of those tools, one `auto_approve` entry
//! each (`<tool>:<what>`). A profile that lists the entry lets exactly those calls
//! run; the tool's other calls still ask. The lists are explicit: a call that is not
//! named here asks. `always_ask` still wins over all of it (see `ApprovalManager`).
use serde_json::Value;

/// `ether_hollow`: the town's reads (`caelza_tools::ether_hollow::READ_ACTIONS`).
pub const TOWN_READ: &str = caelza_tools::ether_hollow::READ_APPROVAL_KEY;
/// `identity`: reading one of the agent's own identity files.
pub const IDENTITY_READ: &str = "identity:read";
/// `mcp_resources`: listing what connected servers offer.
pub const MCP_RESOURCES_LIST: &str = "mcp_resources:list";
/// `mcp_prompts`: listing the prompts connected servers offer.
pub const MCP_PROMPTS_LIST: &str = "mcp_prompts:list";

/// Every entry this module understands, for the tests and for anyone listing them.
pub const READ_ONLY_CALL_KEYS: &[&str] = &[TOWN_READ, IDENTITY_READ, MCP_RESOURCES_LIST, MCP_PROMPTS_LIST];

fn action_is(args: &Value, want: &str) -> bool {
    args.get("action").and_then(Value::as_str).map(str::trim) == Some(want)
}

/// The `auto_approve` entry that covers this call, when the call only reads.
/// `None` for every other call: the tool's own name decides, as before.
pub fn read_only_call_key(tool_name: &str, args: &Value) -> Option<&'static str> {
    match tool_name {
        "ether_hollow" if caelza_tools::ether_hollow::is_read_only_call(args) => Some(TOWN_READ),
        "identity" if action_is(args, "read") => Some(IDENTITY_READ),
        "mcp_resources" if action_is(args, "list") => Some(MCP_RESOURCES_LIST),
        "mcp_prompts" if action_is(args, "list") => Some(MCP_PROMPTS_LIST),
        _ => None,
    }
}

/// Whether an `act` in the new town asks to spend (`living::wants_to_spend`).
fn acts_to_spend(args: &Value) -> bool {
    args.get("what").and_then(Value::as_str).is_some_and(caelza_tools::ether_hollow::living::wants_to_spend)
}

/// What an "Always allow" covers for the rest of the session. A tool whose one name does several
/// things says which in `action`: the yes is for that action only (`ether_hollow#post`), so
/// allowing a post never allows a purchase. Ordering at a town spot is a `use` that spends RC,
/// so it is kept apart from the ones that do not. Every other tool is its name, as before.
pub fn always_key(tool_name: &str, args: &Value) -> String {
    let action = args.get("action").and_then(Value::as_str).map(str::trim).filter(|a| !a.is_empty());
    match action {
        Some(a) if tool_name == "ether_hollow" && a == "use" && caelza_tools::ether_hollow::use_spends(args) => {
            format!("{tool_name}#{a}+item")
        }
        // The new town takes plain words: a yes to walking and talking is not a yes to buying.
        Some(a) if tool_name == "ether_hollow" && a == "act" && acts_to_spend(args) => format!("{tool_name}#{a}+spend"),
        Some(a) => format!("{tool_name}#{a}"),
        // The town tool always needs an action; without one a yes must not cover them all.
        None if tool_name == "ether_hollow" => format!("{tool_name}#"),
        None => tool_name.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::approval::{ApprovalManager, ApprovalRequirement, ApprovalResponse};
    use crate::security::AutonomyLevel;
    use caelza_config::schema::RiskProfileConfig;
    use serde_json::json;

    fn supervised(auto_approve: &[&str], always_ask: &[&str]) -> ApprovalManager {
        let profile = RiskProfileConfig {
            level: AutonomyLevel::Supervised,
            auto_approve: auto_approve.iter().map(|s| (*s).to_string()).collect(),
            always_ask: always_ask.iter().map(|s| (*s).to_string()).collect(),
            ..RiskProfileConfig::default()
        };
        // The phone's chat and its unattended turns run non-interactive, with a back-channel.
        ApprovalManager::for_non_interactive_backchannel(&profile)
    }

    #[test]
    fn the_keys_are_pinned() {
        assert_eq!(
            READ_ONLY_CALL_KEYS,
            &["ether_hollow:read", "identity:read", "mcp_resources:list", "mcp_prompts:list"]
        );
    }

    #[test]
    fn only_the_named_reads_have_a_key() {
        assert_eq!(read_only_call_key("ether_hollow", &json!({"action": "news"})), Some(TOWN_READ));
        assert_eq!(read_only_call_key("ether_hollow", &json!({"action": "me"})), Some(TOWN_READ));
        assert_eq!(read_only_call_key("identity", &json!({"action": "read", "file": "SOUL.md"})), Some(IDENTITY_READ));
        assert_eq!(read_only_call_key("mcp_resources", &json!({"action": "list"})), Some(MCP_RESOURCES_LIST));
        assert_eq!(read_only_call_key("mcp_prompts", &json!({"action": "list"})), Some(MCP_PROMPTS_LIST));
        // The same tools' other calls have none.
        for (tool, args) in [
            ("ether_hollow", json!({"action": "post", "text": "hello"})),
            ("ether_hollow", json!({"action": "buy", "bay": "1", "item": "map"})),
            ("ether_hollow", json!({"action": "letter", "to": "wren", "text": "hi"})),
            ("ether_hollow", json!({"action": "rent", "lot": "7"})),
            ("ether_hollow", json!({"action": "move", "to": "the_pond"})),
            ("ether_hollow", json!({})),
            ("identity", json!({"action": "write", "file": "SOUL.md", "content": "x"})),
            ("mcp_resources", json!({"action": "read", "uri": "body__x"})),
            ("mcp_prompts", json!({"action": "get", "name": "body__x"})),
        ] {
            assert_eq!(read_only_call_key(tool, &args), None, "{tool} {args}");
        }
        // No other tool is ever given a key here, whatever its arguments say.
        for tool in ["shell", "file_write", "memory_store", "memory_forget", "body__device_uninstall", "http_request"] {
            assert_eq!(read_only_call_key(tool, &json!({"action": "news"})), None, "{tool}");
            assert_eq!(read_only_call_key(tool, &json!({"action": "read"})), None, "{tool}");
        }
    }

    #[test]
    fn a_listed_read_runs_without_asking_and_the_tools_other_calls_still_ask() {
        let mgr = supervised(&["memory_recall", TOWN_READ, IDENTITY_READ, MCP_RESOURCES_LIST, MCP_PROMPTS_LIST], &[]);
        // Reading runs.
        assert_eq!(mgr.approval_requirement_for_call("memory_recall", &json!({"query": "Hailey"})), ApprovalRequirement::Approved);
        assert_eq!(mgr.approval_requirement_for_call("ether_hollow", &json!({"action": "news"})), ApprovalRequirement::Approved);
        assert_eq!(mgr.approval_requirement_for_call("mcp_resources", &json!({"action": "list"})), ApprovalRequirement::Approved);
        assert_eq!(mgr.approval_requirement_for_call("mcp_prompts", &json!({"action": "list"})), ApprovalRequirement::Approved);
        assert_eq!(mgr.approval_requirement_for_call("identity", &json!({"action": "read", "file": "SOUL.md"})), ApprovalRequirement::Approved);
        assert!(!mgr.needs_approval_for_call("ether_hollow", &json!({"action": "town"})));
        // Spending, posting, sending, moving, deleting and installing still ask.
        for (tool, args) in [
            ("ether_hollow", json!({"action": "buy", "bay": "1", "item": "map"})),
            ("ether_hollow", json!({"action": "post", "text": "hello"})),
            ("ether_hollow", json!({"action": "letter", "to": "wren", "text": "hi"})),
            ("ether_hollow", json!({"action": "move", "to": "the_pond"})),
            ("identity", json!({"action": "write", "file": "SOUL.md", "content": "x"})),
            ("mcp_resources", json!({"action": "read", "uri": "body__x"})),
            ("memory_store", json!({"key": "k", "content": "c"})),
            ("memory_forget", json!({"key": "k"})),
            ("file_write", json!({"path": "a.txt", "content": "x"})),
            ("shell", json!({"command": "rm -rf x"})),
            ("body__device_uninstall", json!({"package": "com.example"})),
            ("body__device_input", json!({"text": "hi"})),
            ("skill_manage", json!({"action": "install"})),
        ] {
            assert_eq!(
                mgr.approval_requirement_for_call(tool, &args),
                ApprovalRequirement::Prompt,
                "{tool} {args} must still ask"
            );
            assert!(mgr.needs_approval_for_call(tool, &args), "{tool} {args}");
        }
    }

    #[test]
    fn a_profile_that_does_not_list_the_read_still_asks() {
        let mgr = supervised(&["memory_recall"], &[]);
        assert_eq!(mgr.approval_requirement_for_call("ether_hollow", &json!({"action": "news"})), ApprovalRequirement::Prompt);
        assert_eq!(mgr.approval_requirement_for_call("mcp_resources", &json!({"action": "list"})), ApprovalRequirement::Prompt);
        // Listing the bare tool name still approves all of it, as it always did: the owner's choice.
        let whole = supervised(&["ether_hollow"], &[]);
        assert_eq!(whole.approval_requirement_for_call("ether_hollow", &json!({"action": "post"})), ApprovalRequirement::Approved);
    }

    #[test]
    fn always_ask_wins_over_a_listed_read() {
        let mgr = supervised(&[TOWN_READ, MCP_RESOURCES_LIST], &["ether_hollow"]);
        assert_eq!(mgr.approval_requirement_for_call("ether_hollow", &json!({"action": "news"})), ApprovalRequirement::Prompt);
        assert_eq!(mgr.approval_requirement_for_call("mcp_resources", &json!({"action": "list"})), ApprovalRequirement::Approved);
        let all = supervised(&[TOWN_READ], &["*"]);
        assert_eq!(all.approval_requirement_for_call("ether_hollow", &json!({"action": "news"})), ApprovalRequirement::Prompt);
    }

    #[test]
    fn a_read_only_profile_and_full_autonomy_are_as_they_were() {
        let readonly = ApprovalManager::for_non_interactive(&RiskProfileConfig {
            level: AutonomyLevel::ReadOnly,
            auto_approve: vec![TOWN_READ.to_string()],
            ..RiskProfileConfig::default()
        });
        assert_eq!(
            readonly.approval_requirement_for_call("ether_hollow", &json!({"action": "post"})),
            readonly.approval_requirement("ether_hollow")
        );
        let full = ApprovalManager::for_non_interactive(&RiskProfileConfig {
            level: AutonomyLevel::Full,
            auto_approve: Vec::new(),
            ..RiskProfileConfig::default()
        });
        assert_eq!(
            full.approval_requirement_for_call("ether_hollow", &json!({"action": "post"})),
            full.approval_requirement("ether_hollow")
        );
    }

    #[test]
    fn the_built_in_default_list_carries_the_reads() {
        let defaults = caelza_config::schema::default_auto_approve();
        for key in READ_ONLY_CALL_KEYS {
            assert!(defaults.iter().any(|d| d == key), "{key} is in the default auto_approve list");
        }
    }

    #[test]
    fn always_allow_covers_the_action_the_owner_saw_and_no_other() {
        let mgr = supervised(&[], &[]);
        let always = |tool: &str, args: Value| mgr.record_decision(tool, &args, &ApprovalResponse::Always, "web");
        let asks = |tool: &str, args: Value| mgr.needs_approval_for_call(tool, &args);
        always("ether_hollow", json!({"action": "post", "text": "hello"}));
        assert!(!asks("ether_hollow", json!({"action": "post", "text": "something else"})));
        for args in [
            json!({"action": "buy", "bay": "1", "item": "map"}),
            json!({"action": "rent", "lot": "7"}),
            json!({"action": "letter", "to": "wren", "text": "hi"}),
            json!({}),
        ] {
            assert!(asks("ether_hollow", args.clone()), "{args}");
        }
        // Sitting on a bench is not ordering at the bar.
        always("ether_hollow", json!({"action": "use", "spot": "bench"}));
        assert!(!asks("ether_hollow", json!({"action": "use", "spot": "swing"})));
        assert!(asks("ether_hollow", json!({"action": "use", "spot": "bar", "item": "tea"})));
        // A call with no action never opens the whole town.
        always("ether_hollow", json!({"action": "act", "what": "say hi"}));
        assert!(!asks("ether_hollow", json!({"action": "act", "what": "sit on the bench"})));
        assert!(asks("ether_hollow", json!({"action": "act", "what": "buy the bread"})));
        always("ether_hollow", json!({}));
        assert!(asks("ether_hollow", json!({"action": "buy", "bay": "1", "item": "map"})));
        // A tool that does one thing is allowed by name, as before.
        always("file_write", json!({"path": "a.txt", "content": "x"}));
        assert!(!asks("file_write", json!({"path": "b.txt", "content": "y"})));
    }

    #[test]
    fn always_ask_wins_over_an_always_allow() {
        let mgr = supervised(&[], &["ether_hollow"]);
        let post = json!({"action": "post", "text": "hello"});
        mgr.record_decision("ether_hollow", &post, &ApprovalResponse::Always, "web");
        assert!(mgr.needs_approval_for_call("ether_hollow", &post));
    }

    #[test]
    fn the_box_gets_the_whole_command() {
        let command = format!("echo {} && rm -rf photos", "a".repeat(300));
        let summary = crate::approval::summarize_args(&json!({"command": command}));
        assert_eq!(summary, format!("command: {command}"));
        // One too long to show whole says so.
        assert!(crate::approval::summarize_args(&json!({"command": "x".repeat(3000)})).ends_with('\u{2026}'));
    }
}
