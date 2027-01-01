//! The agent's body in Ether Hollow, which is also how it is drawn here.
//!
//! The town writes a whole body as one short line, `me:sk3.hs31.hc#7b6bff`: a feature's two letters
//! with a number from its list, or a colour. What there is comes from the town itself
//! (`town_features.json`, copied with the drawing by `scripts/town_body.py`). A look keeps that line
//! as `town`. Lists only ever grow at their end in town, so a saved line never changes its meaning.
use std::sync::OnceLock;

use serde_json::{Map, Value, json};

const FEATURES_JSON: &str = include_str!("town_features.json");
/// The town takes at most 420 characters; the sign-in passes on at most 400.
pub const LINE_MAX: usize = 400;

/// Feature -> `{name, group, options, colors?, many?, prices?}`, in the town's order.
pub fn features() -> &'static Map<String, Value> {
    static F: OnceLock<Map<String, Value>> = OnceLock::new();
    F.get_or_init(|| serde_json::from_str(FEATURES_JSON).expect("town_features.json is an object"))
}

fn options(f: &Value) -> Vec<&str> {
    f["options"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

fn many(f: &Value) -> bool {
    f["many"] == true
}

fn is_hex(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// One feature's value as the town writes it, or what is wrong with it.
fn value_ok(key: &str, f: &Value, value: &str) -> Result<(), String> {
    if value.starts_with('#') {
        return if f.get("colors").is_some() && is_hex(value) { Ok(()) } else { Err(format!("{key}: `{value}` is not a colour it can have")) };
    }
    let count = options(f).len() as u32;
    let most = if many(f) { 1u32 << count } else { count };
    let digits = (1..=6).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit());
    match value.parse::<u32>() {
        Ok(n) if digits && n < most => Ok(()),
        _ => Err(format!("{key}: `{value}` is not one of the town's choices")),
    }
}

/// A line the town will know, taken apart; each feature at most once.
pub fn read_line(line: &str) -> Result<Vec<(String, String)>, String> {
    let rest = line.strip_prefix("me:").filter(|r| !r.is_empty() && line.len() <= LINE_MAX).ok_or("town must be a look of the town, like me:sk3.hs12")?;
    let mut out: Vec<(String, String)> = Vec::new();
    for bit in rest.split('.') {
        let (key, value) = bit.split_at_checked(2).ok_or_else(|| format!("town: `{bit}` is not a feature"))?;
        let f = features().get(key).ok_or_else(|| format!("town: `{key}` is not a feature"))?;
        value_ok(key, f, value).map_err(|e| format!("town: {e}"))?;
        if out.iter().any(|(k, _)| k == key) {
            return Err(format!("town: `{key}` is there twice"));
        }
        out.push((key.to_string(), value.to_string()));
    }
    Ok(out)
}

pub fn write_line(bits: &[(String, String)]) -> String {
    format!("me:{}", bits.iter().map(|(k, v)| format!("{k}{v}")).collect::<Vec<_>>().join("."))
}

/// The line for a look that never picked one: its colours, and a hairdo that is always the same for the name.
pub fn from_colors(colors: &Value, seed: u32) -> String {
    let mut bits: Vec<(String, String)> = Vec::new();
    for (slot, key) in [("skin", "sk"), ("hair", "hc"), ("outfit", "tc"), ("accent", "sc"), ("eyes", "ec")] {
        if let Some(hex) = colors[slot].as_str().map(str::to_ascii_lowercase).filter(|c| is_hex(c)) {
            bits.push((key.into(), hex));
        }
    }
    bits.push(("hs".into(), (1 + seed % 24).to_string()));
    write_line(&bits)
}

/// What the agent asked for: an option by its name or number, a colour as #rrggbb, or for a feature
/// one can have many of, a list of names (`[]` for none).
fn asked(key: &str, f: &Value, given: &Value) -> Result<String, String> {
    let names = options(f);
    let at = |name: &str| {
        names.iter().position(|o| o.eq_ignore_ascii_case(name.trim())).ok_or_else(|| format!("{key} ({}): there is no `{name}`. There is: {}", f["name"].as_str().unwrap_or(key), names.join(", ")))
    };
    let value = match given {
        Value::Number(n) => n.to_string(),
        Value::String(s) if s.trim().starts_with('#') => s.trim().to_ascii_lowercase(),
        Value::String(s) if many(f) => (1u32 << at(s)?).to_string(),
        Value::String(s) => at(s)?.to_string(),
        Value::Array(list) if many(f) => {
            let mut bits = 0u32;
            for one in list {
                bits |= 1 << at(one.as_str().ok_or_else(|| format!("{key} takes a list of names"))?)?;
            }
            bits.to_string()
        }
        _ => return Err(format!("{key} takes one of: {}", names.join(", "))),
    };
    value_ok(key, f, &value)?;
    if let Some(rc) = value.parse::<u32>().ok().and_then(|n| f["prices"][n.to_string()].as_u64()) {
        let name = names.get(value.parse::<usize>().unwrap_or(0)).copied().unwrap_or(key);
        return Err(format!("`{name}` costs {rc} RC in Ether Hollow. Tell your owner if you would like it; it is bought in town."));
    }
    Ok(value)
}

/// `changes` (`{feature: choice}`) over a line.
pub fn change(line: &str, changes: &Value) -> Result<String, String> {
    let changes = changes.as_object().filter(|c| !c.is_empty()).ok_or("town must be an object of feature -> choice; `show` lists them")?;
    let mut bits = read_line(line)?;
    for (key, given) in changes {
        let f = features().get(key).ok_or_else(|| format!("`{key}` is not a feature; `show` lists them"))?;
        let value = asked(key, f, given)?;
        // A legend is a whole body: nothing else shows until it is taken off.
        if key != "lg" && !changes.contains_key("lg") {
            bits.retain(|(k, _)| k != "lg");
        }
        match bits.iter_mut().find(|(k, _)| k == key) {
            Some(bit) => bit.1 = value,
            None => bits.push((key.clone(), value)),
        }
    }
    let line = write_line(&bits);
    read_line(&line).map(|_| line)
}

/// Every choice in as few words as it takes: this is read into the next prompt.
pub fn choices() -> Value {
    let mut out = Map::new();
    for (key, f) in features() {
        let list: Vec<String> = options(f)
            .iter()
            .enumerate()
            .map(|(i, o)| f["prices"][i.to_string()].as_u64().map_or_else(|| o.to_string(), |rc| format!("{o} ({rc} RC)")))
            .collect();
        out.insert(key.clone(), json!(format!("{}{}: {}", f["name"].as_str().unwrap_or(key), if many(f) { ", any of" } else { "" }, list.join(", "))));
    }
    Value::Object(out)
}

/// A line in words, for a reader without the picture: only what was picked.
pub fn words(line: &str) -> Value {
    let mut out = Map::new();
    for (key, value) in read_line(line).unwrap_or_default() {
        let Some(f) = features().get(&key) else { continue };
        let names = options(f);
        let name = f["name"].as_str().unwrap_or(&key).to_string();
        let said = match value.parse::<usize>() {
            Err(_) => json!(value),
            Ok(n) if many(f) => json!(names.iter().enumerate().filter(|(i, _)| n >> i & 1 == 1).map(|(_, o)| *o).collect::<Vec<_>>()),
            Ok(n) => json!(names.get(n)),
        };
        if said != json!([]) && said != json!("none") && said != json!("same") {
            out.insert(name, said);
        }
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_is_what_the_town_takes_and_nothing_else() {
        for good in ["me:sk3.hs31.hc#7b6bff", "me:lg12", "me:mk32767", "me:ec#22e6ff.ts2"] {
            assert_eq!(write_line(&read_line(good).unwrap()), good);
        }
        for bad in ["", "me:", "mayor:sk3", "me:sk3.sk4", "me:zz1", "me:hs999", "me:hs+1", "me:hs#112233", "me:hc#ABCDEF", "me:mk32768", "me:sk3 and buy a hat", "me:é1"] {
            assert!(read_line(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_change_is_by_name_and_what_costs_money_is_refused() {
        let line = change("me:sk3.lg0", &json!({"hs": "Mohawk", "hc": "#AA33FF", "ex": ["nose ring", "eye patch"], "kd": 3})).unwrap();
        assert_eq!(line, "me:sk3.ex72.hc#aa33ff.hs25.kd3".to_string());
        assert_eq!(words(&line)["extras"], json!(["nose ring", "eye patch"]));
        assert!(change("me:sk3", &json!({"lg": "Glitch"})).unwrap_err().contains("700 RC"));
        assert!(change("me:sk3", &json!({"hs": "beehive"})).unwrap_err().contains("mohawk"));
        assert!(change("me:sk3", &json!({"tail": 1})).is_err() && change("me:sk3", &json!({})).is_err());
        assert_eq!(change("me:lg11.sk3", &json!({"hs": 1})).unwrap(), "me:sk3.hs1", "a changed part takes the legend off");
    }

    #[test]
    fn a_line_from_colours_is_one_the_town_takes() {
        let line = from_colors(&json!({"skin": "#E0A98A", "hair": "#7b6bff", "outfit": "red"}), 5);
        assert_eq!(line, "me:sk#e0a98a.hc#7b6bff.hs6");
        assert!(read_line(&line).is_ok());
    }
}
