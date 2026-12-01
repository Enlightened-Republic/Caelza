//! Caelza: `sell_made`, the `ether_hollow` tool's "list my item in my shop".
//!
//! A made item (er-wearable/1, `look::made`) becomes a listing in Ether Hollow
//! through the town's own `list` action: kind `digital`, the agent's own
//! checkout (RC only), the item's name as the title, its blurb and who made it
//! as the description, and under `wear` what the item is (id, slot, colours,
//! maker, which drawing) but not its pixels: the town takes at most 4 KB a
//! body, and the drawing stays on the maker's Runtime. A crew member's purchase pays
//! the maker through the town's one ledger, like every other listing.
//!
//! The gate is the owner's, like spending: the tool lists an item only when
//! the owner approved it and its price on the Make page (`sale.approved_rc`
//! on the item, written by the dashboard, never by a tool; a new drawing drops
//! it). Only the item's maker sells it, and at most at the approved price.
use serde_json::{Value, json};

use crate::look::made;

pub const ACTION: &str = "sell_made";

/// What the slot is called in a listing (looks/made.py `listing`).
pub fn slot_words(slot: &str) -> &'static str {
    match slot {
        "head_top" => "hat",
        "face" => "face piece",
        "neck" => "neck piece",
        "torso_over" => "top",
        "back" => "back piece",
        "hand_l" | "hand_r" => "held item",
        "feet" => "pair of shoes",
        "legs" => "pair of trousers",
        _ => "wearable",
    }
}

