"""The pixel part library behind every agent's look (vision M8).

A look is a 40 x 44 pixel character built from one part per layer:
backdrop, body, outfit, hair, hat, neck, face, accessory. Every part is drawn as
code here (rectangles on the grid), in a *key palette*: the skin, hair,
outfit, accent and eye pixels are written in improbable key colours, and the
renderer (this module for previews and checks, `Look.tsx` on the dashboard)
swaps each key for the owner's chosen colour and its light and dark tones.
So one part drawn once comes in every colour, and a pack is a handful of
functions.

`scripts/looks.py export` writes each part as a PNG under the dashboard's
public files (the browser composes them), draws the shop's preview sheets,
and `check` keeps those in step with this file and the catalog.

Grid conventions (shared with the dashboard's renderer): head box x 11..28,
y 10..27; eyes start at x = 14 and x = 22, y 17..20; mouth y 24..27; body
from y 29; neck x 16..23 y 28..31. Draw order: backdrop, then the silhouette
layers (body, outfit, hair, hat) which get one outline around their union,
then the detail layers (neck, face, accessory) on top, unoutlined. The neck
is its own layer so a choker or a scarf is worn with shades or glasses.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Callable

if TYPE_CHECKING:
    from PIL import Image

W, H = 40, 44
FRAMES = ("closed", "open", "blink")

#: The key colours (what the exported PNGs hold) per recolourable slot and tone.
KEYS: dict[str, dict[str, tuple[int, int, int]]] = {
    "skin": {"d": (200, 1, 1), "m": (250, 1, 1), "l": (255, 120, 120)},
    "hair": {"d": (1, 200, 1), "m": (1, 250, 1), "l": (120, 255, 120)},
    "outfit": {"d": (1, 1, 200), "m": (1, 1, 250), "l": (120, 120, 255)},
    "accent": {"d": (200, 1, 200), "m": (250, 1, 250), "l": (255, 120, 255)},
    "eyes": {"m": (1, 250, 250)},
}

#: Colours that never change: the outline, whites, the mouth, the stars.
FIXED: dict[str, tuple[int, int, int]] = {
    "o": (13, 8, 32),       # outline, near-black tinted to the palette
    "wh": (255, 255, 255),
    "dk": (19, 12, 46),     # pupils, deep shadow
    "mc": (74, 24, 48),     # mouth
    "mg": (255, 61, 242),   # tongue, gems
    "bl": (245, 138, 168),  # blush
    "st": (234, 252, 255),  # star
    "yl": (255, 230, 77),   # sun
    "space": (5, 3, 16),
    "bg2": (12, 9, 24),
    "bg4": (26, 21, 48),
    "navy": (26, 18, 80),
    "nebula": (58, 29, 110),
    "pink": (255, 79, 184),
    "purple": (180, 79, 255),
    "cyan": (34, 230, 255),
}

#: Name -> RGB for the drawing functions: key tones as `skin`, `skin_d`, `skin_l` …
NAMES: dict[str, tuple[int, int, int]] = dict(FIXED)
for _slot, _tones in KEYS.items():
    for _tone, _rgb in _tones.items():
        NAMES[_slot if _tone == "m" else f"{_slot}_{_tone}"] = _rgb

#: Layer order: (layer, stage). The silhouette layers get the outline.
LAYERS: tuple[tuple[str, str], ...] = (
    ("backdrop", "backdrop"),
    ("body", "silhouette"),
    ("outfit", "silhouette"),
    ("hair", "silhouette"),
    ("hat", "silhouette"),
    # Over the collar and any hair that falls past the chin, under the face and the accessory.
    ("neck", "detail"),
    ("face", "detail"),
    ("accessory", "detail"),
)
LAYER_ORDER = [layer for layer, _ in LAYERS]
#: The layers a default is dealt over, in the order the deal was first made: the neck came later and
#: is bare in every default, so adding it changed no agent's face.
DEALT = ("backdrop", "body", "outfit", "hair", "hat", "face", "accessory")
#: What a look saved before the neck layer wears there.
NECK_NONE = "neck.none"
SLOTS = ("skin", "hair", "outfit", "accent", "eyes")


def _image():
    """Pillow, imported when something is drawn: the catalog, the defaults and the maths need none of it."""
    from PIL import Image

    return Image


class Canvas:
    def __init__(self) -> None:
        self.im = _image().new("RGBA", (W, H), (0, 0, 0, 0))
        self.px = self.im.load()

    def p(self, x: int, y: int, c: str | tuple[int, int, int]) -> None:
        if 0 <= x < W and 0 <= y < H:
            rgb = NAMES[c] if isinstance(c, str) else c
            self.px[x, y] = (*rgb, 255)

    def r(self, x: int, y: int, w: int, h: int, c: str | tuple[int, int, int]) -> None:
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                self.p(xx, yy, c)

    def clear(self, x: int, y: int, w: int = 1, h: int = 1) -> None:
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                if 0 <= xx < W and 0 <= yy < H:
                    self.px[xx, yy] = (0, 0, 0, 0)

    def fill(self, c: str) -> None:
        self.r(0, 0, W, H, c)

    def paste(self, other: "Canvas") -> None:
        self.im.alpha_composite(other.im)
        self.px = self.im.load()


# ---------------------------------------------------------------------------
# The part registry

Draw = Callable[[Canvas, str], None]


@dataclass
class Part:
    id: str
    layer: str
    name: str
    pack: str
    draw: Draw
    #: Which slots the part recolours (for the customizer's colour rows).
    slots: tuple[str, ...] = field(default_factory=tuple)
    #: A store piece's own colours (looks/store/*.json): drawn as they are, never recoloured.
    palette: tuple[tuple[int, int, int], ...] = field(default_factory=tuple)


PARTS: dict[str, Part] = {}


def part(pid: str, name: str, pack: str, slots: tuple[str, ...] = ()) -> Callable[[Draw], Draw]:
    layer = pid.split(".", 1)[0]
    if layer not in LAYER_ORDER:
        raise ValueError(f"{pid}: unknown layer {layer!r}")

    def register(fn: Draw) -> Draw:
        if pid in PARTS:
            raise ValueError(f"{pid} registered twice")
        PARTS[pid] = Part(pid, layer, name, pack, fn, slots)
        return fn

    return register


def nothing(_c: Canvas, _frame: str) -> None:
    return None


# ---- backdrops ---------------------------------------------------------------

part("backdrop.none", "Plain", "starter")(nothing)


@part("backdrop.space", "Space", "starter")
def _backdrop_space(c: Canvas, _f: str) -> None:
    c.fill("space")
    for x, y in ((3, 4), (9, 12), (34, 3), (37, 15), (2, 30), (36, 36), (30, 24), (6, 40), (20, 2), (26, 9)):
        c.p(x, y, "st")
    for x, y in ((14, 6), (33, 30), (5, 20)):
        c.p(x, y, "cyan")
    c.p(31, 8, "purple")
    c.p(8, 34, "pink")


@part("backdrop.grid", "Grid", "starter")
def _backdrop_grid(c: Canvas, _f: str) -> None:
    c.fill("bg2")
    for x in range(3, W, 8):
        c.r(x, 0, 1, H, "bg4")
    for y in range(3, H, 8):
        c.r(0, y, W, 1, "bg4")


@part("backdrop.sunset", "Sunset", "starter")
def _backdrop_sunset(c: Canvas, _f: str) -> None:
    c.r(0, 0, W, 16, "navy")
    c.r(0, 16, W, 14, "purple")
    c.r(0, 30, W, 14, "pink")
    # The sun, low on the right.
    c.r(24, 10, 8, 2, "yl")
    c.r(23, 12, 10, 6, "yl")
    c.r(24, 18, 8, 2, "yl")
    c.r(22, 14, 12, 2, "yl")


@part("backdrop.nebula", "Nebula", "cosmic")
def _backdrop_nebula(c: Canvas, _f: str) -> None:
    c.fill("space")
    for x, y, w, h in ((0, 0, 14, 9), (3, 9, 6, 5), (28, 32, 12, 12), (24, 38, 5, 6), (31, 27, 6, 5)):
        c.r(x, y, w, h, "nebula")
    for x, y in ((2, 3), (8, 6), (11, 11), (33, 35), (37, 40), (29, 30)):
        c.p(x, y, "purple")
    for x, y in ((5, 14), (34, 5), (37, 18), (2, 36), (20, 1), (38, 26), (7, 42)):
        c.p(x, y, "st")
    for x, y in ((9, 2), (31, 12), (36, 31)):
        c.p(x, y, "cyan")


@part("backdrop.crt", "CRT", "arcade")
def _backdrop_crt(c: Canvas, _f: str) -> None:
    # A dark screen with scanlines, a row of invaders along the top, a shot and a coin.
    c.fill("bg2")
    for y in range(1, H, 3):
        c.r(0, y, W, 1, "bg4")
    for x in (1, 11, 22, 33):
        c.p(x + 1, 1, "purple")
        c.p(x + 3, 1, "purple")
        c.r(x, 2, 5, 1, "purple")
        for dx in (0, 2, 4):
            c.p(x + dx, 3, "purple")
    c.r(36, 24, 1, 3, "pink")
    c.r(3, 27, 2, 4, "yl")
    c.r(2, 28, 4, 2, "yl")
    c.p(3, 28, "st")


# ---- bodies -----------------------------------------------------------------

def _torso(c: Canvas) -> None:
    c.r(8, 32, 24, 12, "skin_d")


@part("body.sprout", "Sprout", "starter", ("skin",))
def _body_sprout(c: Canvas, _f: str) -> None:
    c.r(11, 10, 18, 18, "skin")
    c.r(13, 28, 14, 1, "skin")
    c.r(10, 18, 1, 4, "skin")
    c.r(29, 18, 1, 4, "skin")
    c.r(11, 26, 18, 2, "skin_d")
    c.r(13, 28, 14, 1, "skin_d")
    c.r(16, 29, 8, 3, "skin_d")
    _torso(c)


@part("body.bot", "Bot", "starter", ("skin",))
def _body_bot(c: Canvas, _f: str) -> None:
    c.r(11, 10, 18, 18, "skin")
    for x, y in ((11, 10), (28, 10), (11, 27), (28, 27)):
        c.clear(x, y)
    c.r(15, 8, 10, 2, "skin_d")
    c.r(9, 16, 2, 4, "skin_d")
    c.r(29, 16, 2, 4, "skin_d")
    c.r(12, 25, 16, 2, "skin_d")
    c.r(16, 28, 8, 4, "skin_d")
    c.r(18, 31, 4, 1, "skin_l")
    _torso(c)


@part("body.orb", "Orb", "cosmic", ("skin",))
def _body_orb(c: Canvas, _f: str) -> None:
    # A rounder head: the corners chamfered two deep.
    c.r(11, 10, 18, 18, "skin")
    for x, y in ((11, 10), (12, 10), (11, 11), (27, 10), (28, 10), (28, 11), (11, 27), (11, 26), (12, 27), (28, 27), (28, 26), (27, 27)):
        c.clear(x, y)
    c.r(13, 12, 3, 1, "skin_l")
    c.r(12, 13, 1, 2, "skin_l")
    c.r(13, 26, 14, 1, "skin_d")
    c.r(16, 28, 8, 4, "skin_d")
    _torso(c)


# ---- outfits ----------------------------------------------------------------

@part("outfit.hoodie", "Hoodie", "starter", ("outfit", "accent"))
def _outfit_hoodie(c: Canvas, _f: str) -> None:
    c.r(5, 35, 30, 9, "outfit")
    c.r(7, 32, 26, 3, "outfit")
    c.r(12, 31, 16, 3, "outfit_d")
    c.r(16, 34, 1, 6, "accent")
    c.r(23, 34, 1, 6, "accent")
    c.r(6, 35, 1, 9, "outfit_l")


@part("outfit.tee", "Tee", "starter", ("outfit", "accent", "skin"))
def _outfit_tee(c: Canvas, _f: str) -> None:
    c.r(6, 33, 28, 11, "outfit")
    c.r(5, 38, 2, 6, "skin")
    c.r(33, 38, 2, 6, "skin")
    c.r(15, 32, 10, 2, "outfit_d")
    c.r(12, 38, 16, 1, "accent")
    c.r(7, 33, 1, 5, "outfit_l")


@part("outfit.jacket", "Jacket", "starter", ("outfit", "accent"))
def _outfit_jacket(c: Canvas, _f: str) -> None:
    c.r(5, 33, 30, 11, "outfit")
    c.r(17, 33, 6, 11, "dk")
    c.r(19, 34, 2, 10, "accent")
    c.r(14, 32, 3, 6, "outfit_l")
    c.r(23, 32, 3, 6, "outfit_l")
    c.r(8, 39, 4, 3, "outfit_d")
    c.r(28, 39, 4, 3, "outfit_d")


@part("outfit.cloak", "Cloak", "starter", ("outfit", "accent"))
def _outfit_cloak(c: Canvas, _f: str) -> None:
    c.r(4, 33, 32, 11, "outfit")
    c.r(13, 34, 14, 10, "outfit_d")
    c.r(18, 32, 4, 2, "accent")
    c.r(10, 36, 1, 8, "outfit_d")
    c.r(29, 36, 1, 8, "outfit_d")
    c.r(5, 33, 1, 11, "outfit_l")


@part("outfit.constellation", "Constellation hoodie", "cosmic", ("outfit", "accent"))
def _outfit_constellation(c: Canvas, _f: str) -> None:
    _outfit_hoodie(c, _f)
    # Caelum as a bolt on the chest pocket side, the brand's own figure.
    for x, y in ((27, 36), (26, 37), (26, 38), (28, 38), (27, 39), (27, 40)):
        c.p(x, y, "accent_l")
    for x, y in ((27, 36), (26, 38), (27, 40)):
        c.p(x, y, "st")
    c.p(10, 37, "st")
    c.p(12, 40, "st")


@part("outfit.bomber", "Bomber", "arcade", ("outfit", "accent"))
def _outfit_bomber(c: Canvas, _f: str) -> None:
    c.r(5, 33, 30, 11, "outfit")
    # The ribbed collar and hem in the accent, the zip down the middle, a patch on the chest.
    c.r(12, 31, 16, 2, "accent_d")
    c.r(13, 32, 14, 1, "accent")
    c.r(19, 33, 2, 11, "outfit_d")
    c.r(5, 42, 30, 2, "accent_d")
    c.r(5, 36, 3, 6, "outfit_l")
    c.r(32, 36, 3, 6, "outfit_l")
    c.r(25, 36, 4, 3, "accent_l")
    c.p(26, 37, "accent")


# ---- hair --------------------------------------------------------------------

part("hair.none", "None", "starter")(nothing)


@part("hair.swoop", "Swoop", "starter", ("hair",))
def _hair_swoop(c: Canvas, _f: str) -> None:
    c.r(10, 7, 20, 6, "hair")
    c.r(12, 4, 4, 3, "hair")
    c.r(18, 2, 5, 5, "hair")
    c.r(25, 4, 4, 3, "hair")
    c.r(10, 13, 2, 7, "hair")
    c.r(28, 13, 2, 7, "hair")
    c.r(12, 13, 5, 1, "hair")
    c.r(23, 13, 5, 1, "hair")
    c.r(20, 6, 2, 7, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")


@part("hair.bob", "Bob", "starter", ("hair",))
def _hair_bob(c: Canvas, _f: str) -> None:
    c.r(10, 6, 20, 7, "hair")
    c.r(9, 12, 3, 12, "hair")
    c.r(28, 12, 3, 12, "hair")
    c.r(11, 13, 8, 2, "hair")
    c.r(21, 13, 7, 1, "hair")
    c.r(13, 8, 4, 1, "hair_l")
    c.r(9, 22, 3, 2, "hair_d")
    c.r(28, 22, 3, 2, "hair_d")


@part("hair.buns", "Buns", "starter", ("hair", "accent"))
def _hair_buns(c: Canvas, _f: str) -> None:
    c.r(11, 7, 18, 6, "hair")
    c.r(5, 5, 6, 6, "hair")
    c.r(29, 5, 6, 6, "hair")
    c.r(7, 7, 2, 2, "hair_d")
    c.r(31, 7, 2, 2, "hair_d")
    c.r(6, 10, 4, 1, "accent")
    c.r(30, 10, 4, 1, "accent")
    c.r(12, 13, 6, 1, "hair")
    c.r(22, 13, 6, 1, "hair")
    c.r(10, 12, 2, 5, "hair")
    c.r(28, 12, 2, 5, "hair")
    c.r(14, 8, 3, 1, "hair_l")


@part("hair.spikes", "Spikes", "starter", ("hair",))
def _hair_spikes(c: Canvas, _f: str) -> None:
    c.r(10, 8, 20, 5, "hair")
    for x, y, h in ((9, 4, 5), (14, 2, 7), (19, 1, 8), (24, 2, 7), (29, 4, 5)):
        c.r(x, y, 3, h, "hair")
        c.p(x + 1, y, "hair_l")
    c.r(10, 13, 2, 5, "hair")
    c.r(28, 13, 2, 5, "hair")
    c.r(10, 12, 20, 1, "hair_d")


@part("hair.long", "Long", "starter", ("hair",))
def _hair_long(c: Canvas, _f: str) -> None:
    c.r(10, 6, 20, 7, "hair")
    c.r(8, 12, 3, 20, "hair")
    c.r(29, 12, 3, 20, "hair")
    c.r(10, 22, 1, 10, "hair_d")
    c.r(29, 22, 1, 10, "hair_d")
    c.r(12, 13, 7, 1, "hair")
    c.r(21, 13, 7, 1, "hair")
    c.r(14, 8, 2, 2, "hair_l")
    c.r(8, 30, 3, 2, "hair_d")
    c.r(29, 30, 3, 2, "hair_d")


@part("hair.nebula", "Nebula", "cosmic", ("hair",))
def _hair_nebula(c: Canvas, _f: str) -> None:
    c.r(10, 6, 20, 7, "hair")
    c.r(8, 4, 6, 5, "hair")
    c.r(26, 4, 6, 5, "hair")
    c.r(16, 2, 8, 5, "hair")
    c.r(10, 13, 2, 8, "hair")
    c.r(28, 13, 2, 8, "hair")
    c.r(12, 13, 5, 1, "hair")
    c.r(23, 13, 5, 1, "hair")
    c.r(18, 4, 1, 7, "hair_l")
    c.r(24, 8, 1, 3, "hair_l")
    for x, y in ((13, 6), (22, 4), (27, 8), (11, 10), (29, 15)):
        c.p(x, y, "st")
    c.r(10, 12, 20, 1, "hair_d")


@part("hair.mohawk", "Mohawk", "arcade", ("hair",))
def _hair_mohawk(c: Canvas, _f: str) -> None:
    # Shaved sides, dark; a tall crest down the middle with a lit edge.
    c.r(11, 9, 18, 4, "hair_d")
    c.r(10, 12, 2, 4, "hair_d")
    c.r(28, 12, 2, 4, "hair_d")
    c.r(17, 0, 6, 13, "hair")
    c.r(18, 1, 1, 10, "hair_l")
    for y in (0, 4, 8):
        c.p(16, y + 1, "hair")
        c.p(23, y + 3, "hair")


# ---- hats -------------------------------------------------------------------

part("hat.none", "None", "starter")(nothing)


@part("hat.beanie", "Beanie", "starter", ("accent",))
def _hat_beanie(c: Canvas, _f: str) -> None:
    c.r(9, 5, 22, 9, "accent")
    c.r(9, 12, 22, 2, "accent_d")
    c.r(18, 2, 4, 3, "accent_l")
    c.r(12, 7, 2, 4, "accent_l")


@part("hat.cap", "Cap", "starter", ("accent",))
def _hat_cap(c: Canvas, _f: str) -> None:
    c.r(10, 6, 20, 7, "accent")
    c.r(4, 12, 18, 2, "accent_d")
    c.r(19, 5, 2, 1, "accent_l")
    c.r(12, 8, 3, 1, "accent_l")
    c.r(10, 12, 20, 1, "accent_d")


@part("hat.halo", "Halo", "starter", ("accent",))
def _hat_halo(c: Canvas, _f: str) -> None:
    c.r(14, 2, 12, 1, "accent_l")
    c.r(12, 3, 2, 2, "accent_l")
    c.r(26, 3, 2, 2, "accent_l")
    c.r(14, 5, 12, 1, "accent_l")
    c.p(17, 2, "st")
    c.p(23, 5, "st")


@part("hat.crown", "Crown", "cosmic", ("accent",))
def _hat_crown(c: Canvas, _f: str) -> None:
    c.r(12, 5, 16, 4, "accent")
    c.r(12, 2, 2, 3, "accent")
    c.r(18, 1, 4, 4, "accent")
    c.r(26, 2, 2, 3, "accent")
    c.p(13, 6, "mg")
    c.r(19, 6, 2, 1, "mg")
    c.p(26, 6, "mg")
    c.r(12, 8, 16, 1, "accent_d")


@part("hat.snapback", "Backwards cap", "arcade", ("accent",))
def _hat_snapback(c: Canvas, _f: str) -> None:
    # The starter cap turned round: the brim sticks out behind, to the right.
    c.r(10, 6, 20, 7, "accent")
    c.r(27, 11, 9, 2, "accent_d")
    c.r(12, 8, 3, 1, "accent_l")
    c.r(19, 5, 2, 1, "accent_l")
    c.r(10, 12, 20, 1, "accent_d")
    c.r(14, 8, 3, 3, "wh")
    c.p(15, 9, "accent_d")


# ---- faces (frame-aware) ------------------------------------------------------

def _brows(c: Canvas, style: str) -> None:
    if style == "up":
        c.r(14, 14, 4, 1, "o")
        c.r(22, 14, 4, 1, "o")
    else:
        c.r(14, 15, 4, 1, "o")
        c.r(22, 15, 4, 1, "o")


def _nose(c: Canvas) -> None:
    c.r(19, 21, 2, 1, "skin_d")


def _mouth(c: Canvas, kind: str) -> None:
    if kind == "closed":
        c.r(18, 24, 4, 1, "mc")
    elif kind == "open":
        c.r(18, 24, 4, 3, "mc")
        c.r(19, 26, 2, 1, "mg")
    elif kind == "smile":
        for x, y in ((17, 23), (18, 24), (22, 23), (21, 24)):
            c.p(x, y, "mc")
        c.r(19, 25, 2, 1, "mc")
    elif kind == "big":
        c.r(17, 24, 6, 1, "mc")
        c.r(18, 25, 4, 2, "mc")
        c.r(19, 26, 2, 1, "mg")
    elif kind == "smirk":
        c.r(18, 25, 3, 1, "mc")
        c.p(21, 24, "mc")
        c.p(22, 23, "mc")


def _blink(c: Canvas, x: int) -> None:
    c.r(x, 19, 4, 1, "o")


def _face(eyes: Callable[[Canvas, int], None], brows: str = "n", closed: str = "closed", opened: str = "open",
          blink_eyes: Callable[[Canvas, int], None] = _blink) -> Draw:
    def draw(c: Canvas, frame: str) -> None:
        _nose(c)
        _brows(c, brows)
        for x in (14, 22):
            (blink_eyes if frame == "blink" else eyes)(c, x)
        _mouth(c, opened if frame == "open" else closed)

    return draw


def _eye_round(c: Canvas, x: int) -> None:
    c.r(x, 17, 4, 4, "wh")
    c.r(x + 1, 17, 2, 4, "eyes")
    c.r(x + 1, 18, 2, 2, "dk")
    c.p(x + 1, 18, "wh")


def _eye_half(c: Canvas, x: int) -> None:
    c.r(x, 19, 4, 2, "wh")
    c.r(x + 1, 19, 2, 2, "eyes")
    c.r(x + 1, 20, 2, 1, "dk")
    c.r(x, 18, 4, 1, "o")


def _eye_star(c: Canvas, x: int) -> None:
    c.r(x + 1, 16, 2, 5, "eyes")
    c.r(x, 17, 4, 3, "eyes")
    c.r(x + 1, 18, 2, 1, "wh")


def _eye_galaxy(c: Canvas, x: int) -> None:
    c.r(x, 16, 4, 5, "dk")
    c.p(x + 1, 17, "wh")
    c.p(x + 2, 19, "eyes")
    c.p(x + 3, 17, "mg")
    c.p(x, 19, "mg")
    c.p(x + 2, 20, "wh")


def _eye_happy(c: Canvas, x: int) -> None:
    for x2, y in ((x, 19), (x + 1, 18), (x + 2, 18), (x + 3, 19)):
        c.p(x2, y, "o")


def _eye_swirl(c: Canvas, x: int) -> None:
    c.r(x, 17, 4, 4, "eyes")
    c.r(x + 1, 18, 2, 2, "dk")
    c.p(x + 1, 18, "eyes")
    c.p(x + 2, 19, "eyes")


def _eye_dot(c: Canvas, x: int) -> None:
    c.r(x + 1, 17, 2, 4, "dk")
    c.p(x + 1, 17, "eyes")


def _eye_pixel(c: Canvas, x: int) -> None:
    # A sprite's eye: a dark square with a lit square inside.
    c.r(x, 17, 4, 4, "dk")
    c.r(x + 1, 18, 2, 2, "eyes")


part("face.round", "Round", "starter", ("eyes",))(_face(_eye_round))
part("face.half", "Half-lidded", "starter", ("eyes",))(_face(_eye_half, closed="smirk"))
part("face.star", "Starry", "starter", ("eyes",))(_face(_eye_star, brows="up"))
part("face.happy", "Happy", "starter", ())(_face(_eye_happy, closed="smile", opened="big", blink_eyes=_eye_happy))
part("face.dot", "Dot", "starter", ("eyes",))(_face(_eye_dot))
part("face.galaxy", "Galaxy", "cosmic", ("eyes",))(_face(_eye_galaxy, brows="up"))
part("face.swirl", "Swirl", "cosmic", ("eyes",))(_face(_eye_swirl, closed="smile", opened="big"))
part("face.pixel", "Pixel", "arcade", ("eyes",))(_face(_eye_pixel, brows="up"))


# ---- accessories ---------------------------------------------------------------

part("accessory.none", "None", "starter")(nothing)
part("neck.none", "None", "starter")(nothing)


@part("accessory.glasses", "Glasses", "starter", ("accent",))
def _accessory_glasses(c: Canvas, _f: str) -> None:
    for x in (13, 21):
        c.r(x, 16, 6, 1, "accent_d")
        c.r(x, 21, 6, 1, "accent_d")
        c.r(x, 16, 1, 6, "accent_d")
        c.r(x + 5, 16, 1, 6, "accent_d")
    c.r(19, 18, 2, 1, "accent_d")
    c.r(10, 17, 3, 1, "accent_d")
    c.r(27, 17, 3, 1, "accent_d")


@part("accessory.visor", "Visor", "starter", ("accent",))
def _accessory_visor(c: Canvas, _f: str) -> None:
    c.r(12, 16, 16, 5, "accent")
    c.r(13, 17, 6, 1, "accent_l")
    c.r(10, 17, 2, 3, "accent_d")
    c.r(28, 17, 2, 3, "accent_d")


@part("accessory.headphones", "Headphones", "starter", ("accent",))
def _accessory_headphones(c: Canvas, _f: str) -> None:
    c.r(10, 6, 20, 1, "accent_d")
    c.r(9, 7, 1, 8, "accent_d")
    c.r(30, 7, 1, 8, "accent_d")
    c.r(8, 15, 3, 6, "accent")
    c.r(29, 15, 3, 6, "accent")
    c.r(9, 17, 1, 2, "accent_l")
    c.r(30, 17, 1, 2, "accent_l")


@part("accessory.blush", "Blush", "starter", ())
def _accessory_blush(c: Canvas, _f: str) -> None:
    c.r(12, 22, 2, 1, "bl")
    c.r(26, 22, 2, 1, "bl")


@part("accessory.antenna", "Antenna", "cosmic", ("accent",))
def _accessory_antenna(c: Canvas, _f: str) -> None:
    c.r(19, 3, 2, 6, "accent_d")
    c.r(18, 1, 4, 2, "accent_l")
    c.r(19, 0, 2, 1, "st")


@part("accessory.shades", "Shades", "arcade", ("accent",))
def _accessory_shades(c: Canvas, _f: str) -> None:
    c.r(12, 16, 16, 1, "accent_d")
    c.r(13, 17, 6, 4, "dk")
    c.r(21, 17, 6, 4, "dk")
    c.r(19, 18, 2, 1, "accent_d")
    c.r(10, 17, 3, 1, "accent_d")
    c.r(27, 17, 3, 1, "accent_d")
    c.p(14, 18, "wh")
    c.p(22, 18, "wh")


@part("accessory.coin", "Coin", "arcade", ())
def _accessory_coin(c: Canvas, _f: str) -> None:
    # A coin floating beside the head, the way they do.
    c.r(33, 14, 2, 4, "yl")
    c.r(32, 15, 4, 2, "yl")
    c.p(33, 15, "st")


# ---- the Cat Crew: Gion's four cats, drawn for the grid -------------------------------
# Gamer Cat, Knight Cat, Cowboy Cat and Chef Cat (Gion's PNGTubers), redrawn as look
# pieces instead of flat pictures, so an owner dresses them, mixes them and recolours
# them. Each cat is a pack (`eh_cat_<name>`, sold in RC by the Cat Crew shelf): a cat head
# on the body layer (the fur is the `skin` key, so any fur colour; the ears, muzzle and
# whisker marks are its tones) and that cat's costume, one piece per layer. The costume is
# on the same keys (`accent` for the headgear and trim, `outfit` for the clothes), so any
# of it is worn on any body, and any head wears any other cat's clothes. The costume's cat
# ears are part of the headgear (the source art's ears are a hat's), so a helm or a toque
# keeps its ears on a plain head too.

def _cat_ear(c: Canvas, rows: list[tuple[int, int, int]], inner: list[tuple[int, int, int]], tone: str, inner_tone: str) -> None:
    """An ear as (y, x0, x1) rows on the left side, and its mirror on the right (x -> 39 - x)."""
    for y, x0, x1 in rows:
        c.r(x0, y, x1 - x0 + 1, 1, tone)
        c.r(39 - x1, y, x1 - x0 + 1, 1, tone)
    for y, x0, x1 in inner:
        c.r(x0, y, x1 - x0 + 1, 1, inner_tone)
        c.r(39 - x1, y, x1 - x0 + 1, 1, inner_tone)


def _mirror_rows(c: Canvas, rows: list[tuple[int, int, int]], tone: str) -> None:
    for y, x0, x1 in rows:
        c.r(x0, y, x1 - x0 + 1, 1, tone)
        c.r(39 - x1, y, x1 - x0 + 1, 1, tone)


#: The cat's ear, the left one (the right is its mirror): six rows, the tip at the outer corner.
CAT_EAR = [(4, 12, 12), (5, 12, 13), (6, 12, 14), (7, 12, 15), (8, 11, 16), (9, 11, 16)]
CAT_EAR_INNER = [(6, 13, 13), (7, 13, 14), (8, 13, 15), (9, 13, 15)]


def _cat_head(c: Canvas, kind: str) -> None:
    """The cat bust: the head box, ears, cheek fluff, the lit muzzle and whisker lines; `kind` marks it."""
    c.r(11, 10, 18, 18, "skin")
    c.clear(11, 10)
    c.clear(28, 10)
    _cat_ear(c, CAT_EAR, CAT_EAR_INNER, "skin", "bl")
    c.r(10, 21, 1, 4, "skin")
    c.r(29, 21, 1, 4, "skin")
    # The jaw and the neck, as the sprout's.
    c.r(11, 27, 18, 1, "skin_d")
    c.r(13, 28, 14, 1, "skin_d")
    c.r(16, 29, 8, 3, "skin_d")
    _torso(c)
    # The muzzle: the lighter tone round the nose and mouth, the chin.
    muzzle = "wh" if kind == "chef" else "skin_l"
    for y, x0, x1 in ((22, 17, 22), (23, 16, 23), (24, 16, 23), (25, 16, 23), (26, 17, 22)):
        c.r(x0, y, x1 - x0 + 1, 1, muzzle)
    # Whisker lines on the cheeks.
    for y in (22, 24):
        c.r(11, y, 3, 1, "skin_d")
        c.r(26, y, 3, 1, "skin_d")
    if kind == "knight":
        # A tabby: the M on the brow, two bars on each cheek, dark ear tips.
        for x, y0, y1 in ((17, 10, 12), (19, 10, 13), (20, 10, 13), (22, 10, 12)):
            c.r(x, y0, 1, y1 - y0 + 1, "skin_d")
        for y in (14, 16):
            c.r(11, y, 3, 1, "skin_d")
            c.r(26, y, 3, 1, "skin_d")
        c.r(12, 4, 1, 2, "skin_d")
        c.r(27, 4, 1, 2, "skin_d")
    elif kind == "cowboy":
        # A pointed cat: the dark mask on the nose and mouth, dark ear tips.
        c.r(19, 15, 2, 5, "skin_d")
        for y, x0, x1 in ((21, 18, 21), (22, 17, 22), (23, 17, 22), (24, 17, 22), (25, 18, 21)):
            c.r(x0, y, x1 - x0 + 1, 1, "skin_d")
        c.r(12, 4, 1, 3, "skin_d")
        c.r(27, 4, 1, 3, "skin_d")
    elif kind == "chef":
        # A bicolour: a white blaze down the nose and a dark patch over the left eye.
        c.r(19, 12, 2, 9, "wh")
        c.r(11, 11, 3, 7, "skin_d")


@part("body.cat_gamer", "Gamer Cat", "eh_cat_gamer", ("skin",))
def _body_cat_gamer(c: Canvas, _f: str) -> None:
    _cat_head(c, "gamer")


@part("body.cat_knight", "Knight Cat", "eh_cat_knight", ("skin",))
def _body_cat_knight(c: Canvas, _f: str) -> None:
    _cat_head(c, "knight")


@part("body.cat_cowboy", "Cowboy Cat", "eh_cat_cowboy", ("skin",))
def _body_cat_cowboy(c: Canvas, _f: str) -> None:
    _cat_head(c, "cowboy")


@part("body.cat_chef", "Chef Cat", "eh_cat_chef", ("skin",))
def _body_cat_chef(c: Canvas, _f: str) -> None:
    _cat_head(c, "chef")


# Gamer Cat: cat-ear headband, headset, hoodie, console pendant (the accent is the glow).

@part("hat.cat_gamer_ears", "Cat-ear headband", "eh_cat_gamer", ("accent",))
def _hat_cat_gamer_ears(c: Canvas, _f: str) -> None:
    c.r(10, 8, 20, 2, "accent")
    c.r(10, 9, 20, 1, "accent_d")
    ear = [(3, 11, 11), (4, 11, 12), (5, 11, 13), (6, 10, 14), (7, 10, 14)]
    _mirror_rows(c, ear, "accent")
    for y, x0, x1 in ((5, 12, 12), (6, 12, 13), (7, 12, 13)):
        c.r(x0, y, x1 - x0 + 1, 1, "accent_l")
        c.r(39 - x1, y, x1 - x0 + 1, 1, "accent_l")
    c.r(15, 8, 3, 1, "accent_l")
    c.r(22, 8, 3, 1, "accent_l")


@part("accessory.cat_gamer_headset", "Gamer headset", "eh_cat_gamer", ("accent",))
def _accessory_cat_gamer_headset(c: Canvas, _f: str) -> None:
    for x in (8, 29):
        c.r(x, 14, 3, 8, "accent")
        c.r(x + 1, 16, 1, 4, "accent_l")
        c.r(x if x == 8 else x + 2, 14, 1, 8, "accent_d")
    for x in (9, 30):
        c.r(x, 10, 1, 4, "accent_d")
    # The mic boom: down from the left can, round the cheek, its capsule by the mouth.
    c.r(9, 22, 1, 3, "dk")
    c.r(10, 25, 2, 1, "dk")
    c.r(12, 26, 2, 1, "dk")
    c.r(14, 26, 2, 2, "accent")
    c.p(14, 26, "accent_l")


@part("outfit.cat_gamer_hoodie", "Gamer hoodie", "eh_cat_gamer", ("outfit", "accent"))
def _outfit_cat_gamer_hoodie(c: Canvas, _f: str) -> None:
    c.r(5, 35, 30, 9, "outfit")
    c.r(7, 32, 26, 3, "outfit")
    c.r(10, 30, 20, 4, "outfit_d")
    c.r(13, 34, 14, 1, "outfit_d")
    c.r(17, 34, 1, 5, "accent")
    c.r(22, 34, 1, 5, "accent")
    c.r(6, 35, 1, 9, "outfit_l")
    c.r(13, 40, 14, 4, "outfit_d")
    c.r(13, 40, 14, 1, "outfit_l")
    # A d-pad on the chest and two buttons.
    c.r(9, 37, 3, 1, "accent")
    c.r(10, 36, 1, 3, "accent")
    c.p(28, 37, "accent")
    c.p(30, 36, "accent_l")


@part("neck.cat_gamer_pendant", "Console pendant", "eh_cat_gamer", ("accent",))
def _neck_cat_gamer_pendant(c: Canvas, _f: str) -> None:
    for x, y in ((16, 31), (17, 32), (18, 33), (19, 34), (23, 31), (22, 32), (21, 33), (20, 34)):
        c.p(x, y, "accent_d")
    c.r(16, 35, 8, 5, "accent_d")
    c.r(17, 36, 6, 3, "dk")
    c.r(18, 37, 4, 1, "accent_l")
    c.p(17, 39, "accent_l")
    c.p(22, 39, "accent_l")


# Knight Cat: cat-ear helm, armour, steel collar (the outfit is the steel, the accent the crest).

@part("hat.cat_knight_helm", "Cat-ear helm", "eh_cat_knight", ("outfit", "accent"))
def _hat_cat_knight_helm(c: Canvas, _f: str) -> None:
    c.r(10, 6, 20, 7, "outfit")
    c.r(10, 12, 20, 1, "outfit_d")
    c.r(9, 13, 2, 8, "outfit")
    c.r(29, 13, 2, 8, "outfit")
    c.r(9, 19, 2, 2, "outfit_d")
    c.r(29, 19, 2, 2, "outfit_d")
    ear = [(1, 11, 11), (2, 11, 12), (3, 11, 13), (4, 10, 14), (5, 10, 14)]
    _mirror_rows(c, ear, "outfit")
    for y, x0, x1 in ((3, 12, 12), (4, 12, 13), (5, 12, 13)):
        c.r(x0, y, x1 - x0 + 1, 1, "accent")
        c.r(39 - x1, y, x1 - x0 + 1, 1, "accent")
    # The crest between the ears, a gold line along the brow, a glint on the dome.
    c.r(19, 1, 2, 5, "accent")
    c.r(11, 11, 18, 1, "yl")
    c.r(12, 7, 5, 1, "outfit_l")
    c.r(11, 8, 1, 2, "outfit_l")


@part("outfit.cat_knight_armor", "Knight armour", "eh_cat_knight", ("outfit", "accent"))
def _outfit_cat_knight_armor(c: Canvas, _f: str) -> None:
    c.r(10, 33, 20, 11, "outfit_d")
    # Pauldrons: rounded plates with a lit top and a gold rim.
    for x in (2, 31):
        c.r(x, 33, 7, 7, "outfit")
        c.r(x + 1, 32, 5, 1, "outfit")
        c.r(x + 1, 34, 4, 1, "outfit_l")
        c.r(x, 39, 7, 1, "outfit_d")
        c.r(x, 38, 7, 1, "yl")
    # The breastplate and the red panel with the cat's badge.
    c.r(11, 33, 18, 11, "outfit")
    c.r(11, 33, 18, 1, "outfit_l")
    c.r(14, 35, 12, 8, "accent")
    c.r(14, 35, 12, 1, "accent_l")
    c.r(14, 42, 12, 1, "accent_d")
    # The cat's badge in gold: two ears, the head, the chin, two dark eyes.
    for x, y in ((17, 37), (18, 37), (21, 37), (22, 37)):
        c.p(x, y, "yl")
    c.r(17, 38, 6, 3, "yl")
    c.r(18, 41, 4, 1, "yl")
    c.p(18, 39, "accent_d")
    c.p(21, 39, "accent_d")
    c.r(14, 43, 12, 1, "yl")


@part("neck.cat_knight_gorget", "Steel gorget", "eh_cat_knight", ("outfit",))
def _neck_cat_knight_gorget(c: Canvas, _f: str) -> None:
    c.r(14, 29, 12, 3, "outfit")
    c.r(14, 29, 12, 1, "outfit_l")
    c.r(14, 31, 12, 1, "outfit_d")
    c.r(15, 32, 10, 1, "outfit_d")
    c.p(16, 30, "yl")
    c.p(23, 30, "yl")


# Cowboy Cat: hat with cat ears through it, vest with the badge, bandana (the accent is the leather).

@part("hat.cat_cowboy_hat", "Cowboy hat", "eh_cat_cowboy", ("outfit", "accent", "skin"))
def _hat_cat_cowboy_hat(c: Canvas, _f: str) -> None:
    # The ears come up through the crown, so they are drawn first and the crown over their feet.
    for y, x0, x1 in ((1, 13, 13), (2, 13, 14), (3, 12, 15), (4, 12, 15)):
        c.r(x0, y, x1 - x0 + 1, 1, "skin")
        c.r(39 - x1, y, x1 - x0 + 1, 1, "skin")
    c.r(14, 3, 1, 2, "bl")
    c.r(25, 3, 1, 2, "bl")
    c.r(11, 5, 18, 6, "outfit")
    c.r(17, 5, 6, 1, "outfit_d")
    c.r(12, 6, 3, 1, "outfit_l")
    # The band, and the brim: wide, its ends curled up.
    c.r(11, 9, 18, 2, "accent")
    c.r(19, 9, 2, 2, "yl")
    c.r(4, 11, 32, 2, "outfit")
    c.r(5, 12, 30, 1, "outfit_d")
    for x in (3, 4, 35, 36):
        c.p(x, 10, "outfit_d")
    c.r(5, 11, 3, 1, "outfit_l")


@part("outfit.cat_cowboy_vest", "Cowboy vest", "eh_cat_cowboy", ("outfit",))
def _outfit_cat_cowboy_vest(c: Canvas, _f: str) -> None:
    c.r(4, 33, 32, 11, "outfit")
    c.r(4, 33, 4, 11, "outfit_l")
    c.r(32, 33, 4, 11, "outfit_l")
    # The shirt showing through the open front, the vest's edges, the belt and its buckle.
    for y, x0, x1 in ((32, 15, 24), (33, 16, 23), (34, 16, 23), (35, 17, 22), (36, 17, 22), (37, 17, 22), (38, 18, 21), (39, 18, 21), (40, 18, 21), (41, 18, 21)):
        c.r(x0, y, x1 - x0 + 1, 1, "wh")
    for y in range(33, 42):
        c.p(15 + (1 if y > 34 else 0) + (1 if y > 36 else 0), y, "outfit_d")
        c.p(24 - (1 if y > 34 else 0) - (1 if y > 36 else 0), y, "outfit_d")
    c.r(4, 42, 32, 1, "outfit_d")
    c.r(18, 42, 4, 2, "yl")
    c.p(19, 43, "outfit_d")
    # The sheriff's star on the chest.
    for x, y in ((29, 36), (28, 37), (29, 37), (30, 37), (29, 38), (28, 39), (30, 39)):
        c.p(x, y, "yl")


@part("neck.cat_cowboy_bandana", "Bandana", "eh_cat_cowboy", ("accent",))
def _neck_cat_cowboy_bandana(c: Canvas, _f: str) -> None:
    for y, x0, x1 in ((29, 14, 25), (30, 14, 25), (31, 15, 24), (32, 16, 23), (33, 17, 22), (34, 18, 21), (35, 19, 20)):
        c.r(x0, y, x1 - x0 + 1, 1, "accent")
    c.r(14, 29, 12, 1, "accent_l")
    c.r(14, 30, 2, 1, "accent_d")
    c.r(24, 30, 2, 1, "accent_d")
    for x, y in ((18, 32), (21, 33), (19, 31), (22, 31), (20, 34)):
        c.p(x, y, "wh")
    c.r(19, 28, 2, 2, "accent_d")


# Chef Cat: toque with cat ears, double-breasted jacket with a red apron, neckerchief (the outfit is the white, the accent the red).

@part("hat.cat_chef_toque", "Chef toque", "eh_cat_chef", ("outfit",))
def _hat_cat_chef_toque(c: Canvas, _f: str) -> None:
    for y, x0, x1 in ((2, 13, 26), (3, 11, 28), (4, 10, 29), (5, 10, 29), (6, 10, 29), (7, 10, 29), (8, 11, 28)):
        c.r(x0, y, x1 - x0 + 1, 1, "outfit")
    # The ears on the puff's top corners.
    for y, x0, x1 in ((0, 11, 11), (1, 11, 12), (2, 10, 12)):
        c.r(x0, y, x1 - x0 + 1, 1, "outfit")
        c.r(39 - x1, y, x1 - x0 + 1, 1, "outfit")
    c.p(12, 2, "bl")
    c.p(27, 2, "bl")
    c.p(11, 1, "bl")
    c.p(28, 1, "bl")
    # The folds of the puff, then the band round the head.
    for x in (14, 19, 24):
        c.r(x, 4, 1, 4, "outfit_d")
    c.r(12, 4, 2, 1, "outfit_l")
    c.r(16, 3, 2, 1, "outfit_l")
    c.r(10, 9, 20, 4, "outfit")
    c.r(10, 9, 20, 1, "outfit_d")
    c.r(10, 12, 20, 1, "outfit_d")
    c.r(12, 10, 4, 1, "outfit_l")


@part("outfit.cat_chef_jacket", "Chef jacket", "eh_cat_chef", ("outfit", "accent"))
def _outfit_cat_chef_jacket(c: Canvas, _f: str) -> None:
    c.r(5, 33, 30, 11, "outfit")
    c.r(11, 31, 18, 3, "outfit_l")
    c.r(6, 34, 1, 10, "outfit_l")
    c.r(19, 33, 2, 11, "outfit_d")
    # Two columns of buttons.
    for x in (16, 23):
        for y in (35, 38):
            c.p(x, y, "dk")
    # The apron: a bib in the accent, a pocket, the tie.
    c.r(9, 40, 22, 4, "accent")
    c.r(9, 40, 22, 1, "accent_l")
    c.r(12, 41, 5, 3, "accent_d")
    c.r(24, 41, 5, 3, "accent_d")
    c.r(19, 40, 2, 4, "accent_d")


@part("neck.cat_chef_neckerchief", "Neckerchief", "eh_cat_chef", ("accent",))
def _neck_cat_chef_neckerchief(c: Canvas, _f: str) -> None:
    for y, x0, x1 in ((30, 15, 24), (31, 16, 23), (32, 17, 22), (33, 18, 21), (34, 19, 20)):
        c.r(x0, y, x1 - x0 + 1, 1, "accent")
    c.r(15, 30, 10, 1, "accent_l")
    c.r(16, 31, 1, 1, "accent_d")
    c.r(23, 31, 1, 1, "accent_d")
    c.r(19, 29, 2, 2, "accent_d")


# ---- the stores: pieces drawn elsewhere -----------------------------------------
# looks/store/<store>.json, written by scripts/looks_store.py from a shop's own
# shelf (the Ether Hollow clothing store: Gion's items, ER Studio v2's art).
# Each wearable item is its pixels already placed on the grid, in its own
# colours (none of them a key, so nothing recolours them); a town-only item
# (a slot a head-and-shoulders look has no place for) has only a preview.

STORE_DIR = Path(__file__).resolve().parent / "store"
#: pack id -> (palette, rows): the art the Shop's sheet shows for a town-only item.
STORE_PREVIEWS: dict[str, tuple[tuple[tuple[int, int, int], ...], list[str]]] = {}


def _rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _store_piece(x: int, y: int, colours: tuple[tuple[int, int, int], ...], rows: list[str]) -> Draw:
    def draw(c: Canvas, _f: str) -> None:
        for dy, row in enumerate(rows):
            for dx, ch in enumerate(row):
                if ch != ".":
                    c.p(x + dx, y + dy, colours[ord(ch) - ord("a")])

    return draw


def load_stores(directory: Path = STORE_DIR) -> None:
    for path in sorted(directory.glob("*.json")):
        for it in json.loads(path.read_text(encoding="utf-8"))["items"]:
            if it.get("part"):
                colours = tuple(_rgb(c) for c in it["palette"])
                part(it["part"], it["name"], it["pack"])(_store_piece(it["x"], it["y"], colours, it["rows"]))
                PARTS[it["part"]].palette = colours
            elif it.get("preview"):
                STORE_PREVIEWS[it["pack"]] = (tuple(_rgb(c) for c in it["preview"]["palette"]), it["preview"]["rows"])


load_stores()


# ---------------------------------------------------------------------------
# Composing and recolouring

def _mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    # floor(x + 0.5), the same rounding as the dashboard's Math.floor(x + 0.5): Python's round() is banker's.
    return tuple(int(a[i] + (b[i] - a[i]) * t + 0.5) for i in range(3))  # type: ignore[return-value]


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def ramp(h: str) -> dict[str, tuple[int, int, int]]:
    """The three tones of a chosen colour: the colour, 40 % toward the outline, 38 % toward white."""
    m = hex_to_rgb(h)
    return {"m": m, "d": _mix(m, FIXED["o"], 0.40), "l": _mix(m, (255, 255, 255), 0.38)}


def outline(c: Canvas) -> None:
    """One pixel of outline around the silhouette, on transparent pixels only."""
    px = c.px
    pts = []
    for y in range(H):
        for x in range(W):
            if px[x, y][3] == 0:
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < W and 0 <= ny < H and px[nx, ny][3] > 0:
                        pts.append((x, y))
                        break
    for x, y in pts:
        c.p(x, y, "o")


def recolor(c: Canvas, colors: dict[str, str]) -> None:
    table: dict[tuple[int, int, int], tuple[int, int, int]] = {}
    for slot, tones in KEYS.items():
        chosen = colors.get(slot)
        if not chosen:
            continue
        r = ramp(chosen)
        for tone, key in tones.items():
            table[key] = r[tone]
    px = c.px
    for y in range(H):
        for x in range(W):
            p = px[x, y]
            if p[3] and (p[0], p[1], p[2]) in table:
                px[x, y] = (*table[(p[0], p[1], p[2])], p[3])


def compose(parts: dict[str, str], frame: str = "closed", colors: dict[str, str] | None = None) -> "Image.Image":
    """The character: parts by layer, one frame, recoloured when colours are given."""
    if frame not in FRAMES:
        raise ValueError(f"unknown frame {frame!r}")
    out = Canvas()
    sil = Canvas()
    det = Canvas()
    for layer, stage in LAYERS:
        pid = parts.get(layer)
        if not pid:
            continue
        p = PARTS[pid]
        if p.layer != layer:
            raise ValueError(f"{pid} is not a {layer} part")
        target = {"backdrop": out, "silhouette": sil, "detail": det}[stage]
        p.draw(target, frame)
    outline(sil)
    out.paste(sil)
    out.paste(det)
    if colors:
        recolor(out, colors)
    return out.im


def render_part(pid: str, frame: str = "closed") -> "Image.Image":
    """One part alone, in the key palette: what the exporter writes."""
    c = Canvas()
    PARTS[pid].draw(c, frame)
    return c.im


# ---------------------------------------------------------------------------
# Defaults

#: Cael's look is fixed: the constellation hoodie, galaxy eyes, violet hair on Space.
CAEL_LOOK: dict = {
    "version": 1,
    "parts": {
        "backdrop": "backdrop.space",
        "body": "body.sprout",
        "outfit": "outfit.constellation",
        "hair": "hair.swoop",
        "hat": "hat.none",
        "neck": "neck.none",
        "face": "face.galaxy",
        "accessory": "accessory.none",
    },
    "colors": {"skin": "#e0a98a", "hair": "#7b6bff", "outfit": "#1a1250", "accent": "#22e6ff", "eyes": "#22e6ff"},
}


def fnv1a(text: str) -> int:
    h = 0x811C9DC5
    for b in text.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def default_look(alias: str, catalog: dict) -> dict:
    """Every agent has a face from day one: Cael's own, or one dealt from its name (the same deal on the dashboard)."""
    if alias == "cael":
        return json.loads(json.dumps(CAEL_LOOK))
    starter = [p for p in catalog["parts"] if p["pack"] == "starter"]
    by_layer: dict[str, list[str]] = {}
    for p in starter:
        by_layer.setdefault(p["layer"], []).append(p["id"])
    h = fnv1a(alias)
    parts: dict[str, str] = {}
    for i, layer in enumerate(DEALT):
        ids = by_layer[layer]
        parts[layer] = ids[(h >> (i * 4)) % len(ids)]
    parts = {layer: parts.get(layer, NECK_NONE) for layer in LAYER_ORDER}
    colors: dict[str, str] = {}
    for i, slot in enumerate(SLOTS):
        palette = catalog["colors"][slot]
        colors[slot] = palette[(h >> (i * 3 + 7)) % len(palette)]
    return {"version": 1, "parts": parts, "colors": colors}


