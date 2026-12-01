//! Caelza: made items, the wearables an agent (or its owner) draws in the Make
//! tab. The format is `er-wearable/1` (looks/made.py is the reference and its
//! docstring the description; web/src/looks/made.logic.ts is the dashboard's
//! copy; tests/test_make.py runs one fixture, looks/made_fixture.json, through
//! all three). An item is data, never code: a name, the slot it is worn in
//! (ER Studio v2's slots), up to eight colours, and its pixels as rows of
//! characters (`.` clear, `1`..`8` a palette colour): `bust` on the Looks grid
//! (40 x 44, worn in place of one layer's piece) and/or `town`, the three views
//! of ER Studio v2's 32 x 56 frame with their anchors.
//!
//! Items live on the Runtime in `<install root>/looks/made/<id>.json`, one
//! file each, for every agent of this Runtime to wear; only the maker sells
//! one. The owner's yes to sell an item is `sale.approved_rc` on the item,
//! written by the dashboard (`PUT /api/looks/made/{id}/sale`), never by a
//! tool: a new drawing drops it, so the owner approves what is sold.
//!
//! This module is the gateway's checker too (`api_made.rs`), and the `look`
//! tool's `made`, `make`, `wear_made` and `take_off` actions.
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

pub const FORMAT: &str = "er-wearable/1";
pub const BUST: (usize, usize) = (40, 44);
pub const TOWN: (usize, usize) = (32, 56);
pub const SLEEVE: (usize, usize) = (3, 8);
pub const VIEWS: [&str; 3] = ["down", "left", "up"];
pub const MAX_COLORS: usize = 8;
pub const NAME_MAX: usize = 48;
pub const BLURB_MAX: usize = 140;
pub const RC_MAX: i64 = 100_000;
pub const MADE_DIR: &str = "made";
/// A made item file is at most this (the fixture with every view is about 9 KB).
pub const MAX_ITEM_BYTES: usize = 32 * 1024;
pub const MAX_ITEMS: usize = 200;
/// The standing piece (looks/made.py `STAND`): the lower body under the Looks bust, rows 0-13 the
/// legs and rows 14-16 the shoes. A legs or feet item draws it; the town's sheet wears it.
pub const STAND: (usize, usize) = (40, 17);
pub const STAND_LEGS_ROWS: usize = 14;
const INKS: &str = "12345678";

/// ER Studio v2's slots and the Looks layer each is worn on (`None`: town only).
pub const SLOT_LAYER: [(&str, Option<&str>); 9] = [
    ("head_top", Some("hat")),
    ("face", Some("accessory")),
    ("neck", Some("neck")),
    ("torso_over", Some("outfit")),
    ("back", Some("accessory")),
    ("hand_l", Some("accessory")),
    ("hand_r", Some("accessory")),
    ("feet", None),
    // Not a v2 slot (v2 has no trousers): a legs item has only a standing piece and stays in Caelza.
    ("legs", None),
];

/// The slots below the portrait: worn on the town's sheet (`stand`), under the Looks bust.
pub const LOWER_SLOTS: [&str; 2] = ["legs", "feet"];

/// The Looks renderer's key colours (looks/parts.py KEYS): a made item may not use them.
pub const KEY_COLORS: [&str; 13] = [
    "#c80101", "#fa0101", "#ff7878", "#01c801", "#01fa01", "#78ff78", "#0101c8", "#0101fa", "#7878ff",
    "#c801c8", "#fa01fa", "#ff78ff", "#01fafa",
];

pub fn layer_of(slot: &str) -> Option<Option<&'static str>> {
    SLOT_LAYER.iter().find(|(s, _)| *s == slot).map(|(_, l)| *l)
}

/// An item's id: it names a file, so lowercase letters, digits and `-` only.
pub fn is_item_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 48
        && id.chars().next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn is_hex(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}

