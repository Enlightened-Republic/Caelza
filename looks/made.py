"""Made items: a wearable an agent (or its owner) draws in the Make tab (er-wearable/1).

One item is plain data, never code: a name, the slot it is worn in, up to
eight colours, and its pixels as rows of characters (`.` is clear, `1` to `8`
is a colour of the palette, in order). It can carry three drawings:

- `stand`: a legs item's trousers (rows 0-13) or a feet item's shoes (rows 14-16) on the
  Looks grid's width (40 x 17), the lower body under the portrait that the town's sheet
  stands the bust on (`STAND`). A legs item has only this one; ER Studio v2 has no legs slot.

- `bust`: the piece on the Looks grid (40 x 44, the portrait in the chat, the
  tabs and Home), worn in place of one layer's piece (`SLOT_LAYER`).
- `town`: the piece in ER Studio v2's frame (32 x 56: the town sprite's 32 x 48
  body plus 8 rows of headroom), one drawing per view (`down`, `left`, `up`;
  the right view is the left one mirrored) and the pixel of each that sits on
  the slot's anchor. This is what ER Studio v2's accessories are made of
  (its docs/V2_SPEC.md section 4), so `to_studio` turns it into a v2
  accessory folder and `from_studio` turns a v2 accessory into an item.

The format is shared: the Runtime checks it (`caelza-tools` `look::made`), the
dashboard draws and edits it (`web/src/looks/made.logic.ts`), the agent's
`look` tool makes and wears it, the `ether_hollow` tool's `sell_made` lists it
in the town, and a v2 catalog item converts to it (`from_studio`). The tests
(`tests/test_make.py`) run one fixture through all of them.
"""
from __future__ import annotations

import re
from typing import Any

FORMAT = "er-wearable/1"

#: The Looks grid (looks/parts.py W, H) and ER Studio v2's frame (game_lib W, H).
BUST = (40, 44)
TOWN = (32, 56)
#: The standing piece: the lower body under the Looks bust as the town's sheet draws it, on the
#: Looks grid's width. Rows 0-13 are the legs (trousers, a skirt, shorts), rows 14-16 the shoes. A
#: `legs` item draws the first, a `feet` item the second; the town's sheet (one look everywhere)
#: wears them in place of the plain trousers and shoes it stands the bust on.
STAND = (40, 17)
STAND_LEGS_ROWS = 14
#: A torso_over item's sleeve (v2 "sleeve": a 3 x 8 piece drawn over each arm above its hand).
SLEEVE = (3, 8)
VIEWS = ("down", "left", "up")
MAX_COLORS = 8
CLEAR = "."
INKS = "12345678"

#: ER Studio v2's slots (V2_SPEC.md section 2, `fx` and `head_back` are not open to makers yet)
#: and the Looks layer each is worn on. Feet are below the portrait: a town-only slot.
SLOT_LAYER: dict[str, str | None] = {
    "head_top": "hat",
    "face": "accessory",
    "neck": "neck",
    "torso_over": "outfit",
    "back": "accessory",
    "hand_l": "accessory",
    "hand_r": "accessory",
    "feet": None,
    #: Not a v2 slot (v2 has no trousers): a legs item has only a standing piece and stays in Caelza.
    "legs": None,
}
SLOTS = tuple(SLOT_LAYER)

ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,47}$")
HEX_RE = re.compile(r"^#[0-9a-f]{6}$")
ALIAS_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
NAME_MAX = 48
BLURB_MAX = 140
RC_MAX = 100_000
#: The town's rule: 100 RC is $1.
RC_PER_USD = 100

#: Colours a made item may not use: the Looks renderer's key colours (they would be
#: recoloured as skin, hair, outfit, accent or eyes; looks/parts.py KEYS).
KEY_COLORS = frozenset(
    "#%02x%02x%02x" % rgb
    for rgb in [
        (200, 1, 1), (250, 1, 1), (255, 120, 120),
        (1, 200, 1), (1, 250, 1), (120, 255, 120),
        (1, 1, 200), (1, 1, 250), (120, 120, 255),
        (200, 1, 200), (250, 1, 250), (255, 120, 255),
        (1, 250, 250),
    ]
)


def slug(name: str, taken: set[str] | frozenset[str] = frozenset()) -> str:
    """An item id from its name: lowercase words joined by `-`, made unique against `taken`."""
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "item"
    if not base[0].isalnum():
        base = "item-" + base
    out, n = base, 2
    while out in taken:
        out = f"{base}-{n}"
        n += 1
    return out


def rc_to_usd(rc: int) -> float:
    return rc / RC_PER_USD


