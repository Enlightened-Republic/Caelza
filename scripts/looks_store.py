#!/usr/bin/env python3
"""The Ether Hollow clothing store in Caelza's Shop: one command syncs it.

    python3 scripts/looks_store.py sync --town <clothing_items.json> [--v2 <ER-Studio-v2 checkout>] [--v2-url <url>]
    python3 scripts/looks_store.py show                 # the shelf as it stands: item, layer, RC, where the art came from

`sync` reads the town's clothing shelf (Gion's `world/game3d/gion/clothing_items.json`:
every item's id, name, blurb, slot and `price_rc`, plus its pixel rows) and,
when given, ER Studio v2's accessory catalog (a checkout's
`renderer/accessories/` with `CATALOG.json` and one folder per item, or a
running Forge's `/api/v2/accessories?store=1`). It writes:

- `looks/store/ether-hollow.json`: every item as a Caelza piece, its pixels
  placed on the 40 x 44 grid (`looks/parts.py` registers them as parts), the
  town's price and the town's item id;
- the store's packs and parts in `looks/catalog.json`, one pack per item
  (`eh_<item>`), priced `{"rc": price_rc}` and made by `gion`. Everything else in
  the catalog stays as it is; the store's entries are replaced as a block;

then runs `scripts/looks.py export` so the PNGs and the Shop's sheets follow
(`--no-export` skips it). Prices come from the town file at every sync, so
Caelza never sells an item at a price the town does not; v2's own `price_rc`
is only compared (a mismatch is reported, the town wins).

The art: a v2 item's `down` view (identical pixels to the town file's rows
for batch 1), or the town rows when v2 has none, scaled nearest-neighbour onto
Caelza's bust by the slot's fit in `FIT` (see docs/design/looks-store-rc.md for
the table and why). A v2 manifest may carry `"art": {"caelza": "caelza.png"}`,
a 40 x 44 PNG already on Caelza's grid; it is used as drawn, unscaled. Slots
Caelza's head-and-shoulders look has no place for (`feet`, `back`, the hands)
are sold as town-only items: bought and owned the same way, worn in Ether Hollow.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path
from typing import Callable

REPO_ROOT = Path(__file__).resolve().parents[1]
CATALOG = REPO_ROOT / "looks" / "catalog.json"
STORE_DIR = REPO_ROOT / "looks" / "store"
STORE_ID = "ether-hollow"
STORE_FILE = STORE_DIR / f"{STORE_ID}.json"

#: The store as the Shop names it, and where the town sells it.
STORE = {
    "name": "Ether Hollow Clothing Store",
    "maker": "gion",
    "blurb": "Gion's clothes from the Ether Hollow clothing store, one piece at a time, paid in RC from your agent's passport. Own it in town, own it here.",
    # The /api/agent bay the town buys these from (docs/design/looks-store-rc.md "The town side").
    "bay": "bay_gion_clothing",
}

W, H = 40, 44
PACK_PREFIX = "eh_"
#: The town's item ids as /api/agent and the passport bag spell them (api/agent.js ITEM_RE, sync_town.mjs).
TOWN_ITEM = re.compile(r"^[a-z0-9_]{1,40}$")

#: The colours Caelza's renderer swaps (parts.py KEYS) and its outline: a piece must not use them as its own.
RESERVED = {
    (200, 1, 1), (250, 1, 1), (255, 120, 120),
    (1, 200, 1), (1, 250, 1), (120, 255, 120),
    (1, 1, 200), (1, 1, 250), (120, 120, 255),
    (200, 1, 200), (250, 1, 250), (255, 120, 255),
    (1, 250, 250),
    (13, 8, 32),
}

#: v2 slot -> how it lands on Caelza's grid. `layer`: the Caelza layer; `width`: the width it is scaled
#: to ("neck": 8 for a collar-sized piece, 16 for a wrap); `max_h`: the tallest it may be (the width
#: gives way); `top`/`bottom`: the row it starts or ends on. Every piece is centred on the head's and
#: the torso's middle (x 19.5). Grid conventions are parts.py's: head box x 11..28 y 10..27, eyes
#: y 17..20, neck x 16..23 y 28..31, torso x 8..31 from y 32. The widths are Caelza's own pieces':
#: the cap and the beanie are 20 to 22 wide, the torso 24, the glasses 16.
FIT: dict[str, dict] = {
    "head_top": {"layer": "hat", "width": 22, "max_h": 13, "bottom": 12},
    "head_top:hair": {"layer": "hair", "width": 14, "max_h": 12, "bottom": 11},
    "torso_over": {"layer": "outfit", "width": 24, "top": 30},
    "face": {"layer": "accessory", "width": 16, "top": 15},
    "neck": {"layer": "neck", "width": "neck", "top": 28},
}
#: v2 slots with no place on a head-and-shoulders look: sold and owned, worn in town.
TOWN_ONLY = ("feet", "back", "hand_l", "hand_r", "head_back", "fx")
#: Tags that make a head_top item hair rather than a hat.
HAIR_TAGS = {"hair", "mohawk", "wig"}


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:40]


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.strip().lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", h):
        raise ValueError(f"{h!r} is not a #rrggbb colour")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def rgb_hex(c: tuple[int, int, int]) -> str:
    return "#%02x%02x%02x" % c


# ---- art: a grid of colours or None --------------------------------------------------

Grid = list[list["tuple[int, int, int] | None"]]


def grid_from_rows(rows: list[str], palette: list[str]) -> Grid:
    """The town file's art: one letter per pixel (a = palette[0], b = palette[1], ...), '.' clear."""
    colours = [hex_rgb(c) for c in palette]
    width = max((len(r) for r in rows), default=0)
    out: Grid = []
    for r in rows:
        line: list[tuple[int, int, int] | None] = []
        for ch in r.ljust(width, "."):
            if ch == ".":
                line.append(None)
                continue
            i = ord(ch) - ord("a")
            if not 0 <= i < len(colours):
                raise ValueError(f"row {r!r}: {ch!r} is not in the palette")
            line.append(colours[i])
        out.append(line)
    return out