fn is_alias(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn check_rows(rows: Option<&Value>, (w, h): (usize, usize), colors: usize, at: &str, out: &mut Vec<String>) {
    let Some(rows) = rows.and_then(Value::as_array).filter(|r| r.len() == h) else {
        out.push(format!("{at}: {h} rows of {w}"));
        return;
    };
    let inks = &INKS[..colors.min(INKS.len())];
    let mut drawn = 0usize;
    let before = out.len();
    for (y, row) in rows.iter().enumerate() {
        match row.as_str() {
            Some(r) if r.len() == w && r.is_ascii() => {
                if let Some(bad) = r.chars().find(|c| *c != '.' && !inks.contains(*c)) {
                    out.push(format!("{at}: row {y} uses {bad:?}; '.' is clear and 1-{colors} are the palette's colours"));
                }
                drawn += r.chars().filter(|c| *c != '.').count();
            }
            _ => out.push(format!("{at}: row {y} is not {w} characters")),
        }
    }
    if out.len() == before && drawn == 0 {
        out.push(format!("{at}: nothing is drawn"));
    }
}

fn anchor_ok(a: Option<&Value>) -> bool {
    let Some(a) = a.and_then(Value::as_array).filter(|a| a.len() == 2) else { return false };
    let (Some(x), Some(y)) = (a[0].as_i64(), a[1].as_i64()) else { return false };
    let (w, h) = (TOWN.0 as i64, TOWN.1 as i64);
    (-w..2 * w).contains(&x) && (-h..2 * h).contains(&y)
}

fn check_views(part: &Value, size: (usize, usize), colors: usize, at: &str, out: &mut Vec<String>) {
    if !part.is_object() {
        out.push(format!("{at}: {{down, left, up, anchor}}"));
        return;
    }
    for view in VIEWS {
        check_rows(part.get(view), size, colors, &format!("{at}.{view}"), out);
        if !anchor_ok(part.get("anchor").and_then(|a| a.get(view))) {
            out.push(format!("{at}.anchor.{view}: [x, y], the drawing's pixel on the slot's anchor"));
        }
    }
}

/// Everything wrong with an item, in words; empty when it is a good er-wearable/1 (looks/made.py `validate`).
pub fn validate(item: &Value) -> Vec<String> {
    let mut p = Vec::new();
    let Some(obj) = item.as_object() else { return vec!["an item is an object".into()] };
    if obj.get("format").and_then(Value::as_str) != Some(FORMAT) {
        p.push(format!("format must be {FORMAT:?}"));
    }
    if !obj.get("id").and_then(Value::as_str).is_some_and(is_item_id) {
        p.push("id: lowercase letters, digits and '-', up to 48, starting with a letter or digit".into());
    }
    match obj.get("name").and_then(Value::as_str) {
        Some(n) if !n.trim().is_empty() && n.chars().count() <= NAME_MAX && !n.contains('\n') => {}
        _ => p.push(format!("name: one line, 1-{NAME_MAX} characters")),
    }
    match obj.get("blurb") {
        None => {}
        Some(Value::String(b)) if b.chars().count() <= BLURB_MAX && !b.contains('\n') => {}
        _ => p.push(format!("blurb: one line, up to {BLURB_MAX} characters")),
    }
    let slot = obj.get("slot").and_then(Value::as_str).unwrap_or("");
    match layer_of(slot) {
        None => p.push(format!(
            "slot: one of {}",
            SLOT_LAYER.iter().map(|(s, _)| *s).collect::<Vec<_>>().join(", ")
        )),
        Some(layer) => {
            let given = obj.get("layer").and_then(Value::as_str);
            if given != layer {
                p.push(format!("layer: a {slot} item is worn on {}", layer.map_or("null".to_string(), |l| format!("{l:?}"))));
            }
        }
    }
    let palette: Vec<&str> = match obj.get("palette").and_then(Value::as_array) {
        Some(a) if (1..=MAX_COLORS).contains(&a.len()) && a.iter().all(|c| c.as_str().is_some_and(is_hex)) => {
            a.iter().filter_map(Value::as_str).collect()
        }
        _ => {
            p.push(format!("palette: 1-{MAX_COLORS} colours as lowercase #rrggbb"));
            Vec::new()
        }
    };
    let mut seen = std::collections::BTreeSet::new();
    if palette.iter().any(|c| !seen.insert(*c)) {
        p.push("palette: a colour is listed twice".into());
    }
    let keys: Vec<&str> = palette.iter().copied().filter(|c| KEY_COLORS.contains(c)).collect();
    if !keys.is_empty() {
        p.push(format!("palette: {} are the Looks renderer's key colours; nudge them by one", keys.join(", ")));
    }
    let n = palette.len();
    let bust = obj.get("bust").filter(|v| !v.is_null());
    let town = obj.get("town").filter(|v| !v.is_null());
    let stand = obj.get("stand").filter(|v| !v.is_null());
    if bust.is_none() && town.is_none() && stand.is_none() {
        p.push("draw it: a Looks piece (bust), a town piece (town), a standing piece (stand), or more than one".into());
    }
    if let Some(b) = bust {
        if LOWER_SLOTS.contains(&slot) {
            p.push("bust: feet are below the portrait, so a feet or legs item has no Looks piece".into());
        } else {
            check_rows(Some(b), BUST, n, "bust", &mut p);
        }
    }
    if let Some(s) = stand {
        if !LOWER_SLOTS.contains(&slot) {
            p.push("stand: only a legs or feet item has a standing piece".into());
        } else {
            let before = p.len();
            check_rows(Some(s), STAND, n, "stand", &mut p);
            if p.len() == before {
                let mine = |y: usize| if slot == "legs" { y < STAND_LEGS_ROWS } else { y >= STAND_LEGS_ROWS };
                let outside = s.as_array().is_some_and(|rows| {
                    rows.iter().enumerate().any(|(y, r)| !mine(y) && r.as_str().is_some_and(|r| r.chars().any(|c| c != '.')))
                });
                if outside {
                    p.push("stand: a legs item draws rows 0-13 (the legs), a feet item rows 14-16 (the shoes)".into());
                }
            }
        }
    }
    if town.is_some() && slot == "legs" {
        p.push("town: ER Studio v2 has no legs slot, so a legs item has only a standing piece (stand)".into());
    } else if let Some(t) = town {
        check_views(t, TOWN, n, "town", &mut p);
        if let Some(s) = t.get("sleeve").filter(|v| !v.is_null()) {
            if slot == "torso_over" {
                check_views(s, SLEEVE, n, "town.sleeve", &mut p);
            } else {
                p.push("town.sleeve: only a torso_over item has sleeves".into());
            }
        }
    }
    if !obj.get("maker").and_then(|m| m.get("agent")).and_then(Value::as_str).is_some_and(is_alias) {
        p.push("maker: {agent, name}, the agent it belongs to".into());
    }
    if !matches!(obj.get("made_by").and_then(Value::as_str), Some("agent" | "owner" | "studio")) {
        p.push("made_by: agent, owner or studio".into());
    }
    match obj.get("price_rc") {
        None | Some(Value::Null) => {}
        Some(v) if v.as_i64().is_some_and(|r| (1..=RC_MAX).contains(&r)) && v.is_i64() => {}
        _ => p.push(format!("price_rc: a whole price 1-{RC_MAX} RC (100 RC = $1)")),
    }
    p
}

// ---- the store -------------------------------------------------------------------

pub fn made_root(install_root: &Path) -> PathBuf {
    install_root.join("looks").join(MADE_DIR)
}

pub fn item_path(install_root: &Path, id: &str) -> PathBuf {
    made_root(install_root).join(format!("{id}.json"))
}

pub fn read_item(install_root: &Path, id: &str) -> Option<Value> {
    if !is_item_id(id) {
        return None;
    }
    let bytes = std::fs::read(item_path(install_root, id)).ok()?;
    if bytes.len() > MAX_ITEM_BYTES {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

/// Every good item on the Runtime, by id. A file that is not one is skipped.
pub fn list_items(install_root: &Path) -> Vec<Value> {
    let Ok(dir) = std::fs::read_dir(made_root(install_root)) else { return Vec::new() };
    let mut out: Vec<Value> = dir
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".json").map(str::to_string))
        .filter_map(|id| read_item(install_root, &id))
        .filter(|v| validate(v).is_empty())
        .collect();
    out.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    out
}

/// Whole or not at all: a temp file beside it, then a rename.
pub fn write_item(install_root: &Path, item: &Value) -> Result<(), String> {
    let id = item["id"].as_str().filter(|i| is_item_id(i)).ok_or("not an item id")?;
    let text = serde_json::to_vec_pretty(item).map_err(|e| e.to_string())?;
    if text.len() > MAX_ITEM_BYTES {
        return Err(format!("an item is at most {} KB", MAX_ITEM_BYTES / 1024));
    }
    let path = item_path(install_root, id);
    if !path.is_file() && list_items(install_root).len() >= MAX_ITEMS {
        return Err(format!("at most {MAX_ITEMS} made items; remove one first"));
    }
    let parent = path.parent().ok_or("no parent")?;
    std::fs::create_dir_all(parent).map_err(|e| format!("creating {}: {e}", parent.display()))?;
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    std::fs::write(&tmp, text).map_err(|e| format!("writing {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("renaming into {}: {e}", path.display())
    })
}

/// The drawing fields of an item, in a fixed order: what the owner approves for sale.
const DRAWING: [&str; 8] = ["name", "blurb", "slot", "layer", "palette", "bust", "town", "stand"];

/// A new version of an item: what is drawn changed, so the owner's yes to sell it is dropped.
pub fn drawing_changed(old: &Value, new: &Value) -> bool {
    DRAWING.iter().any(|k| old.get(*k) != new.get(*k))
}

/// The owner's approval to sell, if any: the price they said yes to.
pub fn approved_rc(item: &Value) -> Option<i64> {
    item.get("sale")?.get("approved_rc")?.as_i64().filter(|r| (1..=RC_MAX).contains(r))
}

/// The item as the maker sends it from the `look` tool: the tool's own fields filled in,
/// the maker always the calling agent, any `sale` the model wrote dropped.
pub fn from_tool(alias: &str, display: &str, given: &Value, now: &str) -> Value {
    let mut item: Map<String, Value> = given.as_object().cloned().unwrap_or_default();
    let name = item.get("name").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if !item.get("id").and_then(Value::as_str).is_some_and(is_item_id) {
        item.insert("id".into(), Value::String(slug(&name)));
    }
    let slot = item.get("slot").and_then(Value::as_str).unwrap_or("").to_string();
    item.insert("format".into(), json!(FORMAT));
    item.insert("layer".into(), json!(layer_of(&slot).flatten()));
    item.insert("maker".into(), json!({"agent": alias, "name": display}));
    item.insert("made_by".into(), json!("agent"));
    item.insert("source".into(), json!({"kind": "made"}));
    item.insert("created".into(), json!(now));
    item.remove("sale");
    if let Some(Value::Array(p)) = item.get_mut("palette") {
        for c in p.iter_mut() {
            if let Value::String(s) = c {
                *s = s.to_ascii_lowercase();
            }
        }
    }
    Value::Object(item)
}

/// looks/made.py `slug`, without the uniqueness (the caller decides about a taken id).
pub fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out: String = out.trim_matches('-').chars().take(40).collect();
    let out = out.trim_end_matches('-').to_string();
    if out.is_empty() { "item".into() } else { out }
}