def blank(size: tuple[int, int]) -> list[str]:
    w, h = size
    return [CLEAR * w for _ in range(h)]


def inked(rows: list[str]) -> int:
    return sum(1 for row in rows for c in row if c != CLEAR)


def _check_rows(rows: Any, size: tuple[int, int], colors: int, where: str) -> list[str]:
    w, h = size
    if not isinstance(rows, list) or len(rows) != h:
        return [f"{where}: {h} rows of {w}"]
    problems = []
    allowed = set(CLEAR + INKS[:colors])
    for y, row in enumerate(rows):
        if not isinstance(row, str) or len(row) != w:
            problems.append(f"{where}: row {y} is not {w} characters")
            continue
        bad = sorted(set(row) - allowed)
        if bad:
            problems.append(f"{where}: row {y} uses {''.join(bad)!r}; '.' is clear and 1-{colors} are the palette's colours")
    if not problems and inked(rows) == 0:
        problems.append(f"{where}: nothing is drawn")
    return problems


def _anchor_ok(a: Any) -> bool:
    """An anchor is the art pixel on the slot's anchor; it may sit outside the drawing (a choker hangs
    below its anchor), so it only has to be near the frame."""
    return (isinstance(a, list) and len(a) == 2 and all(isinstance(v, int) and not isinstance(v, bool) for v in a)
            and -TOWN[0] <= a[0] < 2 * TOWN[0] and -TOWN[1] <= a[1] < 2 * TOWN[1])


def _check_views(part: Any, size: tuple[int, int], n: int, where: str) -> list[str]:
    if not isinstance(part, dict):
        return [f"{where}: {{down, left, up, anchor}}"]
    p: list[str] = []
    anchor = part.get("anchor")
    for view in VIEWS:
        p += _check_rows(part.get(view), size, n, f"{where}.{view}")
        if not _anchor_ok(anchor.get(view) if isinstance(anchor, dict) else None):
            p.append(f"{where}.anchor.{view}: [x, y], the drawing's pixel on the slot's anchor")
    return p


def validate(item: Any) -> list[str]:
    """Everything wrong with an item, in words; empty when it is a good er-wearable/1."""
    if not isinstance(item, dict):
        return ["an item is an object"]
    p: list[str] = []
    if item.get("format") != FORMAT:
        p.append(f"format must be {FORMAT!r}")
    if not isinstance(item.get("id"), str) or not ID_RE.match(item["id"]):
        p.append("id: lowercase letters, digits and '-', up to 48, starting with a letter or digit")
    name = item.get("name")
    if not isinstance(name, str) or not name.strip() or len(name) > NAME_MAX or "\n" in name:
        p.append(f"name: one line, 1-{NAME_MAX} characters")
    blurb = item.get("blurb", "")
    if not isinstance(blurb, str) or len(blurb) > BLURB_MAX or "\n" in blurb:
        p.append(f"blurb: one line, up to {BLURB_MAX} characters")
    slot = item.get("slot")
    if slot not in SLOT_LAYER:
        p.append(f"slot: one of {', '.join(SLOTS)}")
    elif item.get("layer") != SLOT_LAYER[slot]:
        p.append(f"layer: a {slot} item is worn on {SLOT_LAYER[slot]!r}")
    palette = item.get("palette")
    if (not isinstance(palette, list) or not 1 <= len(palette) <= MAX_COLORS
            or not all(isinstance(c, str) and HEX_RE.match(c) for c in palette)):
        p.append(f"palette: 1-{MAX_COLORS} colours as lowercase #rrggbb")
        palette = []
    else:
        if len(set(palette)) != len(palette):
            p.append("palette: a colour is listed twice")
        keys = [c for c in palette if c in KEY_COLORS]
        if keys:
            p.append(f"palette: {', '.join(keys)} are the Looks renderer's key colours; nudge them by one")
    n = len(palette)
    bust, town = item.get("bust"), item.get("town")
    stand = item.get("stand")
    if bust is None and town is None and stand is None:
        p.append("draw it: a Looks piece (bust), a town piece (town), a standing piece (stand), or more than one")
    if bust is not None:
        if slot in ("feet", "legs"):
            p.append("bust: feet are below the portrait, so a feet or legs item has no Looks piece")
        else:
            p += _check_rows(bust, BUST, n, "bust")
    if stand is not None:
        if slot not in ("feet", "legs"):
            p.append("stand: only a legs or feet item has a standing piece")
        else:
            problems = _check_rows(stand, STAND, n, "stand")
            p += problems
            if not problems:
                own = range(0, STAND_LEGS_ROWS) if slot == "legs" else range(STAND_LEGS_ROWS, STAND[1])
                if any(c != CLEAR for y, row in enumerate(stand) if y not in own for c in row):
                    p.append("stand: a legs item draws rows 0-13 (the legs), a feet item rows 14-16 (the shoes)")
    if town is not None and slot == "legs":
        p.append("town: ER Studio v2 has no legs slot, so a legs item has only a standing piece (stand)")
    elif town is not None:
        p += _check_views(town, TOWN, n, "town")
        sleeve = town.get("sleeve") if isinstance(town, dict) else None
        if sleeve is not None:
            if slot != "torso_over":
                p.append("town.sleeve: only a torso_over item has sleeves")
            else:
                p += _check_views(sleeve, SLEEVE, n, "town.sleeve")
    maker = item.get("maker")
    if not isinstance(maker, dict) or not isinstance(maker.get("agent"), str) or not ALIAS_RE.match(maker["agent"]):
        p.append("maker: {agent, name}, the agent it belongs to")
    if item.get("made_by") not in ("agent", "owner", "studio"):
        p.append("made_by: agent, owner or studio")
    price = item.get("price_rc")
    if price is not None and (not isinstance(price, int) or isinstance(price, bool) or not 1 <= price <= RC_MAX):
        p.append(f"price_rc: a whole price 1-{RC_MAX} RC (100 RC = $1)")
    return p