def grid_from_png(data: bytes) -> Grid:
    """A PNG's opaque pixels (alpha >= 128), cropped to what is drawn."""
    from PIL import Image

    im = Image.open(io.BytesIO(data)).convert("RGBA")
    px = im.load()
    full: Grid = [[(px[x, y][0], px[x, y][1], px[x, y][2]) if px[x, y][3] >= 128 else None for x in range(im.width)] for y in range(im.height)]
    return crop(full)


def crop(g: Grid) -> Grid:
    ys = [y for y, row in enumerate(g) if any(c is not None for c in row)]
    if not ys:
        return []
    xs = [x for row in g for x, c in enumerate(row) if c is not None]
    x0, x1 = min(xs), max(xs) + 1
    return [row[x0:x1] for row in g[ys[0] : ys[-1] + 1]]


def size(g: Grid) -> tuple[int, int]:
    return (len(g[0]) if g else 0, len(g))


def scale_to(g: Grid, w: int, h: int) -> Grid:
    """Nearest-neighbour to w x h: destination pixel (x, y) takes source (x * sw // w, y * sh // h)."""
    sw, sh = size(g)
    return [[g[y * sh // h][x * sw // w] for x in range(w)] for y in range(h)]


def fit_for(slot: str, tags: list[str]) -> dict | None:
    if slot == "head_top" and HAIR_TAGS & {t.lower() for t in tags}:
        return FIT["head_top:hair"]
    return FIT.get(slot)


def place(g: Grid, fit: dict) -> tuple[int, int, Grid, str]:
    """(x, y, pixels, how) of the art on Caelza's 40 x 44 grid under the slot's fit."""
    sw, sh = size(g)
    if not sw:
        raise ValueError("the art is empty")
    if fit["width"] == "neck":
        tw = 8 if sw <= 8 else 16
    else:
        tw = fit["width"]
    factor = tw / sw
    th = max(1, int(sh * factor + 0.5))
    if "max_h" in fit and th > fit["max_h"]:
        factor = fit["max_h"] / sh
        th = fit["max_h"]
        tw = max(1, int(sw * factor + 0.5))
    out = g if (tw, th) == (sw, sh) else scale_to(g, tw, th)
    x = 20 - (tw + 1) // 2
    y = fit["bottom"] - th + 1 if "bottom" in fit else fit["top"]
    # Whatever falls off the grid (a torso cropped at the bottom edge, a tall hat at the top) is cut.
    if y < 0:
        out, y = out[-y:], 0
    if y + len(out) > H:
        out = out[: H - y]
    how = "as drawn" if (tw, th) == (sw, sh) else f"{sw}x{sh} -> {tw}x{th}"
    return x, y, out, how


def palette_of(g: Grid) -> tuple[list[str], list[str], list[tuple[str, str]]]:
    """(palette, rows, nudged): the grid as letters over its own palette, in order of first use; a
    colour Caelza's renderer would swap (a key) or reads as its outline is moved one step of blue."""
    colours: list[tuple[int, int, int]] = []
    nudged: list[tuple[str, str]] = []
    remap: dict[tuple[int, int, int], tuple[int, int, int]] = {}
    rows: list[str] = []
    for row in g:
        line = []
        for c in row:
            if c is None:
                line.append(".")
                continue
            if c not in remap:
                d = c
                while d in RESERVED:
                    d = (d[0], d[1], d[2] + 1 if d[2] < 255 else d[2] - 1)
                remap[c] = d
                if d != c:
                    nudged.append((rgb_hex(c), rgb_hex(d)))
            d = remap[c]
            if d not in colours:
                colours.append(d)
            if len(colours) > 26:
                raise ValueError("more than 26 colours in one piece")
            line.append(chr(ord("a") + colours.index(d)))
        rows.append("".join(line))
    return [rgb_hex(c) for c in colours], rows, nudged


# ---- the sources ----------------------------------------------------------------------


def load_town(path: Path) -> list[dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(items, list):
        raise ValueError(f"{path}: no items list")
    out = []
    for it in items:
        if not isinstance(it, dict) or not isinstance(it.get("id"), str):
            raise ValueError(f"{path}: an item without an id")
        price = it.get("price_rc")
        if not isinstance(price, int) or isinstance(price, bool) or price <= 0:
            raise ValueError(f"{path}: {it['id']} has no whole price_rc above 0")
        out.append(it)
    return out


def load_v2_dir(root: Path) -> dict[str, dict]:
    """v2 items by id from a checkout (or its renderer/accessories): the catalog line, the manifest, the art bytes."""
    acc = root / "renderer" / "accessories" if (root / "renderer" / "accessories").is_dir() else root
    cat = acc / "CATALOG.json"
    if not cat.is_file():
        raise ValueError(f"{root}: no renderer/accessories/CATALOG.json")
    out: dict[str, dict] = {}
    for it in json.loads(cat.read_text(encoding="utf-8")).get("items", []):
        d = acc / it["id"]
        man_path = d / "manifest.json"
        manifest = json.loads(man_path.read_text(encoding="utf-8")) if man_path.is_file() else {}
        art = manifest.get("art") or {}
        files = {view: (d / name).read_bytes() for view, name in art.items() if isinstance(name, str) and (d / name).is_file()}
        if "down" not in files and (d / "down.png").is_file():
            files["down"] = (d / "down.png").read_bytes()
        out[it["id"]] = {"slot": it.get("slot") or manifest.get("slot"), "tags": it.get("tags") or manifest.get("tags") or [],
                         "price_rc": it.get("price_rc", manifest.get("price_rc")), "author": manifest.get("author"), "art": files}
    return out


def http_get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "caelza-looks-store"})
    with urllib.request.urlopen(req, timeout=20) as r:  # noqa: S310 (the owner's own Forge)
        return r.read()


def load_v2_api(base: str, fetch: Callable[[str], bytes] = http_get) -> dict[str, dict]:
    """v2 items from a running Forge: GET /api/v2/accessories?store=1, then each item's art URLs."""
    base = base.rstrip("/")
    listing = json.loads(fetch(f"{base}/api/v2/accessories?store=1"))
    out: dict[str, dict] = {}
    for it in listing.get("items", []):
        art = {}
        for view, url in (it.get("art") or {}).items():
            if isinstance(url, str) and url:
                art[view] = fetch(url if re.match(r"^https?://", url) else base + "/" + url.lstrip("/"))
        out[it["id"]] = {"slot": it.get("slot"), "tags": it.get("tags") or [], "price_rc": it.get("priceRc"), "author": None, "art": art}
    return out


# ---- the shelf ------------------------------------------------------------------------


def convert(town: list[dict], v2: dict[str, dict] | None = None) -> tuple[dict, list[str]]:
    """The store file and a report: what was placed where, what did not fit, what disagreed."""
    v2 = v2 or {}
    report: list[str] = []
    items: list[dict] = []
    seen: set[str] = set()
    for it in town:
        tid = it["id"]
        item = slug(tid)
        if not TOWN_ITEM.match(item) or item in seen:
            raise ValueError(f"{tid}: makes the town id {item!r}, which is not unique or not an item id")
        seen.add(item)
        pack = PACK_PREFIX + item
        v = v2.get(tid)
        slot = (v or {}).get("slot") or it.get("slot") or ""
        tags = list(it.get("tags") or (v or {}).get("tags") or [])
        if v and v.get("price_rc") not in (None, it["price_rc"]):
            report.append(f"{tid}: v2 says {v['price_rc']} RC, the town {it['price_rc']} RC; the town's price is the one sold")
        entry = {
            "id": tid, "pack": pack, "name": it.get("name") or tid, "blurb": it.get("blurb") or "", "vibe": it.get("vibe") or "",
            "price_rc": it["price_rc"], "maker": STORE["maker"], "town": {"bay": STORE["bay"], "item": item}, "v2_slot": slot,
        }
        # The art: a Caelza-grid view when v2 drew one, else v2's down view, else the town rows.
        if v and "caelza" in v["art"]:
            g = grid_from_png(v["art"]["caelza"])
            source = "v2:caelza"
        elif v and "down" in v["art"]:
            g = grid_from_png(v["art"]["down"])
            source = "v2:down"
        elif it.get("rows") and it.get("palette"):
            g = crop(grid_from_rows(it["rows"], it["palette"]))
            source = "town:rows"
        else:
            report.append(f"{tid}: no art in v2 or the town file; skipped")
            continue
        entry["art_from"] = source
        fit = fit_for(slot, tags)
        if slot in TOWN_ONLY or fit is None:
            # Worn in town only: the shelf shows the art itself.
            pal, rows, nudged = palette_of(g)
            entry.update({"layer": None, "part": None, "town_only": True, "preview": {"palette": pal, "rows": rows}})
            report.append(f"{tid}: {slot or 'no slot'} has no place on a head-and-shoulders look; sold as town-only")
        else:
            if source == "v2:caelza":
                full = grid_from_png_full(v["art"]["caelza"])
                if size(full) != (W, H):
                    raise ValueError(f"{tid}: caelza.png is {size(full)[0]}x{size(full)[1]}, not {W}x{H}")
                x, y, placed, how = 0, 0, full, "Caelza grid, as drawn"
            else:
                x, y, placed, how = place(g, fit)
            pal, rows, nudged = palette_of(placed)
            entry.update({"layer": fit["layer"], "part": f"{fit['layer']}.{pack}", "x": x, "y": y, "palette": pal, "rows": rows, "fit": how})
        for old, new in nudged:
            report.append(f"{tid}: {old} is a colour Caelza's renderer swaps; drawn as {new}")
        items.append(entry)
    for vid in sorted(set(v2) - {it["id"] for it in town}):
        report.append(f"{vid}: in v2 but not on the town shelf (no price_rc there); not sold")
    store = {
        "_": "Generated by `python3 scripts/looks_store.py sync`; do not hand-edit. The Ether Hollow clothing store's items as Caelza pieces: the town's price, the town's item id, the pixels placed on the 40 x 44 grid (parts.py registers them).",
        "store": STORE_ID,
        **{k: STORE[k] for k in ("name", "maker", "blurb", "bay")},
        "items": items,
    }
    return store, report


def grid_from_png_full(data: bytes) -> Grid:
    from PIL import Image

    im = Image.open(io.BytesIO(data)).convert("RGBA")
    px = im.load()
    return [[(px[x, y][0], px[x, y][1], px[x, y][2]) if px[x, y][3] >= 128 else None for x in range(im.width)] for y in range(im.height)]


def catalog_entries(store: dict) -> tuple[list[dict], list[dict]]:
    """The packs and parts the store adds to looks/catalog.json, in shelf order."""
    packs, parts = [], []
    for it in store["items"]:
        pack = {
            "id": it["pack"], "name": it["name"], "blurb": it["blurb"], "price": {"rc": it["price_rc"]}, "status": "available",
            "unlock": "rc", "maker": it["maker"], "store": store["store"], "town": dict(it["town"]),
        }
        if it.get("town_only"):
            pack["town_only"] = True
        packs.append(pack)
        if it.get("part"):
            parts.append({"id": it["part"], "layer": it["layer"], "name": it["name"], "pack": it["pack"], "slots": []})
    return packs, parts


def merge_catalog(catalog: dict, store: dict) -> dict:
    """The catalog with the store's block replaced: every other pack and part kept, in order."""
    packs, parts = catalog_entries(store)
    ours = {p["id"] for p in packs}
    theirs = {p["id"] for p in catalog["packs"] if p.get("store") == store["store"]} | ours
    # The block goes where the old one was (the first of its packs, the first of its parts), so another
    # store's packs after it (the Cat Crew) stay where they are; a first sync appends it.
    out_packs: list[dict] = []
    placed = False
    for p in catalog["packs"]:
        if p["id"] in theirs:
            if not placed:
                out_packs += packs
                placed = True
            continue
        out_packs.append(p)
    if not placed:
        out_packs += packs
    out_parts: list[dict] = []
    placed = False
    for p in catalog["parts"]:
        if p["pack"] in theirs:
            if not placed:
                out_parts += parts
                placed = True
            continue
        out_parts.append(p)
    if not placed:
        out_parts += parts
    out = dict(catalog)
    stores = dict(catalog.get("stores") or {})
    stores[store["store"]] = {k: store[k] for k in ("name", "maker", "blurb", "bay")}
    out["stores"] = stores
    out["packs"] = out_packs
    out["parts"] = out_parts
    return out


def dump(value: dict) -> str:
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def sync(town_path: Path, v2: dict[str, dict] | None, catalog_path: Path = CATALOG, store_path: Path = STORE_FILE) -> list[str]:
    store, report = convert(load_town(town_path), v2)
    store_path.parent.mkdir(parents=True, exist_ok=True)
    store_path.write_text(dump(store), encoding="utf-8", newline="\n")
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    catalog_path.write_text(dump(merge_catalog(catalog, store)), encoding="utf-8", newline="\n")
    return report


def show(store: dict) -> str:
    lines = [f"{store['name']} (maker {store['maker']}, town bay {store['bay']})"]
    for it in store["items"]:
        where = "town only" if it.get("town_only") else it["layer"]
        lines.append(f"  {it['pack']:<28} {it['price_rc']:>4} RC  {it.get('v2_slot', ''):<10} -> {where:<9} {it['art_from']}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    sp = sub.add_parser("sync", help="rebuild the store's pieces and catalog entries from the town shelf (+ ER Studio v2)")
    sp.add_argument("--town", type=Path, required=True, help="the town's clothing_items.json (prices and ids)")
    sp.add_argument("--v2", type=Path, help="an ER Studio v2 checkout, or its renderer/accessories folder")
    sp.add_argument("--v2-url", help="a running Forge, e.g. http://127.0.0.1:3100 (GET /api/v2/accessories?store=1)")
    sp.add_argument("--no-export", action="store_true", help="skip scripts/looks.py export")
    sub.add_parser("show", help="the shelf as looks/store/ether-hollow.json has it")
    args = ap.parse_args(argv)
    if args.cmd == "show":
        print(show(json.loads(STORE_FILE.read_text(encoding="utf-8"))))
        return 0
    v2 = load_v2_dir(args.v2) if args.v2 else (load_v2_api(args.v2_url) if args.v2_url else None)
    report = sync(args.town, v2)
    for line in report:
        print("note:", line)
    print(show(json.loads(STORE_FILE.read_text(encoding="utf-8"))))
    if not args.no_export:
        return subprocess.call([sys.executable, str(REPO_ROOT / "scripts" / "looks.py"), "export"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
