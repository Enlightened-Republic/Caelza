#!/usr/bin/env python3
"""Register `caelza-dark` / `caelza-light` in the dashboard theme registry and
make them the defaults.

    dashboard_theme.py <staged-runtime-tree> <brand/tokens.json>

The upstream dashboard picks its default palette from `web/src/contexts/themes.json`
(`DEFAULT_DARK_THEME` in `colorThemes.ts`), not from the `:root` fallbacks in
`index.css`, so a hex swap alone never changes what users see. This script
builds the two theme entries from brand/tokens.json, inserts them at the top of
the registry (idempotently), widens the `ColorThemeId` union, and points the
defaults at them. All other upstream themes stay selectable.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path


def _rgba(hex_: str, a: float) -> str:
    h = hex_.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return f"rgba({r},{g},{b},{a:g})"


def _hexa(hex_: str, a: float) -> str:
    return f"{hex_}{int(round(a * 255)):02x}"


# Helper text the owner has to read. Dim and faint brand greys stay for large
# type; the dashboard's helper greys are each at least 4.5:1 on every surface.
READABLE = {
    "dark": {"muted": "#c9c2d4", "faint": "#b7afc4"},
    "light": {"muted": "#5c564e", "faint": "#6a635b"},
}


def theme_entries(tokens: dict) -> list[dict]:
    c = tokens["color"]
    light = c["light"]
    dark_c = c.get("dark") or {}
    dark_base = dark_c.get("base", "#26232e")
    dark_surface = dark_c.get("surface", "#322e3d")
    dark_elevated = dark_c.get("elevated", "#3b3648")
    dark_text = dark_c.get("text", "#f1edf6")
    dark_muted = dark_c.get("text_muted", "#c9c2d4")
    dark_primary = dark_c.get("primary", c["primary"])
    dark_primary_light = dark_c.get("primary_light", c["primary_light"])
    dark_primary_rgb = dark_c.get("primary_rgb", c["primary_rgb"])
    dark = {
        "id": "caelza-dark",
        "name": "Caelza Dark",
        "scheme": "dark",
        "preview": [dark_base, dark_primary, c["purple"], dark_muted, dark_text],
        "vars": {
            "--pc-bg-base": dark_base,
            "--color-scheme": "dark",
            "--pc-bg-surface": dark_surface,
            "--pc-bg-elevated": dark_elevated,
            "--pc-bg-input": dark_c.get("input", dark_surface),
            "--pc-bg-sidebar": _hexa(dark_base, 0.95),
            "--pc-bg-code": dark_surface,
            "--pc-border": "rgba(241,237,246,0.10)",
            "--pc-border-strong": "rgba(241,237,246,0.18)",
            "--pc-text-primary": dark_text,
            "--pc-text-secondary": dark_muted,
            "--pc-text-muted": READABLE["dark"]["muted"],
            "--pc-text-faint": READABLE["dark"]["faint"],
            "--pc-scrollbar-thumb": dark_elevated,
            "--pc-scrollbar-track": dark_surface,
            "--pc-scrollbar-thumb-hover": dark_c.get("text_faint", "#8d849c"),
            "--pc-hover": "rgba(241,237,246,0.06)",
            "--pc-hover-strong": "rgba(241,237,246,0.10)",
            "--pc-separator": "rgba(241,237,246,0.08)",
            "--pc-accent": dark_primary,
            "--pc-accent-light": dark_primary_light,
            "--pc-accent-dim": _rgba(dark_primary, 0.3),
            "--pc-accent-glow": _rgba(dark_primary, 0.12),
            "--pc-accent-rgb": dark_primary_rgb.replace(" ", ""),
            "--cz-glow-1": _rgba(dark_primary, 0.10),
            "--cz-glow-2": _rgba(dark_primary, 0.08),
            "--cz-gradient-mark": _gradient([dark_primary, "#e0a23a", "#3d9a5f"]),
            "--cz-pet": dark_c.get("pet", "#3a3428"),
        },
    }
    lt = {
        "id": "caelza-light",
        "name": "Caelza Light",
        "scheme": "light",
        "preview": [light["base"], light["primary"], c["yellow"], light["text_muted"], light["text"]],
        "vars": {
            "--pc-bg-base": light["base"],
            "--color-scheme": "light",
            "--pc-bg-surface": light["surface"],
            "--pc-bg-elevated": light["elevated"],
            "--pc-bg-input": light["input"],
            "--pc-bg-sidebar": _hexa(light["base"], 0.95),
            "--pc-bg-code": light["elevated"],
            "--pc-border": "rgba(28,26,34,0.10)",
            "--pc-border-strong": "rgba(28,26,34,0.18)",
            "--pc-text-primary": light["text"],
            "--pc-text-secondary": light["text_muted"],
            "--pc-text-muted": READABLE["light"]["muted"],
            "--pc-text-faint": READABLE["light"]["faint"],
            "--pc-scrollbar-thumb": "#d9d0c4",
            "--pc-scrollbar-track": light["elevated"],
            "--pc-scrollbar-thumb-hover": light["text_faint"],
            "--pc-hover": "rgba(28,26,34,0.04)",
            "--pc-hover-strong": "rgba(28,26,34,0.07)",
            "--pc-separator": "rgba(28,26,34,0.06)",
            "--pc-accent": light["primary"],
            "--pc-accent-light": light["primary_light"],
            "--pc-accent-dim": _rgba(light["primary"], 0.3),
            "--pc-accent-glow": _rgba(light["primary"], 0.1),
            "--pc-accent-rgb": light["primary_rgb"].replace(" ", ""),
            "--cz-glow-1": _rgba("#e0a23a", 0.08),
            "--cz-glow-2": _rgba(light["primary"], 0.05),
            "--cz-gradient-mark": _gradient([light["primary"], "#e0a23a", "#3d9a5f"]),
            "--cz-pet": c.get("pet", "#fff6e4"),
        },
    }
    return [dark, lt]


def _gradient(stops: list[str]) -> str:
    """`linear-gradient(90deg, a 0%, b 50%, c 100%)` from three stops."""
    a, b, c = stops
    return f"linear-gradient(90deg, {a} 0%, {b} 50%, {c} 100%)"


def patch_registry(themes_path: Path, entries: list[dict]) -> None:
    themes = json.loads(themes_path.read_text(encoding="utf-8"))
    ids = {e["id"] for e in entries}
    themes = entries + [t for t in themes if t.get("id") not in ids]
    body = ",\n".join(json.dumps(t, separators=(",", ":")) for t in themes)
    themes_path.write_text("[\n" + body + "\n]\n", encoding="utf-8")


def patch_color_themes(ts_path: Path, entries: list[dict]) -> None:
    src = ts_path.read_text(encoding="utf-8")
    union = " | ".join(f"'{e['id']}'" for e in entries)
    if "'caelza-dark'" not in src:
        src, n = re.subn(r"(export type ColorThemeId =\n)", rf"\1  | {union}\n", src, count=1)
        if n != 1:
            sys.exit("colorThemes.ts: ColorThemeId union not found; upstream layout changed")
    src, n1 = re.subn(r"export const DEFAULT_DARK_THEME: ColorThemeId = '[^']+';",
                      "export const DEFAULT_DARK_THEME: ColorThemeId = 'caelza-dark';", src)
    src, n2 = re.subn(r"export const DEFAULT_LIGHT_THEME: ColorThemeId = '[^']+';",
                      "export const DEFAULT_LIGHT_THEME: ColorThemeId = 'caelza-light';", src)
    if n1 != 1 or n2 != 1:
        sys.exit("colorThemes.ts: DEFAULT_*_THEME not found; upstream layout changed")
    ts_path.write_text(src, encoding="utf-8")


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    root, tokens_path = Path(sys.argv[1]), Path(sys.argv[2])
    tokens = json.loads(tokens_path.read_text(encoding="utf-8"))
    entries = theme_entries(tokens)
    themes_path = root / "web/src/contexts/themes.json"
    ts_path = root / "web/src/contexts/colorThemes.ts"
    if not themes_path.exists() or not ts_path.exists():
        sys.exit("dashboard theme files not found under the staged tree")
    patch_registry(themes_path, entries)
    patch_color_themes(ts_path, entries)
    print("dashboard: caelza-dark / caelza-light registered and set as defaults")


if __name__ == "__main__":
    main()
