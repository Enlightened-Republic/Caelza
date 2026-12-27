#!/usr/bin/env python3
"""The looks: export the pixel parts, draw the shop's sheets, keep it all in step.

    python3 scripts/looks.py export            # parts -> runtime/overlay/web/public/looks/parts, sheets -> .../sheets
    python3 scripts/looks.py check             # the catalog agrees with looks/parts.py and the exported PNGs are current
    python3 scripts/looks.py render <alias> out.png [--frame open] [--scale 8]
    python3 scripts/looks.py lineup out.png    # Cael and a few dealt defaults, side by side
    python3 scripts/looks.py cats out.png      # the Cat Crew: each cat in three fur colours, then mixed looks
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


def sheet_colors(catalog: dict, pack: str) -> dict:
    """The colours a pack's sheet is dressed in: its own `preview` (the Cat Crew's signature colours) or the base's."""
    return {**SHEET_COLORS, **(pack_of(catalog, pack).get("preview") or {})}


def together_parts(catalog: dict, pack: str) -> dict[str, str]:
    """A pack worn whole: the base look with every part of the pack on its layer, the pack's cat head over
    the base body and no hair under its headgear."""
    parts = dict(SHEET_BASE_PARTS)
    parts["hair"] = "hair.none"
    for p in catalog["parts"]:
        if p["pack"] == pack:
            parts[p["layer"]] = p["id"]
    return parts


Tile = tuple[str, dict[str, str], str, dict[str, str]]


def sheet_tiles(catalog: dict, pack: str) -> list[Tile]:
    """(label, parts, frame, colours) for each tile of a pack's sheet. A pack
    sold `together` (a Cat Crew cat) leads with the whole costume on its head, then each piece on that head;
    a bundle (`includes`) shows each pack it holds worn whole; any other pack shows each part on the base."""
    meta = pack_of(catalog, pack)
    if meta.get("includes"):
        return [(pack_of(catalog, inc).get("name", inc), together_parts(catalog, inc), "closed", sheet_colors(catalog, inc)) for inc in meta["includes"]]
    colours = sheet_colors(catalog, pack)
    tiles: list[Tile] = []
    base = dict(SHEET_BASE_PARTS)
    if meta.get("together"):
        tiles.append(("Together", together_parts(catalog, pack), "closed", colours))
        base = together_parts(catalog, pack)
        for layer in lib.LAYER_ORDER:
            if layer not in ("backdrop", "body", "face"):
                base[layer] = SHEET_BASE_PARTS[layer] if layer != "hair" else "hair.none"
    for p in catalog["parts"]:
        if p["pack"] != pack:
            continue
        parts = dict(base)
        parts[p["layer"]] = p["id"]
        tiles.append((p["name"], parts, "open" if p["layer"] == "face" else "closed", colours))
    return tiles