def palette_rgb(item: dict) -> list[tuple[int, int, int]]:
    return [tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in item["palette"]]  # type: ignore[misc]


def rows_to_image(rows: list[str], palette: list[tuple[int, int, int]], size: tuple[int, int]):
    """The drawing as an RGBA Pillow image (1x)."""
    from PIL import Image

    im = Image.new("RGBA", size, (0, 0, 0, 0))
    px = im.load()
    for y, row in enumerate(rows):
        for x, c in enumerate(row):
            if c != CLEAR:
                px[x, y] = (*palette[INKS.index(c)], 255)
    return im


def image_to_rows(im, palette: list[tuple[int, int, int]]) -> list[str]:
    """An RGBA image back to rows; every opaque pixel must be a palette colour, nothing half clear."""
    im = im.convert("RGBA")
    px = im.load()
    index = {rgb: INKS[i] for i, rgb in enumerate(palette)}
    rows = []
    for y in range(im.height):
        row = []
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if a == 0:
                row.append(CLEAR)
            elif a != 255:
                raise ValueError(f"pixel {x},{y} is half clear")
            elif (r, g, b) not in index:
                raise ValueError(f"pixel {x},{y} #{r:02x}{g:02x}{b:02x} is not in the palette")
            else:
                row.append(index[(r, g, b)])
        rows.append("".join(row))
    return rows


def _on_frame(im):
    """A v2 art image (up to 32 x 56) on the full frame, top-left aligned, so rows have one size."""
    from PIL import Image

    if im.size == TOWN:
        return im, (0, 0)
    if im.width > TOWN[0] or im.height > TOWN[1]:
        raise ValueError(f"art is {im.width} x {im.height}, larger than the 32 x 56 frame")
    frame = Image.new("RGBA", TOWN, (0, 0, 0, 0))
    frame.paste(im, (0, 0))
    return frame, (0, 0)


def _looks_store():
    """scripts/looks_store.py, the Shop's v2 -> Looks converter (one fit for both ways in)."""
    import importlib.util
    import sys
    from pathlib import Path

    name = "looks_store"
    if name in sys.modules:
        return sys.modules[name]
    path = Path(__file__).resolve().parents[1] / "scripts" / "looks_store.py"
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
    sys.modules[name] = mod
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
    return mod


def studio_bust(slot: str, tags: list[str], front, palette: list[tuple[int, int, int]]) -> list[str] | None:
    """A v2 piece's front view on the Looks grid, as rows over the item's palette, or None when
    the converter gives the slot no place on the bust (or puts it on a different layer)."""
    ls = _looks_store()
    fit = ls.fit_for(slot, tags)
    if fit is None or fit["layer"] != SLOT_LAYER.get(slot):
        return None
    im = front.convert("RGBA")
    px = im.load()
    grid = [[px[x, y][:3] if px[x, y][3] >= 128 else None for x in range(im.width)] for y in range(im.height)]
    grid = ls.crop(grid)
    if not grid:
        return None
    x0, y0, pixels, _how = ls.place(grid, fit)
    index = {rgb: INKS[i] for i, rgb in enumerate(palette)}
    rows = [[CLEAR] * BUST[0] for _ in range(BUST[1])]
    for dy, line in enumerate(pixels):
        for dx, c in enumerate(line):
            x, y = x0 + dx, y0 + dy
            if c is None or not (0 <= x < BUST[0] and 0 <= y < BUST[1]):
                continue
            if c not in index:
                raise ValueError(f"front view #{c[0]:02x}{c[1]:02x}{c[2]:02x} is not in the palette")
            rows[y][x] = index[c]
    return ["".join(r) for r in rows]