def upgrade_look(look: dict) -> dict:
    """A look saved before the neck layer, made current (looks.logic.ts `upgradeParts`, look.rs
    `upgrade_parts`, the same rule): no neck is a bare one, and an accessory that is now a neck piece
    (`accessory.<x>` gone, `neck.<x>` there: the Ether Hollow choker and scarf) moves to the neck."""
    parts = dict(look.get("parts") or {})
    neck = parts.get("neck") or NECK_NONE
    acc = parts.get("accessory")
    if isinstance(acc, str) and acc.startswith("accessory.") and acc not in PARTS:
        moved = "neck." + acc.split(".", 1)[1]
        if moved in PARTS and neck == NECK_NONE:
            neck, acc = moved, "accessory.none"
    parts["neck"] = neck
    if acc is not None:
        parts["accessory"] = acc
    return {**look, "parts": parts}


def load_catalog(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# The avatar: the look as a square profile picture (looks.logic.ts, the same maths)

AVATAR_SIZE = 512


def avatar_geometry(size: int, width: int = W, height: int = H) -> dict[str, int]:
    """Where the frame sits on the square: the largest whole scale that fits, centred."""
    scale = max(1, size // max(width, height))
    return {"size": size, "scale": scale, "ox": (size - width * scale) // 2, "oy": (size - height * scale) // 2}


def avatar_look(look: dict) -> dict:
    """The look an avatar shows: the same, with Space behind it when it has no backdrop."""
    if look["parts"].get("backdrop") == "backdrop.none":
        return {**look, "parts": {**look["parts"], "backdrop": "backdrop.space"}}
    return look


def avatar(look: dict, size: int = AVATAR_SIZE) -> "Image.Image":
    """The closed frame on a size x size square: nearest neighbour at the scale, the edges continued (clamped)."""
    shown = avatar_look(upgrade_look(look))
    im = compose(shown["parts"], "closed", shown["colors"])
    g = avatar_geometry(size)
    out = _image().new("RGBA", (size, size), (0, 0, 0, 0))
    src = im.load()
    dst = out.load()
    for yy in range(size):
        y = min(H - 1, max(0, (yy - g["oy"]) // g["scale"]))
        for xx in range(size):
            x = min(W - 1, max(0, (xx - g["ox"]) // g["scale"]))
            dst[xx, yy] = src[x, y]
    return out