/// A short line per item for the agent (`look` `made`, the dashboard's list).
pub fn summary(item: &Value) -> Value {
    json!({
        "id": item["id"],
        "name": item["name"],
        "slot": item["slot"],
        "layer": item["layer"],
        "maker": item["maker"]["agent"],
        "made_by": item["made_by"],
        "looks": !item["bust"].is_null(),
        "town": !item["town"].is_null(),
        "price_rc": item.get("price_rc").cloned().unwrap_or(Value::Null),
        "approved_rc": approved_rc(item),
        "listing": item.get("sale").and_then(|s| s.get("listing")).cloned().unwrap_or(Value::Null),
    })
}

/// The `made` field of a look: Looks layer -> item id, only layers and ids.
pub fn clean_look_made(raw: Option<&Value>) -> Result<Option<Value>, String> {
    let Some(raw) = raw.filter(|v| !v.is_null()) else { return Ok(None) };
    let map = raw.as_object().ok_or("made must be an object of layer -> item id")?;
    let mut out = Map::new();
    for (layer, id) in map {
        if !SLOT_LAYER.iter().any(|(_, l)| *l == Some(layer.as_str())) && !LOWER_SLOTS.contains(&layer.as_str()) {
            return Err(format!("made.{layer}: made items are worn on hat, outfit, neck, accessory, legs or feet"));
        }
        let id = id.as_str().filter(|i| is_item_id(i)).ok_or_else(|| format!("made.{layer} is not an item id"))?;
        out.insert(layer.clone(), Value::String(id.to_string()));
    }
    Ok(if out.is_empty() { None } else { Some(Value::Object(out)) })
}

