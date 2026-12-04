"""The agent's personality reaches the Mind's Traits (xanima 0.8.0's inner life).

The personality an agent starts with (the first run's pick, lib/buddy.logic.ts
`VIBES`; the Runtime's starter IDENTITY.md, patch 0032) and the traits Cael
gives through `shape_agent` become the agent's traits in the Mind:
`brain.innerLife.traitsByAgent` in the service's config.json, in words xanima
knows, so its needs, moods and wants follow who it is. An entry the owner
edited stays theirs. The logic is crates/caelza-tools/src/mind_traits.rs
(its behaviour under `cargo test -p caelza-tools -- mind_traits:: shape_agent::`);
these pins keep the presets, the words, the tool, the route, the first run,
the install and the docs saying the same thing.
"""
from __future__ import annotations

import re
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
TOOLS = OVERLAY / "crates" / "caelza-tools" / "src"
MODULE = (TOOLS / "mind_traits.rs").read_text(encoding="utf-8")
SHAPE = (TOOLS / "shape_agent.rs").read_text(encoding="utf-8")
INSTALL = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_mind_install.rs").read_text(encoding="utf-8")
WEB = OVERLAY / "web" / "src"
BUDDY = (WEB / "lib" / "buddy.logic.ts").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "mind.ts").read_text(encoding="utf-8")
SETUP = (WEB / "pages" / "setup" / "Setup.tsx").read_text(encoding="utf-8")
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0033-mind-traits.patch").read_text(encoding="utf-8")
BUDDY_PATCH = (PATCHES / "0032-buddy.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))
MIND_README = (REPO_ROOT / "mind" / "README.md").read_text(encoding="utf-8")
CAEL_SOUL = (REPO_ROOT / "guide" / "cael.system.md").read_text(encoding="utf-8")

# xanima-core 0.8.0 inner-life.ts TRAIT_EFFECTS: the traits that move needs and moods.
XANIMA_TRAITS = {
    "curious", "social", "warm", "outgoing", "introverted", "playful", "creative", "driven", "ambitious", "independent",
    "perfectionist", "calm", "steady", "sensitive", "intense", "cheerful", "optimistic", "cautious", "bold", "energetic",
    "tireless", "restless", "loyal", "secretly loyal", "petty", "vain", "blunt", "sharp", "direct", "precise", "exacting",
    "sharp-tongued", "allusive", "amused", "dry-humored", "protective", "careful", "tinkerer", "builder", "chaotic",
}

PRESET_RE = re.compile(
    r'Preset \{ id: "([a-z]+)", traits: \["([^"]+)", "([^"]+)", "([^"]+)"\], mind: \["([^"]+)", "([^"]+)", "([^"]+)"\] \}'
)


def presets() -> dict[str, tuple[list[str], list[str]]]:
    found = PRESET_RE.findall(MODULE)
    return {m[0]: (list(m[1:4]), list(m[4:7])) for m in found}


def vibes() -> list[tuple[str, list[str]]]:
    out = []
    for block in BUDDY.split("export const VIBES")[1].split("];")[0].split("  {")[1:]:
        vid = re.search(r'id: "([a-z]+)"', block).group(1)
        traits = re.findall(r'"([^"]+)"', re.search(r"traits: \[([^\]]+)\]", block).group(1))
        out.append((vid, traits))
    return out


def test_every_personality_has_mind_words_and_its_own_words_match_the_first_run():
    p = presets()
    v = vibes()
    assert [vid for vid, _ in v] + ["starter"] == list(p), (list(p), v)
    for vid, traits in v:
        assert p[vid][0] == traits, vid
    # The Runtime's starter IDENTITY.md (an agent made on the Agents page, the CLI, the phone).
    starter = re.search(r"^\+- \*\*Traits:\*\* (.+)$", BUDDY_PATCH, flags=re.M).group(1).split(", ")
    assert p["starter"][0] == starter


def test_the_mind_gets_words_xanima_knows():
    for vid, (_, mind) in presets().items():
        assert len(set(mind)) == 3, vid
        for word in mind:
            base = word.removeprefix("a little ")
            assert base in XANIMA_TRAITS, (vid, word)
    # Most pick at least two different effects from one another: the presets feel different.
    minds = [frozenset(m) for _, m in presets().values()]
    assert len(set(minds)) == len(minds)


def test_the_rules_an_owners_entry_and_cael():
    assert 'pub const RECORD_FILE: &str = "caelza-traits.json";' in MODULE
    assert 'pub const EXCLUDED: &[&str] = &["cael"];' in MODULE
    assert "pub fn with_agent_traits(cfg: &mut Value, record: &mut Value, alias: &str, traits: &[String]) -> Outcome" in MODULE
    assert "(None, Some(_)) => return Outcome::KeptOwners," in MODULE, "an entry the owner removed stays removed"
    assert 'return Ok(Outcome::Skipped("no Mind is set up on this device"));' in MODULE, "no Mind root is ever made"
    assert 'return Outcome::Skipped("the inner life is not on in this Mind");' in MODULE
    for test in (
        "fn every_preset_maps_to_three_words_the_mind_knows()",
        "fn traits_go_in_once_and_an_owners_entry_stays()",
        "fn off_absent_and_cael_are_left_alone()",
        "fn sync_writes_the_files_only_where_a_mind_is_set_up()",
    ):
        assert test in MODULE, test
    # The same service root the gateway uses.
    assert '"XANIMA_SERVICE_ROOT"' in MODULE and '"XANIMA_HOME_OVERRIDE"' in MODULE and 'join(".sharpwave")' in MODULE


def test_shape_agent_takes_traits_and_keeps_the_pick_without_them():
    assert '"traits": {\n                    "type": "array",' in SHAPE
    assert 'args.get("traits").filter(|v| !v.is_null()).map(mind_traits::clean_traits).transpose()?' in SHAPE
    assert 'for field in ["Traits", "Quirk", "Likes"] {' in SHAPE
    assert "Some(t) => mind_traits::sync(root, &alias, t)" in SHAPE
    assert "None => mind_traits::sync_from_workspace(root, &alias, &ws)" in SHAPE
    assert "mind_root: Some(mind_traits::service_root())" in SHAPE and "Self { agents, cael_workspace, mind_root: None }" in SHAPE
    assert "fn the_pick_reaches_the_mind_unless_cael_gives_traits()" in SHAPE
    # Cael no longer shapes agents (he only explains, 2026-12-03): his soul never asks him to give traits.
    assert "shape_agent" not in CAEL_SOUL and "traits" not in CAEL_SOUL


def test_the_patch_registers_the_module_and_the_route_only():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-tools/src/lib.rs", "crates/caelza-gateway/src/lib.rs"], files
    assert "\n+pub mod mind_traits;\n" in PATCH
    assert '+        .route("/api/mind/traits", post(api_mind_install::handle_traits_post))' in PATCH
    assert "pub async fn handle_traits_post(" in INSTALL
    patch = MANIFEST["components"]["runtime"]["mind_traits_patch"]
    assert (REPO_ROOT / patch).is_file() and patch.endswith("0033-mind-traits.patch")
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0033") == 1, "0033 is in the series, once (later patches follow it)"


def test_the_first_run_and_the_install_write_them():
    assert "export function syncMindTraits(agent?: string): Promise<MindTraits> {" in CLIENT
    assert "apiFetch<MindTraits>('/api/mind/traits', {" in CLIENT
    persona = SETUP.split("const givePersona = async")[1].split("\n  };\n")[0]
    assert "await syncMindTraits(alias).catch(() => undefined);" in persona
    assert persona.index("buddySoul(persona)") < persona.index("syncMindTraits(alias)")
    assert "mind_traits::sync_from_workspace(&paths.root, alias, ws)" in INSTALL
    assert INSTALL.index("if with_inner_life(&mut cfg)") < INSTALL.index("mind_traits::sync_from_workspace(&paths.root")
    assert "run_install(agents, workspaces)" in INSTALL


def test_the_mind_readme_says_the_same_words():
    text = " ".join(MIND_README.split())
    for vid, (_, mind) in presets().items():
        assert ", ".join(mind) in text, vid
    for phrase in ("brain.innerLife.traitsByAgent.<agent>", "caelza-traits.json", "`brain_identity`", "next start", "POST /api/mind/traits"):
        assert phrase in text, phrase