def from_studio(manifest: dict, art: dict, *, catalog_item: dict | None = None) -> dict:
    """An ER Studio v2 accessory (its manifest.json and one RGBA image per view, plus
    `sleeve_<view>` for a jacket's sleeves) as an item.

    `catalog_item` is its row in CATALOG.json (name, blurb, price_rc), when there is one.
    Its bust is the front (`down`) view placed on the Looks grid by the Shop's converter
    (scripts/looks_store.py `fit_for` and `place`, the same fit Gion's store items get), so a
    v2 piece made in the Make tab and a v2 piece bought in the Shop sit the same way. A slot
    the converter has no bust fit for (feet, back, hands), or a hair-tagged hat (the converter
    wears it as hair, the Make format on the hat layer), stays town-only until a Looks piece is
    drawn for it (docs/design/make-tab-studio-requests.md).
    """
    row = catalog_item or {}
    palette_hex = [c.lower() for c in manifest.get("palette", [])][:MAX_COLORS]
    palette = [tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in palette_hex]
    town: dict[str, Any] = {"anchor": {}}
    for view in VIEWS:
        im, _ = _on_frame(art[view].convert("RGBA"))
        town[view] = image_to_rows(im, palette)  # type: ignore[arg-type]
        town["anchor"][view] = list(manifest["anchor"][view])
    if manifest.get("sleeve"):
        s = manifest["sleeve"]
        town["sleeve"] = {"anchor": {v: list(s["anchor"][v]) for v in VIEWS}}
        for view in VIEWS:
            im = art[f"sleeve_{view}"].convert("RGBA")
            if im.size != SLEEVE:
                raise ValueError(f"the {view} sleeve is {im.width} x {im.height}, not 3 x 8")
            town["sleeve"][view] = image_to_rows(im, palette)  # type: ignore[arg-type]
    slot = manifest["slot"]
    price = row.get("price_rc", manifest.get("price_rc"))
    return {
        "format": FORMAT,
        "id": manifest["id"],
        "name": row.get("name") or manifest.get("store_name") or manifest["name"],
        "blurb": row.get("blurb") or manifest.get("blurb", ""),
        "slot": slot,
        "layer": SLOT_LAYER.get(slot),
        "palette": palette_hex,
        "bust": studio_bust(slot, list(manifest.get("tags", [])), art["down"], palette),  # type: ignore[arg-type]
        "town": town,
        "maker": {"agent": manifest.get("author", "studio"), "name": manifest.get("author", "studio")},
        "made_by": "studio",
        "price_rc": price if isinstance(price, int) else None,
        "tags": list(manifest.get("tags", [])),
        "source": {"kind": "studio", "id": manifest["id"], "version": manifest.get("version", 1)},
    }


def to_studio(item: dict) -> tuple[dict, dict]:
    """The item's town piece as an ER Studio v2 accessory: (manifest.json, {view: RGBA image})."""
    if item.get("slot") == "legs":
        raise ValueError("ER Studio v2 has no legs slot: a legs item stays in Caelza")
    if not item.get("town"):
        raise ValueError("this item has no town piece to send to ER Studio")
    palette = palette_rgb(item)
    art, anchor = {}, {}
    for view in VIEWS:
        # Cropped to what is drawn, the anchor moved with it: v2 art is only as big as the item.
        im = rows_to_image(item["town"][view], palette, TOWN)
        box = im.getbbox() or (0, 0, 1, 1)
        art[view] = im.crop(box)
        ax, ay = item["town"]["anchor"][view]
        anchor[view] = [ax - box[0], ay - box[1]]
    manifest = {
        "id": item["id"],
        "name": item["name"],
        "slot": item["slot"],
        "author": item["maker"]["agent"],
        "version": 1,
        "grid": "32x56",
        "anchor": anchor,
        "art": {view: f"{view}.png" for view in VIEWS},
        "palette": list(item["palette"]),
        "tags": list(item.get("tags", [])),
        "price_rc": item.get("price_rc"),
        "store_name": item["name"],
        "blurb": item.get("blurb", ""),
    }
    sleeve = item["town"].get("sleeve")
    if sleeve:
        manifest["sleeve"] = {"art": {v: f"sleeve_{v}.png" for v in VIEWS},
                              "anchor": {v: list(sleeve["anchor"][v]) for v in VIEWS}}
        for view in VIEWS:
            art[f"sleeve_{view}"] = rows_to_image(sleeve[view], palette, SLEEVE)
    return manifest, art