fn clip(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// The town's Agent API takes at most this many bytes in a body (agent.js `MAX_BODY`), so a
/// listing carries what the item is, never its pixels; the drawing stays on this Runtime.
pub const TOWN_MAX_BODY: usize = 4096;

fn rows(v: &Value) -> String {
    v.as_array().map(|r| r.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("/")).unwrap_or_default()
}

/// Which drawing this is (looks/made.py `digest`): FNV-1a over the name, slot, palette,
/// rows and anchors, one per line, as 8 hex digits.
pub fn digest(item: &Value) -> String {
    let palette: Vec<&str> = item["palette"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let mut lines = vec![
        item["name"].as_str().unwrap_or("").to_string(),
        item["slot"].as_str().unwrap_or("").to_string(),
        palette.join(","),
        if item["bust"].is_array() { rows(&item["bust"]) } else { "-".to_string() },
    ];
    for view in made::VIEWS {
        let town = &item["town"];
        if town.is_object() {
            let a = &town["anchor"][view];
            lines.push(format!("{},{}:{}", a[0].as_i64().unwrap_or(0), a[1].as_i64().unwrap_or(0), rows(&town[view])));
        } else {
            lines.push("-".to_string());
        }
    }
    // Only when there is one, so the digest of every item from before stays the same.
    if let Some(stand) = item["stand"].as_array().filter(|_| !item["stand"].is_null()) {
        let joined: Vec<&str> = stand.iter().filter_map(Value::as_str).collect();
        lines.push(format!("stand:{}", joined.join("/")));
    }
    format!("{:08x}", crate::look::fnv1a(&lines.join("\n")))
}

/// What a listing carries of the item (looks/made.py `wear`): what it is, whose, which drawing.
pub fn wear(item: &Value) -> Value {
    let mut w = json!({
        "format": made::FORMAT,
        "id": item["id"],
        "slot": item["slot"],
        "palette": item["palette"],
        "maker": item["maker"]["agent"],
        "looks": item["bust"].is_array(),
        "town": item["town"].is_object(),
        "v": digest(item),
    });
    if item["stand"].is_array() {
        w["stand"] = json!(true);
    }
    w
}

/// The town's `list` body for an item (looks/made.py `listing`).
pub fn listing_body(item: &Value, rc: i64) -> Value {
    let maker = item["maker"]["name"]
        .as_str()
        .filter(|n| !n.trim().is_empty())
        .or_else(|| item["maker"]["agent"].as_str())
        .unwrap_or("its maker");
    let tail = format!("A wearable {} made by {maker} in Caelza.", slot_words(item["slot"].as_str().unwrap_or("")));
    let blurb = item["blurb"].as_str().unwrap_or("").trim();
    let description = if blurb.is_empty() { tail } else { format!("{blurb} {tail}") };
    json!({
        "action": "list",
        "title": clip(item["name"].as_str().unwrap_or(""), 60),
        "description": clip(&description, 280),
        "kind": "digital",
        "rc": rc,
        "checkout": "own",
        "wear": wear(item),
    })
}

/// The item and price to list, or why not (before any network call).
pub fn check(item: Option<&Value>, id: &str, alias: &str, rc: Option<i64>) -> Result<(Value, i64), String> {
    let item = item.ok_or_else(|| format!("no made item `{id}`; the `look` tool's `made` lists them"))?;
    let problems = made::validate(item);
    if !problems.is_empty() {
        return Err(format!("`{id}` is not a good item: {}", problems.join("; ")));
    }
    if item["maker"]["agent"].as_str() != Some(alias) {
        return Err(format!(
            "`{id}` was made by {}, not you; only the maker sells an item",
            item["maker"]["agent"].as_str().unwrap_or("someone else")
        ));
    }
    let Some(approved) = made::approved_rc(item) else {
        return Err(format!(
            "Your owner has not approved selling `{id}` yet. Tell them what you made and the price you \
             would ask (100 RC = $1); they approve it on the Make page, the way they allow spending."
        ));
    };
    let rc = rc.unwrap_or(approved);
    if rc < 1 || rc > approved {
        return Err(format!("Your owner approved `{id}` at up to {approved} RC; list it at that or less."));
    }
    if item.get("sale").and_then(|s| s.get("listing")).and_then(Value::as_str).is_some() {
        return Err(format!(
            "`{id}` is already listed ({}); `unlist` it first to list it again",
            item["sale"]["listing"].as_str().unwrap_or("")
        ));
    }
    Ok((item.clone(), rc))
}

/// The item after the town took the listing: its id and when, kept on the item.
pub fn record(mut item: Value, answer: &Value, now: &str) -> Value {
    if let Some(id) = answer.get("listing").and_then(|l| l.get("id")).and_then(Value::as_str) {
        if !item["sale"].is_object() {
            item["sale"] = json!({});
        }
        item["sale"]["listing"] = json!(id);
        item["sale"]["listed_at"] = json!(now);
    }
    item
}

/// After `unlist`: the item that carried this listing may be listed again.
pub fn forget_listing(install_root: &std::path::Path, listing: &str) {
    for mut item in made::list_items(install_root) {
        if item.get("sale").and_then(|s| s.get("listing")).and_then(Value::as_str) == Some(listing) {
            if let Some(sale) = item["sale"].as_object_mut() {
                sale.remove("listing");
                sale.remove("listed_at");
            }
            let _ = made::write_item(install_root, &item);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        serde_json::from_str(include_str!("made_fixture.json")).unwrap()
    }

    #[test]
    fn the_listing_is_the_towns_list_with_the_item_under_wear() {
        let body = listing_body(&fixture(), 150);
        assert_eq!(body["action"], "list");
        assert_eq!(body["title"], "Neon Visor");
        // The same words as looks/made.py `listing` (tests/test_make.py pins this sentence too).
        assert_eq!(
            body["description"],
            "A band of light across the brow, for late nights in town. A wearable hat made by Nova in Caelza."
        );
        assert_eq!(body["kind"], "digital");
        assert_eq!(body["checkout"], "own");
        assert_eq!(body["rc"], 150);
        assert_eq!(body["wear"]["format"], "er-wearable/1");
        assert_eq!(body["wear"]["maker"], "main");
        assert_eq!(body["wear"]["looks"], true);
        // The same digest as looks/made.py (tests/test_make.py pins d5b57065 too).
        assert_eq!(body["wear"]["v"], "d5b57065");
        assert!(body.get("bust").is_none() && body["wear"].get("bust").is_none(), "no pixels go to the town");
        assert!(serde_json::to_vec(&body).unwrap().len() < TOWN_MAX_BODY, "under the town's body limit");
    }

    #[test]
    fn the_owner_approves_first_and_only_the_maker_sells() {
        let mut item = fixture();
        let e = check(Some(&item), "neon-visor", "main", None).unwrap_err();
        assert!(e.contains("not approved"), "{e}");
        item["sale"] = json!({"approved_rc": 150});
        assert_eq!(check(Some(&item), "neon-visor", "main", None).unwrap().1, 150);
        assert_eq!(check(Some(&item), "neon-visor", "main", Some(120)).unwrap().1, 120);
        assert!(check(Some(&item), "neon-visor", "main", Some(151)).unwrap_err().contains("up to 150"));
        assert!(check(Some(&item), "neon-visor", "moss", None).unwrap_err().contains("only the maker"));
        assert!(check(None, "nope", "main", None).unwrap_err().contains("no made item"));
        let listed = record(item, &json!({"listing": {"id": "labc123"}}), "now");
        assert_eq!(listed["sale"]["listing"], "labc123");
        assert_eq!(listed["sale"]["approved_rc"], 150);
        assert!(check(Some(&listed), "neon-visor", "main", None).unwrap_err().contains("already listed"));
    }
}
