#!/usr/bin/env python3
"""The looks: export the pixel parts, draw the shop's sheets, keep it all in step.

    python3 scripts/looks.py export            # parts -> runtime/overlay/web/public/looks/parts, sheets -> .../sheets
    python3 scripts/looks.py check             # the catalog agrees with looks/parts.py and the exported PNGs are current
    python3 scripts/looks.py render <alias> out.png [--frame open] [--scale 8]
    python3 scripts/looks.py lineup out.png    # Cael and a few dealt defaults, side by side
    python3 scripts/looks.py avatar <alias> out.png [--look ~/.caelza/agents/<alias>/look.json] [--size 512]
                                               # the look as a square profile picture, what the customizer's "Save as avatar" downloads

Every part is drawn once in looks/parts.py in the key palette; `export`
writes one PNG per part (three for a face: closed, open, blink) at 1x, which
the dashboard's renderer composes, outlines and recolours. The sheets show
every part of a pack on a base look, for the Shop page and the docs.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "looks"))
import parts as lib  # noqa: E402

CATALOG = REPO_ROOT / "looks" / "catalog.json"
PUBLIC = REPO_ROOT / "runtime" / "overlay" / "web" / "public" / "looks"
PARTS_DIR = PUBLIC / "parts"
SHEETS_DIR = PUBLIC / "sheets"

#: The base every pack sheet dresses: the starter default, in Cael's colours.
SHEET_BASE_PARTS = {
    "backdrop": "backdrop.none",
    "body": "body.sprout",
    "outfit": "outfit.hoodie",
    "hair": "hair.swoop",
    "hat": "hat.none",
    "neck": "neck.none",
    "face": "face.round",
    "accessory": "accessory.none",
}
SHEET_COLORS = {"skin": "#e0a98a", "hair": "#7b6bff", "outfit": "#1a1250", "accent": "#22e6ff", "eyes": "#22e6ff"}


def png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def part_files(pid: str) -> list[tuple[Path, str]]:
    """(path, frame) for every PNG a part exports."""
    layer, name = pid.split(".", 1)
    if layer == "face":
        return [(PARTS_DIR / layer / f"{name}.{frame}.png", frame) for frame in lib.FRAMES]
    return [(PARTS_DIR / layer / f"{name}.png", "closed")]


def expected_files(catalog: dict) -> dict[Path, Image.Image]:
    out: dict[Path, Image.Image] = {}
    for p in catalog["parts"]:
        for path, frame in part_files(p["id"]):
            out[path] = lib.render_part(p["id"], frame)
    return out


def current(path: Path, im: Image.Image) -> bool:
    """The PNG on disk holds exactly these pixels. Pixels, not bytes: zlib builds differ between
    platforms (Pillow's Linux wheels compress with zlib-ng), so the same image encodes differently."""
    if not path.exists():
        return False
    with Image.open(path) as have:
        return have.size == im.size and have.convert("RGBA").tobytes() == im.convert("RGBA").tobytes()


def pack_of(catalog: dict, pack: str) -> dict:
    return next((p for p in catalog["packs"] if p["id"] == pack), {})


def store_tile(catalog: dict, item: dict, scale: int, font) -> Image.Image:
    """A store item's Shop tile: a close-up of the piece on its own, big enough to see what it is, then
    the piece worn on the base look. On the worn view alone a jacket or a sweater is a sliver under a
    head that fills the tile (the head-and-shoulders grid is 40 x 44 and the head is most of it)."""
    cw, ch = lib.W * scale + 8, lib.H * scale + 26
    closeup_h = 112
    im = Image.new("RGBA", (cw, closeup_h + ch), (12, 9, 24, 255))
    d = ImageDraw.Draw(im)
    # The close-up: the piece alone, cropped to its pixels, scaled by whole steps to fill the panel.
    art = lib.render_part(item["id"], "closed")
    box = art.getbbox()
    d.rectangle([2, 2, cw - 3, closeup_h - 3], fill=(26, 21, 48, 255))
    if box:
        art = art.crop(box)
        k = max(1, min((cw - 24) // art.width, (closeup_h - 24) // art.height))
        big = art.resize((art.width * k, art.height * k), Image.NEAREST)
        im.alpha_composite(big, ((cw - big.width) // 2, (closeup_h - big.height) // 2))
    parts = dict(SHEET_BASE_PARTS)
    parts[item["layer"]] = item["id"]
    worn = lib.compose(parts, "closed", SHEET_COLORS).resize((lib.W * scale, lib.H * scale), Image.NEAREST)
    ox, oy = 4, closeup_h + 4
    d.rectangle([ox - 2, oy - 2, ox + lib.W * scale + 1, oy + lib.H * scale + 1], fill=(18, 14, 34, 255))
    im.alpha_composite(worn, (ox, oy))
    d.text((ox, oy + lib.H * scale + 4), item["name"], fill=(168, 168, 192, 255), font=font)
    return im


def sheet(catalog: dict, pack: str, scale: int = 4, cols: int = 6) -> Image.Image:
    """Every part of a pack on the base look, labelled, in the pack's own order. A store's item is one
    piece, so its sheet is one tile; a town-only item's tile is its own art, as big as fits."""
    items = [p for p in catalog["parts"] if p["pack"] == pack]
    if pack_of(catalog, pack).get("store"):
        cols = 1
    try:
        font = ImageFont.load_default(size=12)
    except TypeError:
        font = ImageFont.load_default()
    cw, ch = lib.W * scale + 8, lib.H * scale + 26
    if not items and pack in lib.STORE_PREVIEWS:
        colours, art = lib.STORE_PREVIEWS[pack]
        aw, ah = max(len(r) for r in art), len(art)
        k = max(1, min((lib.W * scale - 16) // aw, (lib.H * scale - 16) // ah))
        im = Image.new("RGBA", (cw, ch), (12, 9, 24, 255))
        d = ImageDraw.Draw(im)
        d.rectangle([2, 2, lib.W * scale + 5, lib.H * scale + 5], fill=(18, 14, 34, 255))
        ox, oy = 4 + (lib.W * scale - aw * k) // 2, 4 + (lib.H * scale - ah * k) // 2
        for y, row in enumerate(art):
            for x, c in enumerate(row):
                if c != ".":
                    rgb = colours[ord(c) - ord("a")]
                    d.rectangle([ox + x * k, oy + y * k, ox + x * k + k - 1, oy + y * k + k - 1], fill=(*rgb, 255))
        d.text((4, lib.H * scale + 8), pack_of(catalog, pack).get("name", pack), fill=(168, 168, 192, 255), font=font)
        return im
    if not items:
        im = Image.new("RGBA", (cols * lib.W * scale, lib.H * scale + 24), (12, 9, 24, 255))
        return im
    if pack_of(catalog, pack).get("store") and len(items) == 1:
        return store_tile(catalog, items[0], scale, font)
    rows = -(-len(items) // cols)
    im = Image.new("RGBA", (cw * cols, ch * rows), (12, 9, 24, 255))
    d = ImageDraw.Draw(im)
    for i, p in enumerate(items):
        parts = dict(SHEET_BASE_PARTS)
        parts[p["layer"]] = p["id"]
        frame = "open" if p["layer"] == "face" else "closed"
        char = lib.compose(parts, frame, SHEET_COLORS).resize((lib.W * scale, lib.H * scale), Image.NEAREST)
        ox, oy = (i % cols) * cw + 4, (i // cols) * ch + 4
        d.rectangle([ox - 2, oy - 2, ox + lib.W * scale + 1, oy + lib.H * scale + 1], fill=(18, 14, 34, 255))
        im.alpha_composite(char, (ox, oy))
        d.text((ox, oy + lib.H * scale + 4), p["name"], fill=(168, 168, 192, 255), font=font)
    return im


def export(catalog: dict) -> int:
    n = 0
    for path, im in expected_files(catalog).items():
        path.parent.mkdir(parents=True, exist_ok=True)
        if not current(path, im):
            path.write_bytes(png_bytes(im))
            n += 1
    SHEETS_DIR.mkdir(parents=True, exist_ok=True)
    for pack in catalog["packs"]:
        im = sheet(catalog, pack["id"])
        path = SHEETS_DIR / f"{pack['id']}.png"
        if not current(path, im):
            path.write_bytes(png_bytes(im))
            n += 1
    return n


def check(catalog: dict) -> list[str]:
    problems: list[str] = []
    ids = {p["id"] for p in catalog["parts"]}
    if ids != set(lib.PARTS):
        problems.append(f"catalog parts and parts.py differ: only in catalog {sorted(ids - set(lib.PARTS))}, only in parts.py {sorted(set(lib.PARTS) - ids)}")
    packs = {p["id"] for p in catalog["packs"]}
    for p in catalog["parts"]:
        lp = lib.PARTS.get(p["id"])
        if lp is None:
            continue
        if p["layer"] != lp.layer or p["name"] != lp.name or p["pack"] != lp.pack or tuple(p["slots"]) != lp.slots:
            problems.append(f"{p['id']}: catalog says {p['layer']}/{p['name']}/{p['pack']}/{p['slots']}, parts.py says {lp.layer}/{lp.name}/{lp.pack}/{list(lp.slots)}")
        if p["pack"] not in packs:
            problems.append(f"{p['id']}: pack {p['pack']!r} is not in the catalog")
    if catalog["layers"] != lib.LAYER_ORDER:
        problems.append("catalog layers are not parts.py's order")
    if catalog["frames"] != list(lib.FRAMES) or catalog["slots"] != list(lib.SLOTS):
        problems.append("catalog frames or slots differ from parts.py")
    for layer in lib.LAYER_ORDER:
        if not any(p["layer"] == layer and p["pack"] == "starter" for p in catalog["parts"]):
            problems.append(f"the starter pack has no {layer} part (every default needs one)")
    for pack in catalog["packs"]:
        # An unlock code is `<PACK>-<ID>-<SIGNATURE>`, so a pack id is one word of lowercase letters, digits and `_`.
        if not re.fullmatch(r"[a-z0-9_]{1,32}", pack["id"]):
            problems.append(f"pack {pack['id']!r}: a pack id is lowercase letters, digits and _ (no hyphen: codes split on it)")
        if pack["status"] not in ("available", "soon"):
            problems.append(f"pack {pack['id']}: status must be available or soon")
        if pack["status"] == "soon" and any(p["pack"] == pack["id"] for p in catalog["parts"]):
            problems.append(f"pack {pack['id']}: a soon pack lists parts")
        has_parts = any(p["pack"] == pack["id"] for p in catalog["parts"])
        if pack["status"] == "available" and pack["id"] != "starter" and not has_parts and not pack.get("town_only"):
            problems.append(f"pack {pack['id']}: an available pack with no parts")
        if pack.get("town_only") and (has_parts or pack["id"] not in lib.STORE_PREVIEWS):
            problems.append(f"pack {pack['id']}: a town-only item has no parts and a store preview")
        if pack["price"] != "free" and "unlock" not in pack:
            problems.append(f"pack {pack['id']}: a priced pack needs an unlock")
        problems += price_problems(catalog, pack)
    for slot in lib.SLOTS:
        for h in catalog["colors"][slot]:
            if len(h) != 7 or not h.startswith("#"):
                problems.append(f"colors.{slot}: {h!r} is not #rrggbb")
    cael = catalog["cael"]
    if cael != {"parts": lib.CAEL_LOOK["parts"], "colors": lib.CAEL_LOOK["colors"]}:
        problems.append("the catalog's cael look differs from parts.py CAEL_LOOK")
    for pid in cael["parts"].values():
        if pid not in ids:
            problems.append(f"cael wears {pid}, which is not in the catalog")
    # Every part renders in every frame, and the key palette is the only recolourable thing in it.
    keys = {rgb for tones in lib.KEYS.values() for rgb in tones.values()}
    fixed = set(lib.FIXED.values())
    for pid in lib.PARTS:
        own = set(lib.PARTS[pid].palette)
        if own & (keys | {lib.FIXED["o"]}):
            problems.append(f"{pid}: a store piece's colours include a key or the outline, which the renderer would change")
        for frame in lib.FRAMES:
            im = lib.render_part(pid, frame)
            for px in im.get_flattened_data() if hasattr(im, 'get_flattened_data') else im.getdata():
                if px[3] and (px[0], px[1], px[2]) not in keys | fixed | own:
                    problems.append(f"{pid} ({frame}) has the colour {px[:3]} which is neither a key nor a fixed colour")
                    break
    expected = expected_files(catalog)
    for path in sorted(PARTS_DIR.rglob("*.png")):
        # A piece that moved layer (the choker, accessory -> neck) leaves its old PNG behind; nothing serves it.
        if path not in expected:
            problems.append(f"orphan {path.relative_to(REPO_ROOT)}: no part exports it any more; delete it")
    for path, im in expected.items():
        if not path.exists():
            problems.append(f"missing {path.relative_to(REPO_ROOT)}: run scripts/looks.py export")
        elif not current(path, im):
            problems.append(f"stale {path.relative_to(REPO_ROOT)}: run scripts/looks.py export")
    for pack in catalog["packs"]:
        if not current(SHEETS_DIR / f"{pack['id']}.png", sheet(catalog, pack["id"])):
            problems.append(f"sheet for {pack['id']} is missing or stale: run scripts/looks.py export")
    return problems


def price_problems(catalog: dict, pack: dict) -> list[str]:
    """A price is "free", `{"usd": n}` (an unlock code), or `{"rc": n}`: Ether Hollow's coin, a store's item
    the agent's resident buys in town (`town.bay`, `town.item`) from its maker. No pack carries both."""
    price, pid = pack["price"], pack["id"]
    if price == "free":
        return []
    if not isinstance(price, dict) or len(price) != 1 or next(iter(price)) not in ("usd", "rc"):
        return [f"pack {pid}: price is \"free\", {{\"usd\": n}} or {{\"rc\": n}}"]
    if "usd" in price:
        return [] if isinstance(price["usd"], (int, float)) and price["usd"] > 0 else [f"pack {pid}: usd must be above 0"]
    out = []
    rc = price["rc"]
    if not isinstance(rc, int) or isinstance(rc, bool) or rc <= 0:
        out.append(f"pack {pid}: rc is a whole number above 0")
    town = pack.get("town") or {}
    if pack.get("unlock") != "rc" or not pack.get("maker") or pack.get("store") not in (catalog.get("stores") or {}):
        out.append(f"pack {pid}: an RC item has unlock \"rc\", a maker and a store in the catalog's stores")
    if not re.fullmatch(r"bay_[a-z0-9_]{1,36}", str(town.get("bay", ""))) or not re.fullmatch(r"[a-z0-9_]{1,40}", str(town.get("item", ""))):
        out.append(f"pack {pid}: town.bay and town.item name where the town sells it")
    elif pid != "eh_" + town["item"]:
        out.append(f"pack {pid}: an Ether Hollow item's pack is eh_<town item> (the gateway reads the item from it)")
    return out


def render_alias(catalog: dict, alias: str, frame: str, scale: int) -> Image.Image:
    look = lib.default_look(alias, catalog)
    return lib.compose(look["parts"], frame, look["colors"]).resize((lib.W * scale, lib.H * scale), Image.NEAREST)


def lineup(catalog: dict, aliases: list[str], scale: int = 6) -> Image.Image:
    im = Image.new("RGBA", (len(aliases) * (lib.W * scale + 12) + 12, lib.H * scale + 40), (5, 3, 16, 255))
    d = ImageDraw.Draw(im)
    try:
        font = ImageFont.load_default(size=14)
    except TypeError:
        font = ImageFont.load_default()
    for i, alias in enumerate(aliases):
        x = 12 + i * (lib.W * scale + 12)
        im.alpha_composite(render_alias(catalog, alias, "closed", scale), (x, 8))
        d.text((x, lib.H * scale + 14), alias, fill=(168, 168, 192, 255), font=font)
    return im


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("export")
    sub.add_parser("check")
    r = sub.add_parser("render")
    r.add_argument("alias")
    r.add_argument("out", type=Path)
    r.add_argument("--frame", default="closed", choices=lib.FRAMES)
    r.add_argument("--scale", type=int, default=8)
    lu = sub.add_parser("lineup")
    lu.add_argument("out", type=Path)
    lu.add_argument("--aliases", default="cael,main,niba,atlas,pixel,juno")
    av = sub.add_parser("avatar", help="the look as a square profile picture (the default dealt from the alias, or a saved look.json)")
    av.add_argument("alias")
    av.add_argument("out", type=Path)
    av.add_argument("--look", type=Path, default=None, help="a saved look.json (~/.caelza/agents/<alias>/look.json)")
    av.add_argument("--size", type=int, default=lib.AVATAR_SIZE)
    args = ap.parse_args(argv)
    catalog = lib.load_catalog(CATALOG)
    if args.cmd == "avatar":
        look = json.loads(args.look.read_text(encoding="utf-8")) if args.look else lib.default_look(args.alias, catalog)
        lib.avatar(look, args.size).save(args.out)
        print(f"wrote {args.out} ({args.size} x {args.size})")
        return 0
    if args.cmd == "export":
        n = export(catalog)
        print(f"exported: {n} file(s) written, {len(lib.PARTS)} parts, {len(catalog['packs'])} sheets")
        return 0
    if args.cmd == "render":
        render_alias(catalog, args.alias, args.frame, args.scale).save(args.out)
        print(f"wrote {args.out}")
        return 0
    if args.cmd == "lineup":
        lineup(catalog, [a.strip() for a in args.aliases.split(",") if a.strip()]).save(args.out)
        print(f"wrote {args.out}")
        return 0
    problems = check(catalog)
    for line in problems:
        print(line, file=sys.stderr)
    if not problems:
        print(f"ok: {len(lib.PARTS)} parts in {len(catalog['packs'])} packs, exports current")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