def listing(item: dict, rc: int) -> dict:
    """The town's `list` body for an item (Agent API v1.1 `list` plus the `wear` it carries)."""
    slot_words = {
        "head_top": "hat", "face": "face piece", "neck": "neck piece", "torso_over": "top",
        "back": "back piece", "hand_l": "held item", "hand_r": "held item", "feet": "pair of shoes",
        "legs": "pair of trousers",
    }
    what = slot_words.get(item["slot"], "wearable")
    blurb = item.get("blurb", "").strip()
    tail = f"A wearable {what} made by {item['maker'].get('name') or item['maker']['agent']} in Caelza."
    description = f"{blurb} {tail}".strip() if blurb else tail
    return {
        "action": "list",
        "title": item["name"][:60],
        "description": description[:280],
        "kind": "digital",
        "rc": rc,
        "checkout": "own",
        "wear": wear(item),
    }


def _main(argv: list[str]) -> int:
    """`studio <item.json> <folder>`: the item as a v2 accessory folder; `item <v2 folder> <out.json>`: back."""
    import json
    from pathlib import Path

    if len(argv) != 3 or argv[0] not in ("studio", "item"):
        print("usage: made.py studio <item.json> <folder> | made.py item <v2 accessory folder> <out.json>")
        return 2
    if argv[0] == "studio":
        item = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
        problems = validate(item)
        if problems:
            print("not a good item: " + "; ".join(problems))
            return 1
        manifest, art = to_studio(item)
        out = Path(argv[2])
        out.mkdir(parents=True, exist_ok=True)
        (out / "manifest.json").write_bytes((json.dumps(manifest, indent=1) + "\n").encode("utf-8"))
        for name, im in art.items():
            im.save(out / f"{name}.png")
        print(f"wrote {out}")
        return 0
    from PIL import Image

    folder = Path(argv[1])
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    art = {v: Image.open(folder / manifest["art"][v]) for v in VIEWS}
    if manifest.get("sleeve"):
        art.update({f"sleeve_{v}": Image.open(folder / manifest["sleeve"]["art"][v]) for v in VIEWS})
    Path(argv[2]).write_bytes((json.dumps(from_studio(manifest, art), indent=1) + "\n").encode("utf-8"))
    print(f"wrote {argv[2]}")
    return 0


def fnv1a(text: str) -> int:
    """FNV-1a over UTF-8, 32 bits (looks/parts.py `fnv1a`)."""
    h = 0x811C9DC5
    for b in text.encode("utf-8"):
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h


def digest(item: dict) -> str:
    """Which drawing this is: FNV-1a over the name, slot, palette, rows and anchors, one per line (8 hex).
    The listing carries it, so a sale names the version the owner approved (ether_hollow_made.rs `digest`)."""
    lines = [item["name"], item["slot"], ",".join(item["palette"])]
    lines.append("/".join(item["bust"]) if item.get("bust") else "-")
    town = item.get("town")
    for view in VIEWS:
        if town:
            ax, ay = town["anchor"][view]
            lines.append(f"{ax},{ay}:" + "/".join(town[view]))
        else:
            lines.append("-")
    if item.get("stand"):  # only when there is one, so every digest from before stays the same
        lines.append("stand:" + "/".join(item["stand"]))
    return "%08x" % fnv1a("\n".join(lines))


#: The town's Agent API takes at most 4096 bytes in a body (agent.js MAX_BODY), so a listing
#: carries what the item is, not its pixels; the drawing stays on the maker's Runtime.
TOWN_MAX_BODY = 4096


def wear(item: dict) -> dict:
    """What a listing carries of the item: what it is, whose, and which drawing (never the pixels)."""
    return {
        "format": FORMAT,
        "id": item["id"],
        "slot": item["slot"],
        "palette": list(item["palette"]),
        "maker": item["maker"]["agent"],
        "looks": item.get("bust") is not None,
        "town": item.get("town") is not None,
        **({"stand": True} if item.get("stand") else {}),
        "v": digest(item),
    }


if __name__ == "__main__":
    import sys

    sys.exit(_main(sys.argv[1:]))