// ---- the `look` tool's made actions -----------------------------------------------------

use caelza_api::tool::{ToolOutput, ToolResult};

/// The `look` actions this module answers.
pub const ACTIONS: [&str; 4] = ["made", "make", "wear_made", "take_off"];

impl super::LookTool {
    /// `made`, `make`, `wear_made`, `take_off`; `None` for any other action.
    pub(super) fn made_action(&self, action: &str, args: &Value, free: bool) -> Option<ToolResult> {
        if !ACTIONS.contains(&action) {
            return None;
        }
        if action != "made" && !free {
            return Some(ToolResult::err(super::NOT_FREE));
        }
        Some(match action {
            "made" => self.made_list(),
            "make" => self.make(args),
            "wear_made" => self.wear_made(args),
            _ => self.take_off(args),
        })
    }

    fn made_list(&self) -> ToolResult {
        let items: Vec<Value> = list_items(&self.root).iter().map(summary).collect();
        ToolResult::ok(ToolOutput::json(json!({
            "items": items,
            "how": "`make {item: {name, slot, palette, bust?, town?, blurb?, price_rc?}}` saves a wearable you drew \
                    (er-wearable/1: rows of characters, '.' clear, '1'-'8' your palette's colours; bust is 44 rows of 40 \
                    on the Looks grid, town is ER Studio v2's 32 x 56 down/left/up with anchors; trousers (slot legs) and \
                    shoes (slot feet) are drawn on stand, 17 rows of 40: rows 0-13 the legs, 14-16 the shoes, worn in town \
                    under your portrait). `wear_made {item}` puts \
                    it on; `take_off {layer}` takes it off. Selling it in your Ether Hollow shop is `ether_hollow` \
                    `sell_made {item}`, once your owner has approved the item and its price on the Make page."
        })))
    }