def sheet(catalog: dict, pack: str, scale: int = 4, cols: int = 6) -> Image.Image:
    """Every part of a pack on the base look, labelled, in the pack's own order. A store's item is one
    piece, so its sheet is one tile; a town-only item's tile is its own art, as big as fits. A Cat Crew
    cat (`together`) or the bundle (`includes`) is a small grid of tiles, whole costume first."""
    items = [p for p in catalog["parts"] if p["pack"] == pack]
    meta = pack_of(catalog, pack)
    if meta.get("includes"):
        items = [{"name": inc} for inc in meta["includes"]]
    if meta.get("store"):
        cols = 1
    if meta.get("together") or meta.get("includes"):
        cols = 3 if meta.get("together") else 2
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
    tiles = sheet_tiles(catalog, pack)
    rows = -(-len(tiles) // cols)
    im = Image.new("RGBA", (cw * cols, ch * rows), (12, 9, 24, 255))
    d = ImageDraw.Draw(im)
    for i, (label, parts, frame, colours) in enumerate(tiles):
        char = lib.compose(parts, frame, colours).resize((lib.W * scale, lib.H * scale), Image.NEAREST)
        ox, oy = (i % cols) * cw + 4, (i // cols) * ch + 4
        d.rectangle([ox - 2, oy - 2, ox + lib.W * scale + 1, oy + lib.H * scale + 1], fill=(18, 14, 34, 255))
        im.alpha_composite(char, (ox, oy))
        d.text((ox, oy + lib.H * scale + 4), label, fill=(168, 168, 192, 255), font=font)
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
        if pack["status"] == "available" and pack["id"] != "starter" and not has_parts and not pack.get("town_only") and not pack.get("includes"):
            problems.append(f"pack {pack['id']}: an available pack with no parts")
        problems += bundle_problems(catalog, pack, has_parts)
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


def bundle_problems(catalog: dict, pack: dict, has_parts: bool) -> list[str]:
    """A bundle (`includes`) is an RC pack that holds other RC packs and no parts of its own: owning it
    is owning each of them. It must cost less than they do, or it is no bundle. `preview` is the colours
    a pack's sheet is dressed in."""
    out: list[str] = []
    pid = pack["id"]
    for slot, hexcolour in (pack.get("preview") or {}).items():
        if slot not in lib.SLOTS or not re.fullmatch(r"#[0-9a-fA-F]{6}", str(hexcolour)):
            out.append(f"pack {pid}: preview.{slot} is not a slot colour #rrggbb")
    if pack.get("together") and not has_parts:
        out.append(f"pack {pid}: a together pack has parts to wear together")
    inc = pack.get("includes")
    if inc is None:
        return out
    by_id = {p["id"]: p for p in catalog["packs"]}
    if not isinstance(inc, list) or not inc or len(set(inc)) != len(inc):
        return out + [f"pack {pid}: includes is a list of pack ids, each once"]
    if has_parts:
        out.append(f"pack {pid}: a bundle has no parts of its own (they belong to the packs it includes)")
    total = 0
    for other in inc:
        o = by_id.get(other)
        if o is None or other == pid or o.get("includes"):
            out.append(f"pack {pid}: includes {other!r}, which is not a pack of its own in the catalog")
            continue
        if not isinstance(o["price"], dict) or "rc" not in o["price"] or o.get("store") != pack.get("store"):
            out.append(f"pack {pid}: includes {other}, which is not an RC item of the same store")
            continue
        total += o["price"]["rc"]
    if isinstance(pack["price"], dict) and "rc" in pack["price"] and total and pack["price"]["rc"] >= total:
        out.append(f"pack {pid}: a bundle costs less than the {total} RC of the packs it holds")
    return out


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


#: Three fur colours the Cat Crew contact sheet shows every cat in, and the mixed looks in its last row.
CAT_FURS = ("#3d4160", "#e8963a", "#e8d4b0")
CAT_MIXES: tuple[tuple[str, dict[str, str], dict[str, str]], ...] = (
    ("Chef head, Cowboy hat, Knight armour", {"body": "body.cat_chef", "hat": "hat.cat_cowboy_hat", "outfit": "outfit.cat_knight_armor", "neck": "neck.cat_cowboy_bandana"},
     {"skin": "#8c93a8", "outfit": "#b9c6d6", "accent": "#d83a4a", "eyes": "#ffe600"}),
    ("Knight head, Gamer headset on a Chef jacket", {"body": "body.cat_knight", "hat": "hat.cat_gamer_ears", "accessory": "accessory.cat_gamer_headset", "outfit": "outfit.cat_chef_jacket", "neck": "neck.cat_gamer_pendant"},
     {"skin": "#ff7a1a", "outfit": "#e8e4f0", "accent": "#22e6ff", "eyes": "#39ff14"}),
    ("Gamer head, Chef toque, Cowboy vest, Starter shades", {"body": "body.cat_gamer", "hat": "hat.cat_chef_toque", "outfit": "outfit.cat_cowboy_vest", "neck": "neck.cat_chef_neckerchief", "accessory": "accessory.shades"},
     {"skin": "#e8d4b0", "outfit": "#3b2f5a", "accent": "#ff2d78", "eyes": "#22e6ff"}),
    ("A cat head on the Starter's own clothes", {"body": "body.cat_cowboy", "hat": "hat.beanie", "outfit": "outfit.bomber", "hair": "hair.none"},
     {"skin": "#c98a6a", "outfit": "#1a1250", "accent": "#ffe600", "eyes": "#0a8fb0"}),
)


def cat_contact_sheet(catalog: dict, scale: int = 5) -> Image.Image:
    """The Cat Crew on one sheet: each cat whole in three fur colours (a row each), then mixed looks that
    borrow pieces from other cats and from the Starter, to show the customizing the Shop sells."""
    try:
        font = ImageFont.load_default(size=13)
        big = ImageFont.load_default(size=18)
    except TypeError:
        font = big = ImageFont.load_default()
    cats = [p for p in catalog["packs"] if p.get("together")]
    tw, th = lib.W * scale, lib.H * scale
    pad = 10
    cols = len(cats)
    rows = len(CAT_FURS) + 1
    head = 34
    im = Image.new("RGBA", (cols * (tw + pad) + pad, head + rows * (th + 22 + pad) + pad + 6), (12, 9, 24, 255))
    d = ImageDraw.Draw(im)
    d.text((pad, 8), "Cat Crew: four cats, any fur, any outfit (looks/parts.py, scripts/looks.py cats)", fill=(232, 228, 240, 255), font=big)
    for r, fur in enumerate(CAT_FURS):
        for c, pack in enumerate(cats):
            parts = together_parts(catalog, pack["id"])
            colours = {**sheet_colors(catalog, pack["id"]), "skin": fur}
            x, y = pad + c * (tw + pad), head + r * (th + 22 + pad)
            d.rectangle([x - 2, y - 2, x + tw + 1, y + th + 1], fill=(18, 14, 34, 255))
            im.alpha_composite(lib.compose(parts, "open" if (r + c) % 2 else "closed", colours).resize((tw, th), Image.NEAREST), (x, y))
            d.text((x, y + th + 4), f"{pack['name']} in {fur}", fill=(168, 168, 192, 255), font=font)
    y0 = head + len(CAT_FURS) * (th + 22 + pad)
    for c, (label, pieces, colours) in enumerate(CAT_MIXES[:cols]):
        parts = {**SHEET_BASE_PARTS, "hair": "hair.none", **pieces}
        x, y = pad + c * (tw + pad), y0
        d.rectangle([x - 2, y - 2, x + tw + 1, y + th + 1], fill=(18, 14, 34, 255))
        im.alpha_composite(lib.compose(parts, "closed", {**SHEET_COLORS, **colours}).resize((tw, th), Image.NEAREST), (x, y))
        words = label.split(" ")
        mid = max(1, len(words) // 2)
        d.text((x, y + th + 3), " ".join(words[:mid]), fill=(168, 168, 192, 255), font=font)
        d.text((x, y + th + 3 + 14), " ".join(words[mid:]), fill=(168, 168, 192, 255), font=font)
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
    ca = sub.add_parser("cats", help="the Cat Crew contact sheet: each cat in three fur colours, then mixed looks")
    ca.add_argument("out", type=Path)
    ca.add_argument("--scale", type=int, default=5)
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
    if args.cmd == "cats":
        cat_contact_sheet(catalog, args.scale).save(args.out)
        print(f"wrote {args.out}")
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