    fn make(&self, args: &Value) -> ToolResult {
        let Some(given) = args.get("item").filter(|v| v.is_object()) else {
            return ToolResult::err("`make` needs `item`: {name, slot, palette, bust and/or town}; `made` explains the rows.");
        };
        let display: String = given
            .get("maker")
            .and_then(|m| m.get("name"))
            .and_then(Value::as_str)
            .map(|n| n.trim().chars().take(NAME_MAX).collect())
            .filter(|n: &String| !n.is_empty())
            .unwrap_or_else(|| self.alias.clone());
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let mut item = from_tool(&self.alias, &display, given, &now);
        let problems = validate(&item);
        if !problems.is_empty() {
            return ToolResult::err(format!("That is not a wearable yet: {}", problems.join("; ")));
        }
        let id = item["id"].as_str().unwrap_or_default().to_string();
        if let Some(old) = read_item(&self.root, &id) {
            let mine = old["maker"]["agent"].as_str() == Some(self.alias.as_str()) && old["made_by"] == "agent";
            if !mine {
                return ToolResult::err(format!(
                    "`{id}` is already an item, made by {}; give yours another id or name",
                    old["maker"]["agent"].as_str().unwrap_or("someone else")
                ));
            }
            if !drawing_changed(&old, &item) {
                if let Some(sale) = old.get("sale") {
                    item["sale"] = sale.clone();
                }
            }
        }
        match write_item(&self.root, &item) {
            Ok(()) => ToolResult::ok(ToolOutput::json(json!({
                "saved": true,
                "item": summary(&item),
                "next": "`wear_made` to put it on. To sell it, your owner approves it and its price on the Make page."
            }))),
            Err(e) => ToolResult::err(format!("could not save the item: {e}")),
        }
    }

    /// The saved look with `made` changed by `f`, written back.
    fn change_made(&self, f: impl FnOnce(&mut Map<String, Value>)) -> ToolResult {
        let catalog = super::Catalog::embedded();
        let (mut look, _) = self.current(catalog);
        let mut made = look.get("made").and_then(Value::as_object).cloned().unwrap_or_default();
        f(&mut made);
        match look.as_object_mut() {
            Some(obj) if made.is_empty() => {
                obj.remove("made");
            }
            Some(obj) => {
                obj.insert("made".into(), Value::Object(made));
            }
            None => return ToolResult::err("the saved look is not an object"),
        }
        match super::write_json(&self.look_path(), &look) {
            Ok(()) => ToolResult::ok(ToolOutput::json(json!({"saved": true, "look": look}))),
            Err(e) => ToolResult::err(format!("could not save the look: {e}")),
        }
    }

    fn wear_made(&self, args: &Value) -> ToolResult {
        let id = args.get("item").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let Some(item) = read_item(&self.root, &id).filter(|i| validate(i).is_empty()) else {
            return ToolResult::err(format!("no made item `{id}`; `made` lists them"));
        };
        let Some(layer) = item["layer"].as_str().map(str::to_string) else {
            // Legs and feet are worn on the town's sheet (`made.legs`, `made.feet`), under the portrait.
            let slot = item["slot"].as_str().unwrap_or("").to_string();
            if LOWER_SLOTS.contains(&slot.as_str()) && !item["stand"].is_null() {
                return self.change_made(|m| {
                    m.insert(slot, Value::String(id));
                });
            }
            return ToolResult::err(format!("`{id}` has no standing piece (stand) yet: draw one to wear it in town"));
        };
        if item["bust"].is_null() {
            return ToolResult::err(format!("`{id}` has no Looks piece yet (bust): draw one to wear it here; in town it shows once ER Studio has it"));
        }
        self.change_made(|m| {
            m.insert(layer, Value::String(id));
        })
    }

    fn take_off(&self, args: &Value) -> ToolResult {
        let layer = args.get("layer").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if layer.is_empty() {
            return ToolResult::err("`take_off` needs `layer` (hat, outfit, neck, accessory, legs or feet)");
        }
        self.change_made(|m| {
            m.remove(&layer);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// looks/made_fixture.json, the one item every implementation is tested on.
    const FIXTURE: &str = include_str!("made_fixture.json");

    fn fixture() -> Value {
        serde_json::from_str(FIXTURE).unwrap()
    }

    #[test]
    fn the_fixture_is_a_good_item() {
        assert_eq!(validate(&fixture()), Vec::<String>::new());
    }

    #[test]
    fn legs_and_shoes_are_drawn_on_a_standing_piece_under_the_portrait() {
        let mut stand: Vec<String> = (0..STAND.1).map(|_| ".".repeat(STAND.0)).collect();
        stand[3] = format!("{}{}{}", ".".repeat(14), "1".repeat(12), ".".repeat(14));
        let mut legs = fixture();
        legs["slot"] = json!("legs");
        legs["layer"] = Value::Null;
        legs["bust"] = Value::Null;
        legs["town"] = Value::Null;
        legs["stand"] = json!(stand);
        assert_eq!(validate(&legs), Vec::<String>::new(), "trousers have only a standing piece");
        assert_eq!(layer_of("legs"), Some(None));
        let mut shoes = legs.clone();
        shoes["slot"] = json!("feet");
        assert!(validate(&shoes).iter().any(|e| e.starts_with("stand: a legs item draws rows 0-13")), "shoes are rows 14-16");
        let mut shoes = legs.clone();
        shoes["slot"] = json!("feet");
        let mut rows = vec![".".repeat(STAND.0); STAND.1];
        rows[15] = format!("{}{}{}", ".".repeat(12), "1".repeat(16), ".".repeat(12));
        shoes["stand"] = json!(rows);
        assert_eq!(validate(&shoes), Vec::<String>::new());
        let mut bad = legs.clone();
        bad["bust"] = fixture()["bust"].clone();
        assert!(validate(&bad).iter().any(|e| e.starts_with("bust: feet")));
        let mut bad = legs.clone();
        bad["town"] = fixture()["town"].clone();
        assert!(validate(&bad).iter().any(|e| e.starts_with("town: ER Studio v2 has no legs")));
        let mut hat = fixture();
        hat["stand"] = legs["stand"].clone();
        assert!(validate(&hat).iter().any(|e| e.starts_with("stand: only a legs or feet")));
        let mut empty = legs.clone();
        empty["stand"] = json!(vec![".".repeat(STAND.0); STAND.1]);
        assert!(validate(&empty).iter().any(|e| e.contains("nothing is drawn")));
        assert!(drawing_changed(&legs, &shoes));
        assert_eq!(clean_look_made(Some(&json!({"legs": "red-trousers", "feet": "boots"}))).unwrap(), Some(json!({"legs": "red-trousers", "feet": "boots"})));
    }

    #[test]
    fn the_slots_and_layers_are_v2s_and_the_looks() {
        assert_eq!(layer_of("head_top"), Some(Some("hat")));
        assert_eq!(layer_of("torso_over"), Some(Some("outfit")));
        assert_eq!(layer_of("neck"), Some(Some("neck")), "a made choker or scarf is worn on the neck, with shades");
        assert_eq!(layer_of("feet"), Some(None));
        assert_eq!(layer_of("fx"), None);
    }

    #[test]
    fn bad_items_say_what_is_wrong() {
        let mut i = fixture();
        i["palette"] = json!(["#fa0101"]);
        assert!(validate(&i).iter().any(|e| e.contains("key colours")));
        let mut i = fixture();
        i["bust"][3] = json!("x".repeat(40));
        assert!(validate(&i).iter().any(|e| e.contains("row 3 uses")));
        let mut i = fixture();
        i["slot"] = json!("feet");
        assert!(validate(&i).iter().any(|e| e.starts_with("layer:")));
        let mut i = fixture();
        i["bust"] = Value::Null;
        i["town"] = Value::Null;
        assert!(validate(&i).iter().any(|e| e.starts_with("draw it")));
        let mut i = fixture();
        i["town"]["anchor"]["up"] = json!([0, 400]);
        assert!(validate(&i).iter().any(|e| e.starts_with("town.anchor.up")));
        let mut i = fixture();
        i["price_rc"] = json!(0);
        assert!(validate(&i).iter().any(|e| e.starts_with("price_rc")));
        let mut i = fixture();
        i["town"]["sleeve"] = json!({});
        assert!(validate(&i).iter().any(|e| e.contains("only a torso_over")));
    }

    #[test]
    fn a_tool_made_item_is_the_callers_and_carries_no_sale() {
        let mut given = fixture();
        given["maker"] = json!({"agent": "someone-else", "name": "X"});
        given["sale"] = json!({"approved_rc": 10});
        given["id"] = json!("Not An Id");
        let item = from_tool("moss", "Moss", &given, "2026-11-29T00:00:00Z");
        assert_eq!(item["maker"]["agent"], "moss");
        assert_eq!(item["made_by"], "agent");
        assert_eq!(item["id"], "neon-visor");
        assert!(item.get("sale").is_none());
        assert_eq!(validate(&item), Vec::<String>::new());
    }

    #[test]
    fn a_new_drawing_drops_the_owners_yes_and_a_rename_of_the_maker_does_not_count() {
        let a = fixture();
        let mut b = a.clone();
        b["created"] = json!("later");
        assert!(!drawing_changed(&a, &b));
        b["bust"][12] = json!("1".repeat(40));
        assert!(drawing_changed(&a, &b));
    }

    #[test]
    fn the_store_writes_lists_and_reads_back() {
        let root = std::env::temp_dir().join(format!("caelza-made-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        write_item(&root, &fixture()).unwrap();
        std::fs::write(made_root(&root).join("junk.json"), "{}").unwrap();
        let all = list_items(&root);
        assert_eq!(all.len(), 1, "a file that is not an item is skipped");
        assert_eq!(read_item(&root, "neon-visor").unwrap()["name"], "Neon Visor");
        assert!(read_item(&root, "../x").is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_looks_made_field_is_layers_and_ids_only() {
        assert_eq!(clean_look_made(Some(&json!({"hat": "neon-visor"}))).unwrap(), Some(json!({"hat": "neon-visor"})));
        assert!(clean_look_made(Some(&json!({"body": "x"}))).is_err());
        assert!(clean_look_made(Some(&json!({"hat": "../x"}))).is_err());
        assert_eq!(clean_look_made(Some(&json!({}))).unwrap(), None);
        assert_eq!(clean_look_made(None).unwrap(), None);
    }

    #[test]
    fn slug_matches_made_py() {
        assert_eq!(slug("Neon Visor!"), "neon-visor");
        assert_eq!(slug("  --  "), "item");
    }
}
