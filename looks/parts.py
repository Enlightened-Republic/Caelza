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
import math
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
    # One-off colours of the Moods, Salon, Closet, Hats & Extras, Scenes and Winter Holiday packs.
    "c060a1e": (6, 10, 30),
    "c080516": (8, 5, 22),
    "c080a22": (8, 10, 34),
    "c08181e": (8, 24, 30),
    "c0a122c": (10, 18, 44),
    "c0c1e20": (12, 30, 32),
    "c0c2048": (12, 32, 72),
    "c0d1336": (13, 19, 54),
    "c0e0a1e": (14, 10, 30),
    "c0e0c28": (14, 12, 40),
    "c0e1c38": (14, 28, 56),
    "c0e1c3e": (14, 28, 62),
    "c0e2858": (14, 40, 88),
    "c10243a": (16, 36, 58),
    "c102626": (16, 38, 38),
    "c103e38": (16, 62, 56),
    "c120c26": (18, 12, 38),
    "c120e26": (18, 14, 38),
    "c12386e": (18, 56, 110),
    "c140e26": (20, 14, 38),
    "c141428": (20, 20, 40),
    "c141e3e": (20, 30, 62),
    "c142a54": (20, 42, 84),
    "c145a78": (20, 90, 120),
    "c1482be": (20, 130, 190),
    "c151f50": (21, 31, 80),
    "c160e28": (22, 14, 40),
    "c16223c": (22, 34, 60),
    "c163e38": (22, 62, 56),
    "c164a82": (22, 74, 130),
    "c180c10": (24, 12, 16),
    "c18102c": (24, 16, 44),
    "c181030": (24, 16, 48),
    "c18343e": (24, 52, 62),
    "c186c60": (24, 108, 96),
    "c187896": (24, 120, 150),
    "c1a122e": (26, 18, 46),
    "c1a6094": (26, 96, 148),
    "c1a6238": (26, 98, 56),
    "c1c143e": (28, 20, 62),
    "c1c2a50": (28, 42, 80),
    "c1c604e": (28, 96, 78),
    "c1d504c": (29, 80, 76),
    "c1e1416": (30, 20, 22),
    "c1e1432": (30, 20, 50),
    "c1e163c": (30, 22, 60),
    "c1e1e32": (30, 30, 50),
    "c1e325a": (30, 50, 90),
    "c1e3850": (30, 56, 80),
    "c1e3e48": (30, 62, 72),
    "c1e3e52": (30, 62, 82),
    "c202e68": (32, 46, 104),
    "c203c50": (32, 60, 80),
    "c22161e": (34, 22, 30),
    "c22163e": (34, 22, 62),
    "c221c1c": (34, 28, 28),
    "c224c46": (34, 76, 70),
    "c2278a0": (34, 120, 160),
    "c248c6e": (36, 140, 110),
    "c28183c": (40, 24, 60),
    "c281c1a": (40, 28, 26),
    "c28222c": (40, 34, 44),
    "c28386c": (40, 56, 108),
    "c283a62": (40, 58, 98),
    "c28485c": (40, 72, 92),
    "c28564e": (40, 86, 78),
    "c28644c": (40, 100, 76),
    "c2c1c26": (44, 28, 38),
    "c2c4660": (44, 70, 96),
    "c2caaa0": (44, 170, 160),
    "c2e1c20": (46, 28, 32),
    "c2e2446": (46, 36, 70),
    "c2e9648": (46, 150, 72),
    "c302d58": (48, 45, 88),
    "c32202a": (50, 32, 42),
    "c322a34": (50, 42, 52),
    "c32367c": (50, 54, 124),
    "c3278aa": (50, 120, 170),
    "c3278d2": (50, 120, 210),
    "c341c64": (52, 28, 100),
    "c341e54": (52, 30, 84),
    "c346856": (52, 104, 86),
    "c362226": (54, 34, 38),
    "c381e2e": (56, 30, 46),
    "c382224": (56, 34, 36),
    "c386464": (56, 100, 100),
    "c3a242c": (58, 36, 44),
    "c3a4c84": (58, 76, 132),
    "c3c221e": (60, 34, 30),
    "c3c2428": (60, 36, 40),
    "c3c282e": (60, 40, 46),
    "c3c285a": (60, 40, 90),
    "c3c2864": (60, 40, 100),
    "c3c3460": (60, 52, 96),
    "c3c3c6e": (60, 60, 110),
    "c3c6496": (60, 100, 150),
    "c3c7054": (60, 112, 84),
    "c3c7850": (60, 120, 80),
    "c3c96ba": (60, 150, 186),
    "c3e2c70": (62, 44, 112),
    "c3f2333": (63, 35, 51),
    "c40548c": (64, 84, 140),
    "c422828": (66, 40, 40),
    "c463e8c": (70, 62, 140),
    "c468260": (70, 130, 96),
    "c46dca0": (70, 220, 160),
    "c482c22": (72, 44, 34),
    "c54342c": (84, 52, 44),
    "c5478b4": (84, 120, 180),
    "c54965a": (84, 150, 90),
    "c58202e": (88, 32, 46),
    "c583628": (88, 54, 40),
    "c58362c": (88, 54, 44),
    "c5a54be": (90, 84, 190),
    "c5aaace": (90, 170, 206),
    "c5ae696": (90, 230, 150),
    "c5af082": (90, 240, 130),
    "c5c2880": (92, 40, 128),
    "c5c306e": (92, 48, 110),
    "c60302c": (96, 48, 44),
    "c603a28": (96, 58, 40),
    "c603c30": (96, 60, 48),
    "c603e30": (96, 62, 48),
    "c604696": (96, 70, 150),
    "c6074aa": (96, 116, 170),
    "c621e64": (98, 30, 100),
    "c646496": (100, 100, 150),
    "c648cbe": (100, 140, 190),
    "c649076": (100, 144, 118),
    "c64e6ff": (100, 230, 255),
    "c6e3c2c": (110, 60, 44),
    "c6e4634": (110, 70, 52),
    "c6eaa88": (110, 170, 136),
    "c70322c": (112, 50, 44),
    "c70503a": (112, 80, 58),
    "c763a80": (118, 58, 128),
    "c764c34": (118, 76, 52),
    "c764e34": (118, 78, 52),
    "c788cc8": (120, 140, 200),
    "c788ebe": (120, 142, 190),
    "c78a0d6": (120, 160, 214),
    "c78c8ff": (120, 200, 255),
    "c78dcff": (120, 220, 255),
    "c78e696": (120, 230, 150),
    "c78f0a0": (120, 240, 160),
    "c78fab4": (120, 250, 180),
    "c7a4e2c": (122, 78, 44),
    "c7e5036": (126, 80, 54),
    "c825096": (130, 80, 150),
    "c8c6e64": (140, 110, 100),
    "c8c78be": (140, 120, 190),
    "c8e4236": (142, 66, 54),
    "c923894": (146, 56, 148),
    "c961428": (150, 20, 40),
    "c961c2c": (150, 28, 44),
    "c963278": (150, 50, 120),
    "c966040": (150, 96, 64),
    "c96643c": (150, 100, 60),
    "c966e5a": (150, 110, 90),
    "c968c7c": (150, 140, 124),
    "c96a0aa": (150, 160, 170),
    "c96aadc": (150, 170, 220),
    "c96acd6": (150, 172, 214),
    "c96b0d6": (150, 176, 214),
    "c96becc": (150, 190, 204),
    "c96d7ff": (150, 215, 255),
    "c96ffb4": (150, 255, 180),
    "ca06c48": (160, 108, 72),
    "ca83840": (168, 56, 64),
    "caa785a": (170, 120, 90),
    "caa78be": (170, 120, 190),
    "caae2f4": (170, 226, 244),
    "cb08050": (176, 128, 80),
    "cb46eff": (180, 110, 255),
    "cb4d2dc": (180, 210, 220),
    "cbe8c14": (190, 140, 20),
    "cbedcdc": (190, 220, 220),
    "cc45480": (196, 84, 128),
    "cc49268": (196, 146, 104),
    "cc4b28c": (196, 178, 140),
    "cc4bae2": (196, 186, 226),
    "cc4d4ea": (196, 212, 234),
    "cc4d6be": (196, 214, 190),
    "cc87846": (200, 120, 70),
    "cc8786e": (200, 120, 110),
    "cc8c8f0": (200, 200, 240),
    "cc8dcf2": (200, 220, 242),
    "cce54a4": (206, 84, 164),
    "ccea068": (206, 160, 104),
    "cced4e8": (206, 212, 232),
    "cd06068": (208, 96, 104),
    "cd2e6ff": (210, 230, 255),
    "cd6a01e": (214, 160, 30),
    "cd6aa46": (214, 170, 70),
    "cd6e4f8": (214, 228, 248),
    "cd6e8f8": (214, 232, 248),
    "cd87846": (216, 120, 70),
    "cde343c": (222, 52, 60),
    "cdeb07a": (222, 176, 122),
    "ce23038": (226, 48, 56),
    "ce65a82": (230, 90, 130),
    "ce6dcc8": (230, 220, 200),
    "ce6f6fa": (230, 246, 250),
    "ce83038": (232, 48, 56),
    "ce8f2fc": (232, 242, 252),
    "ce8f4ff": (232, 244, 255),
    "cec7864": (236, 120, 100),
    "cece0d6": (236, 224, 214),
    "cece2ce": (236, 226, 206),
    "cece4d6": (236, 228, 214),
    "cecf2d6": (236, 242, 214),
    "cf0786c": (240, 120, 108),
    "cf07eb6": (240, 126, 182),
    "cf0e8c8": (240, 232, 200),
    "cf4eac8": (244, 234, 200),
    "cfab0cc": (250, 176, 204),
    "cfadcc8": (250, 220, 200),
    "cfafafa": (250, 250, 250),
    "cfca868": (252, 168, 104),
    "cfed26e": (254, 210, 110),
    "cff5a1e": (255, 90, 30),
    "cff5a78": (255, 90, 120),
    "cff6ec8": (255, 110, 200),
    "cff7896": (255, 120, 150),
    "cff82a0": (255, 130, 160),
    "cff9028": (255, 144, 40),
    "cff963c": (255, 150, 60),
    "cff9650": (255, 150, 80),
    "cffa046": (255, 160, 70),
    "cffa06e": (255, 160, 110),
    "cffaadc": (255, 170, 220),
    "cffbe5a": (255, 190, 90),
    "cffbe78": (255, 190, 120),
    "cffbec8": (255, 190, 200),
    "cffc864": (255, 200, 100),
    "cffc8da": (255, 200, 218),
    "cffd640": (255, 214, 64),
    "cffd65c": (255, 214, 92),
    "cffd664": (255, 214, 100),
    "cffd678": (255, 214, 120),
    "cffd6dc": (255, 214, 220),
    "cffdc5a": (255, 220, 90),
    "cffdc78": (255, 220, 120),
    "cffde78": (255, 222, 120),
    "cffe08c": (255, 224, 140),
    "cffe664": (255, 230, 100),
    "cffecdc": (255, 236, 220),
    "cfff4be": (255, 244, 190),
    "cfff4e6": (255, 244, 230),
    "cfff6aa": (255, 246, 170),
    "cfffaf0": (255, 250, 240),
    "cfffff0": (255, 255, 240),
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


# ---- pack: Moods (moods) --------------------------------------------------

TEAR = (150, 215, 255)
RED = (226, 48, 56)


def _moods_sym(c: Canvas, pts, col) -> None:
    """Draw points on the left half and their mirror on the right (x -> 39 - x)."""
    for x, y in pts:
        c.p(x, y, col)
        c.p(39 - x, y, col)


def _moods_pts(c: Canvas, pts, col) -> None:
    for x, y in pts:
        c.p(x, y, col)


def _moods_lines(c: Canvas) -> None:
    for x in (14, 22):
        c.r(x, 19, 4, 1, "o")


# ---- wink ---------------------------------------------------------------------

@part("face.wink", "Wink", "moods", ("eyes",))
def _wink(c: Canvas, f: str) -> None:
    _nose(c)
    c.r(14, 15, 4, 1, "o")
    _moods_pts(c, ((22, 14), (23, 13), (24, 13), (25, 14)), "o")
    # left eye open, right eye a happy arc
    if f == "blink":
        c.r(14, 19, 4, 1, "o")
    else:
        c.r(14, 17, 4, 4, "wh")
        c.r(15, 17, 2, 4, "eyes")
        c.r(15, 18, 2, 2, "dk")
        c.p(15, 18, "wh")
    _eye_happy(c, 22)
    c.r(13, 22, 2, 1, "bl")
    c.r(25, 22, 2, 1, "bl")
    if f == "open":
        c.r(17, 24, 6, 1, "mc")
        c.r(18, 25, 4, 2, "mc")
        c.r(19, 26, 2, 1, "mg")
    else:
        _moods_pts(c, ((17, 23), (18, 24), (22, 23), (21, 24), (19, 25), (20, 25)), "mc")


# ---- sleepy -------------------------------------------------------------------

@part("face.sleepy", "Sleepy", "moods", ("eyes", "skin"))
def _sleepy(c: Canvas, f: str) -> None:
    _nose(c)
    for x in (14, 22):
        c.r(x, 15, 4, 1, "o")
        c.r(x, 21, 4, 1, "skin_d")  # eye bags
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 17, 4, 1, "skin_d")
            c.r(x, 18, 4, 1, "o")  # the heavy lid
            c.r(x, 19, 4, 2, "wh")
            c.r(x + 1, 19, 2, 2, "eyes")
            c.r(x + 1, 20, 2, 1, "dk")
    # a drifting Z
    _moods_pts(c, ((26, 10), (27, 10), (28, 10), (28, 11), (27, 12), (26, 13), (26, 14), (27, 14), (28, 14)), "cyan")
    if f == "open":  # a big yawn
        c.r(18, 24, 4, 1, "mc")
        c.r(17, 25, 6, 2, "mc")
        c.r(18, 27, 4, 1, "mc")
        c.r(19, 26, 2, 2, "mg")
    else:
        c.r(19, 25, 2, 1, "mc")


# ---- angry --------------------------------------------------------------------

@part("face.angry", "Angry", "moods", ("eyes",))
def _angry(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 14), (15, 14), (16, 15), (17, 15)), "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 18, 4, 3, "wh")
            c.r(x + 1, 18, 2, 3, "eyes")
            c.r(x + 1, 19, 2, 2, "dk")
    _moods_pts(c, ((26, 11), (28, 11), (27, 12), (26, 13), (28, 13)), RED)  # anger vein
    if f == "open":  # shouting, teeth bared
        c.r(16, 24, 8, 4, "mc")
        c.r(17, 24, 6, 1, "wh")
        c.r(19, 26, 2, 1, "mg")
    else:  # a grimace, one fang
        c.r(18, 24, 4, 1, "mc")
        _moods_pts(c, ((17, 25), (22, 25)), "mc")
        _moods_pts(c, ((18, 25), (21, 25)), "wh")


# ---- surprised ----------------------------------------------------------------

@part("face.surprised", "Surprised", "moods", ())
def _surprised(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 14), (15, 13), (16, 13), (17, 14)), "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 17, 4, 4, "wh")
            c.r(x, 17, 4, 1, "o")
            c.r(x + 1, 18, 2, 2, "dk")
    if f == "open":
        c.r(19, 24, 2, 1, "mc")
        c.r(18, 25, 4, 2, "mc")
        c.r(19, 27, 2, 1, "mc")
        c.r(19, 26, 2, 1, "mg")
    else:
        c.r(19, 24, 2, 2, "mc")


# ---- sad ----------------------------------------------------------------------

@part("face.sad", "Teary", "moods", ("eyes",))
def _sad(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 15), (15, 14), (16, 14), (17, 13)), "o")
    for x in (14, 22):
        if f == "blink":
            _moods_pts(c, ((x, 19), (x + 1, 20), (x + 2, 20), (x + 3, 19)), "o")
        else:
            c.r(x, 17, 4, 3, "wh")
            c.r(x + 1, 17, 2, 3, "eyes")
            c.r(x + 1, 18, 2, 2, "dk")
            c.p(x + 1, 18, "wh")
            c.r(x, 20, 4, 1, TEAR)  # welling up
    # tear tracks
    c.r(14, 21, 1, 2, TEAR)
    c.r(25, 21, 1, 2, TEAR)
    c.p(14, 23, "wh") if f == "blink" else None
    c.p(25, 23, "wh") if f == "blink" else None
    if f == "open":  # a wobbling sob
        c.r(19, 24, 2, 1, "mc")
        c.r(18, 25, 4, 2, "mc")
        c.r(19, 26, 2, 1, "mg")
    else:
        c.r(19, 24, 2, 1, "mc")
        _moods_pts(c, ((18, 25), (21, 25)), "mc")


# ---- love ---------------------------------------------------------------------

_HEART = ("XX.XX", "XXXXX", ".XXX.", "..X..")


@part("face.love", "Smitten", "moods", ())
def _love(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 14), (15, 14), (16, 14), (17, 14)), "o")
    rows = _HEART[2:] if f == "blink" else _HEART
    y0 = 19 if f == "blink" else 17
    for dy, row in enumerate(rows):
        for dx, ch in enumerate(row):
            if ch == "X":
                _moods_sym(c, ((13 + dx, y0 + dy),), "pink")
    if f != "blink":
        _moods_sym(c, ((14, 18),), "wh")
    c.r(13, 22, 2, 1, "bl")
    c.r(25, 22, 2, 1, "bl")
    if f == "open":
        c.r(17, 24, 6, 1, "mc")
        c.r(18, 25, 4, 2, "mc")
        c.r(19, 26, 2, 1, "mg")
    else:
        _moods_pts(c, ((17, 23), (18, 24), (22, 23), (21, 24), (19, 25), (20, 25)), "mc")


# ---- cat ----------------------------------------------------------------------

@part("face.cat", "Catty", "moods", ("eyes", "skin"))
def _cat(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 14), (15, 14), (16, 14), (17, 14)), "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
    if f != "blink":
        for x, slit in ((14, 16), (22, 23)):
            c.r(x, 17, 4, 4, "eyes")
            c.r(slit, 17, 1, 4, "dk")
            c.p(x if x == 14 else x + 3, 17, "wh")
    # whiskers
    for y in (21, 23):
        c.r(11, y, 3, 1, "skin_d")
        c.r(26, y, 3, 1, "skin_d")
    if f == "open":  # open :3 with fangs
        c.r(18, 24, 4, 3, "mc")
        _moods_pts(c, ((18, 24), (21, 24)), "wh")
        c.r(19, 26, 2, 1, "mg")
    else:
        _moods_pts(c, ((17, 24), (19, 24), (20, 24), (22, 24), (18, 25), (21, 25)), "mc")


# ---- sparkle ------------------------------------------------------------------

@part("face.sparkle", "Sparkle", "moods", ("eyes",))
def _sparkle(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 14), (15, 13), (16, 13), (17, 14)), "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
            _moods_pts(c, ((x, 18), (x + 3, 18)), "o")  # lashes
        else:
            c.r(x, 17, 4, 4, "dk")
            c.r(x + 1, 18, 2, 3, "eyes")
            c.r(x, 17, 2, 1, "wh")
            c.p(x + 2, 20, "wh")
    # twinkles
    _moods_pts(c, ((27, 12), (26, 13), (27, 13), (28, 13), (27, 14)), "yl")
    c.p(12, 14, "yl")
    c.r(13, 22, 2, 1, "bl")
    c.r(25, 22, 2, 1, "bl")
    if f == "open":
        c.r(17, 24, 6, 1, "mc")
        c.r(18, 25, 4, 2, "mc")
        c.r(19, 26, 2, 1, "mg")
    else:
        _moods_pts(c, ((17, 23), (18, 24), (22, 23), (21, 24), (19, 25), (20, 25)), "mc")


# ---- dizzy --------------------------------------------------------------------

_SPIRAL = ("XXXXX", "X...X", "X.X.X", "X.XXX", "X....")


@part("face.dizzy", "Dizzy", "moods", ())
def _dizzy(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 15), (15, 14), (16, 14), (17, 15)), "o")
    if f == "blink":
        for x in (13, 22):
            c.r(x, 19, 5, 1, "o")
    else:
        for x in (13, 21):
            c.r(x, 16, 5, 5, "wh")
        for dy, row in enumerate(_SPIRAL):
            for dx, ch in enumerate(row):
                if ch == "X":
                    c.p(13 + dx, 16 + dy, "dk")
                    c.p(26 - dx, 16 + dy, "dk")
    _moods_pts(c, ((12, 13), (27, 13)), "yl")
    if f == "open":  # tongue lolling
        c.r(18, 24, 4, 2, "mc")
        c.r(19, 26, 2, 2, "mg")
    else:
        _moods_pts(c, ((17, 24), (18, 25), (19, 24), (20, 25), (21, 24), (22, 25)), "mc")


# ---- smug ---------------------------------------------------------------------

@part("face.smug", "Smug", "moods", ("eyes",))
def _smug(c: Canvas, f: str) -> None:
    _nose(c)
    c.r(14, 15, 4, 1, "o")
    _moods_pts(c, ((22, 14), (23, 13), (24, 13), (25, 14)), "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 18, 4, 1, "o")
            c.r(x, 19, 4, 2, "wh")
            c.r(x + 2, 19, 2, 2, "eyes")  # side-eye
            c.r(x + 2, 20, 2, 1, "dk")
    if f == "open":  # lopsided grin
        c.r(17, 24, 6, 1, "mc")
        c.r(18, 25, 5, 1, "wh")
        c.r(19, 26, 3, 1, "mc")
        _moods_pts(c, ((23, 23),), "mc")
    else:
        c.r(18, 25, 3, 1, "mc")
        _moods_pts(c, ((21, 24), (22, 23)), "mc")


# ---- shy ----------------------------------------------------------------------

@part("face.shy", "Shy", "moods", ("eyes",))
def _shy(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 15), (15, 15), (16, 14), (17, 14)), "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 17, 4, 1, "o")
            c.r(x, 18, 4, 3, "wh")
            c.r(x, 18, 2, 3, "eyes")  # looking down and away
            c.r(x, 19, 2, 2, "dk")
    c.r(12, 21, 4, 2, "bl")
    c.r(24, 21, 4, 2, "bl")
    if f == "open":
        c.r(19, 24, 2, 2, "mc")
    else:
        _moods_pts(c, ((18, 24), (19, 25), (20, 25), (21, 24)), "mc")


# ---- nervous grin -------------------------------------------------------------

@part("face.grin", "Nervous Grin", "moods", ())
def _grin(c: Canvas, f: str) -> None:
    _nose(c)
    _moods_sym(c, ((14, 15), (15, 14), (16, 14), (17, 13)), "o")
    for x, px in ((14, 15), (22, 24)):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 17, 4, 4, "wh")
            c.r(x, 17, 4, 1, "o")
            c.p(px, 19, "dk")
            c.p(px, 18, "dk")
    # sweat drop
    _moods_pts(c, ((27, 13), (26, 14), (27, 14), (26, 15), (27, 15)), TEAR)
    c.r(16, 24, 8, 1, "mc")
    if f == "open":
        c.r(16, 25, 8, 1, "wh")
        c.r(17, 26, 6, 2, "mc")
        c.r(19, 27, 2, 1, "mg")
        _moods_pts(c, ((18, 25), (21, 25)), "mc")
    else:
        c.r(16, 25, 8, 1, "wh")
        c.r(16, 26, 8, 1, "mc")
        _moods_pts(c, ((18, 25), (21, 25)), "mc")


# ---- pack: Salon (salon) --------------------------------------------------

# ---- helpers ------------------------------------------------------------------

def _salon_sym(c: Canvas, y: int, x0: int, x1: int, col: str, h: int = 1) -> None:
    """Draw x0..x1 on rows y..y+h-1 and its mirror image."""
    c.r(x0, y, x1 - x0 + 1, h, col)
    c.r(39 - x1, y, x1 - x0 + 1, h, col)


def _salon_spans(c: Canvas, y0: int, spans: list[tuple[int, int]], col: str) -> None:
    """One (x0, x1) span per row, starting at y0."""
    for i, (a, b) in enumerate(spans):
        c.r(a, y0 + i, b - a + 1, 1, col)


def _salon_symspans(c: Canvas, y0: int, spans: list[tuple[int, int]], col: str) -> None:
    for i, (a, b) in enumerate(spans):
        _salon_sym(c, y0 + i, a, b, col)


def _salon_pts(c: Canvas, pts: list[tuple[int, int]], col: str, mirror: bool = False) -> None:
    for x, y in pts:
        c.p(x, y, col)
        if mirror:
            c.p(39 - x, y, col)


# ---- heads --------------------------------------------------------------------

def _salon_head(c: Canvas, jaw: list[tuple[int, int]] | None = None, top_chamfer: int = 1) -> None:
    """A skin head box with a lit forehead and shaded jaw. `jaw` gives (x0, x1) for rows y24..27."""
    jaw = jaw or [(11, 28)] * 4
    _salon_symspans(c, 10, [(13, 19)] if top_chamfer else [(11, 19)], "skin")
    c.r(11, 11, 18, 13, "skin")
    if top_chamfer:
        c.r(12, 10, 16, 1, "skin")
    for i, (a, b) in enumerate(jaw):
        c.r(a, 24 + i, b - a + 1, 1, "skin")
    # light and shade
    c.r(13, 11, 4, 1, "skin_l")
    c.r(12, 12, 1, 3, "skin_l")
    c.r(11, 26, 18, 1, "skin_d")
    c.r(11, 27, 18, 1, "skin_d")
    for i, (a, b) in enumerate(jaw):
        if 24 + i >= 26:
            continue
        c.p(a, 24 + i, "skin_d")
        c.p(b, 24 + i, "skin_d")


def _salon_neck(c: Canvas) -> None:
    c.r(13, 28, 14, 1, "skin_d")
    c.r(16, 29, 8, 3, "skin_d")


def _salon_torso(c: Canvas, x0: int, x1: int, shoulder: int = 3) -> None:
    """Shoulders slope in for `shoulder` px on the top row; the rest is a rectangle to the bottom."""
    c.r(x0 + shoulder, 32, x1 - x0 + 1 - 2 * shoulder, 1, "skin_d")
    c.r(x0, 33, x1 - x0 + 1, 11, "skin_d")


@part("body.square", "Square jaw", "salon", ("skin",))
def _body_square(c: Canvas, _f: str) -> None:
    _salon_head(c, jaw=[(10, 29)] * 4)
    # a flat, firm chin and cheekbone light
    c.r(14, 27, 12, 1, "skin_d")
    c.r(10, 22, 1, 2, "skin")
    c.r(29, 22, 1, 2, "skin")
    c.r(11, 19, 1, 1, "skin_l")
    # ears
    c.r(10, 17, 1, 4, "skin")
    c.r(29, 17, 1, 4, "skin")
    _salon_neck(c)
    _salon_torso(c, 5, 34, 3)
    c.r(8, 32, 24, 1, "skin_d")


@part("body.heart", "Heart chin", "salon", ("skin",))
def _body_heart(c: Canvas, _f: str) -> None:
    # wide at the cheekbones, tapering to a small pointed chin
    rows = [(12, 27)] + [(11, 28)] * 4 + [(10, 29)] * 5 + [(11, 28)] * 2 + [(12, 27)] * 2 + [(13, 26), (14, 25), (15, 24), (16, 23)]
    _salon_spans(c, 10, rows, "skin")
    # brow light, cheekbone light, shaded taper
    c.r(13, 11, 4, 1, "skin_l")
    c.r(12, 12, 1, 3, "skin_l")
    c.p(10, 16, "skin_l")
    _salon_symspans(c, 22, [(12, 12), (12, 12), (13, 13), (14, 14), (15, 15), (16, 16)], "skin_d")
    c.r(14, 26, 12, 1, "skin_d")
    c.r(16, 27, 8, 1, "skin_d")
    _salon_neck(c)
    c.r(16, 28, 8, 1, "skin_d")
    _salon_torso(c, 10, 29, 4)
    c.r(13, 32, 14, 1, "skin_d")


@part("body.elf", "Elf", "salon", ("skin",))
def _body_elf(c: Canvas, _f: str) -> None:
    _salon_head(c, jaw=[(11, 28), (12, 27), (12, 27), (13, 26)])
    # long pointed ears sweeping out and up
    ear = [(8, 15), (8, 16), (9, 16), (8, 17), (9, 17), (10, 17), (9, 18), (10, 18), (10, 19), (10, 20), (10, 21)]
    _salon_pts(c, ear, "skin", mirror=True)
    _salon_pts(c, [(9, 17), (10, 18), (10, 19)], "skin_l", mirror=True)
    _salon_pts(c, [(10, 21), (10, 20)], "skin_d", mirror=True)
    _salon_neck(c)
    _salon_torso(c, 10, 29, 3)


@part("body.cat", "Cat ears", "salon", ("skin",))
def _body_cat(c: Canvas, _f: str) -> None:
    _salon_head(c)
    # triangle ears on top, pink-ish inner in skin_l
    _salon_symspans(c, 5, [(12, 12), (12, 13), (12, 14), (12, 15), (12, 16)], "skin")
    _salon_symspans(c, 7, [(13, 13), (13, 14), (13, 15)], "skin_l")
    _salon_pts(c, [(12, 5), (12, 6), (12, 7), (12, 8)], "skin_d", mirror=True)
    # tufts of cheek fur
    _salon_symspans(c, 20, [(10, 10), (9, 10), (10, 10)], "skin")
    _salon_pts(c, [(9, 21)], "skin_d", mirror=True)
    _salon_neck(c)
    _salon_torso(c, 8, 31, 3)


@part("body.bunny", "Bunny", "salon", ("skin",))
def _body_bunny(c: Canvas, _f: str) -> None:
    _salon_head(c)
    # tall ears with a lit inner, round chibi cheeks
    _salon_symspans(c, 1, [(15, 16), (14, 17), (14, 17), (14, 17), (14, 17), (14, 17), (14, 17), (14, 17), (14, 17)], "skin")
    _salon_symspans(c, 2, [(15, 16)] * 7, "skin_l")
    _salon_pts(c, [(14, 3), (14, 4), (14, 5), (14, 6), (14, 7), (14, 8)], "skin_d", mirror=True)
    _salon_symspans(c, 19, [(10, 10), (9, 10), (9, 10), (9, 10), (10, 10)], "skin")
    _salon_pts(c, [(9, 22), (10, 23)], "skin_d", mirror=True)
    _salon_neck(c)
    _salon_torso(c, 9, 30, 4)


@part("body.horned", "Little horns", "salon", ("skin", "accent"))
def _body_horned(c: Canvas, _f: str) -> None:
    _salon_head(c, jaw=[(10, 29), (11, 28), (11, 28), (11, 28)])
    # curled accent horns, light on the outer edge
    _salon_symspans(c, 3, [(9, 9), (9, 10), (10, 11), (10, 12), (10, 13), (11, 14), (12, 15), (12, 15)], "accent")
    _salon_pts(c, [(11, 7), (12, 8), (13, 9)], "accent_d", mirror=True)
    _salon_pts(c, [(9, 3), (9, 4), (9, 5), (10, 6), (10, 7)], "accent_l", mirror=True)
    _salon_pts(c, [(12, 10), (13, 10), (14, 10), (15, 10)], "accent_d", mirror=True)
    c.r(10, 17, 1, 4, "skin")
    c.r(29, 17, 1, 4, "skin")
    _salon_neck(c)
    _salon_torso(c, 6, 33, 4)


# ---- hair ---------------------------------------------------------------------

def _salon_cap(c: Canvas, top: int = 5) -> None:
    """A rounded cap of hair over the top of the head: rows from `top` to y12, 10px wide each side."""
    spans = [(14, 25), (12, 27), (11, 28), (10, 29)]
    for i, (a, b) in enumerate(spans):
        c.r(a, top + i, b - a + 1, 1, "hair")
    c.r(10, top + 4, 20, 13 - (top + 4), "hair")


@part("hair.pixie", "Pixie", "salon", ("hair",))
def _hair_pixie(c: Canvas, _f: str) -> None:
    _salon_cap(c, 5)
    # sideburns and a swept fringe
    _salon_sym(c, 13, 10, 11, "hair", 4)
    c.r(12, 13, 10, 1, "hair")
    c.r(23, 13, 5, 1, "hair")
    c.r(12, 14, 3, 1, "hair")
    c.r(13, 15, 1, 1, "hair")
    # tufts on top
    c.r(17, 3, 4, 2, "hair")
    c.r(21, 2, 3, 3, "hair")
    c.r(25, 4, 3, 2, "hair")
    # light and shade
    c.r(14, 7, 5, 1, "hair_l")
    c.r(22, 3, 1, 2, "hair_l")
    c.r(13, 8, 2, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    c.r(12, 14, 1, 1, "hair_d")
    _salon_sym(c, 15, 10, 10, "hair_d", 2)
    c.r(23, 10, 5, 1, "hair_d")
    c.r(16, 10, 6, 1, "hair_d")


@part("hair.puff", "Afro puff", "salon", ("hair",))
def _hair_puff(c: Canvas, _f: str) -> None:
    _salon_symspans(c, 0, [(14, 19), (11, 19), (9, 19), (7, 19), (6, 19), (5, 19), (5, 19), (5, 19), (5, 19), (5, 19)], "hair")
    # sides come down past the temples, hairline stays above the brows
    _salon_symspans(c, 10, [(5, 19), (5, 19), (5, 19), (6, 12), (7, 11), (7, 10), (8, 10), (8, 10)], "hair")
    # curl texture and volume
    _salon_pts(c, [(10, 2), (13, 3), (8, 5), (11, 5), (14, 6), (7, 8), (10, 8), (13, 9), (16, 11), (9, 11), (6, 11)], "hair_l", mirror=True)
    _salon_pts(c, [(12, 1), (9, 4), (15, 4), (12, 7), (8, 7), (14, 8), (6, 6), (11, 10), (7, 12), (9, 14)], "hair_d", mirror=True)
    c.r(8, 3, 2, 1, "hair_l")
    _salon_sym(c, 11, 11, 12, "hair_d", 1)
    c.r(12, 12, 16, 1, "hair_d")


@part("hair.ponytail", "Ponytail", "salon", ("hair", "accent"))
def _hair_ponytail(c: Canvas, _f: str) -> None:
    _salon_cap(c, 5)
    # side-swept fringe, one side longer
    c.r(10, 13, 2, 3, "hair")
    c.r(28, 13, 2, 3, "hair")
    c.r(12, 13, 6, 1, "hair")
    c.r(22, 13, 6, 1, "hair")
    c.r(14, 7, 5, 1, "hair_l")
    c.r(13, 8, 2, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    c.p(11, 15, "hair_d")
    c.p(28, 15, "hair_d")
    # the tail, tied at the right temple and swinging out
    c.r(30, 8, 4, 4, "hair")
    _salon_spans(c, 12, [(31, 36), (32, 37), (33, 37), (33, 37), (33, 37), (33, 37), (33, 37), (33, 36), (32, 36),
                         (32, 35), (32, 35), (32, 35), (32, 34), (32, 34), (33, 34)], "hair")
    c.r(31, 7, 4, 1, "accent")  # decoration
    c.r(30, 11, 4, 2, "accent")
    c.p(30, 11, "accent_l")
    c.r(31, 8, 1, 3, "hair_l")
    _salon_spans(c, 13, [(35, 36), (36, 37), (36, 37), (36, 37), (36, 37), (36, 37), (35, 36), (35, 36),
                         (34, 35), (34, 35), (34, 35), (33, 34), (33, 34), (33, 34)], "hair_d")
    c.r(33, 14, 1, 5, "hair_l")
    c.r(31, 7, 4, 1, "hair")


@part("hair.twintails", "Twin tails", "salon", ("hair", "accent"))
def _hair_twintails(c: Canvas, _f: str) -> None:
    _salon_cap(c, 5)
    _salon_sym(c, 13, 10, 11, "hair", 3)
    c.r(12, 13, 6, 1, "hair")
    c.r(22, 13, 6, 1, "hair")
    c.r(14, 7, 5, 1, "hair_l")
    c.r(13, 8, 2, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    # tails flick out from ties at the temples
    _salon_symspans(c, 9, [(6, 10), (5, 10), (4, 9), (4, 9), (3, 8), (3, 8), (3, 8), (3, 8), (3, 8), (3, 8),
                           (3, 7), (3, 7), (3, 7), (3, 7), (3, 7), (3, 7), (4, 7), (4, 7), (4, 6), (5, 6)], "hair")
    _salon_sym(c, 11, 6, 9, "accent", 2)
    _salon_pts(c, [(6, 11)], "accent_l", mirror=True)
    _salon_symspans(c, 13, [(8, 8), (8, 8), (8, 8), (7, 8), (7, 8), (7, 8), (7, 8), (7, 7), (7, 7), (7, 7), (6, 7), (6, 7), (6, 7), (6, 7), (6, 6), (6, 6), (5, 6)], "hair_d")
    _salon_pts(c, [(4, 14), (4, 15), (4, 16), (4, 17), (4, 18)], "hair_l", mirror=True)
    _salon_pts(c, [(3, 22), (4, 25)], "hair_d", mirror=True)


@part("hair.sidepart", "Side part", "salon", ("hair",))
def _hair_sidepart(c: Canvas, _f: str) -> None:
    _salon_cap(c, 6)
    # a deep sweep across the left forehead, a short wing on the right
    c.r(10, 10, 20, 3, "hair")
    _salon_spans(c, 13, [(10, 20), (10, 18), (10, 16), (10, 14), (10, 13)], "hair")
    c.r(23, 13, 6, 1, "hair")
    c.r(28, 14, 2, 3, "hair")
    c.r(10, 17, 1, 3, "hair")
    # the parting line and strand light
    for x, y in ((23, 7), (23, 8), (22, 9), (22, 10), (21, 11)):
        c.p(x, y, "hair_d")
    c.r(14, 7, 4, 1, "hair_l")
    for x, y in ((12, 9), (14, 10), (16, 11), (18, 12)):
        c.r(x, y, 2, 1, "hair_l")
    c.r(10, 12, 3, 1, "hair_d")
    c.r(14, 14, 1, 1, "hair_d")
    c.r(11, 15, 2, 1, "hair_d")
    c.r(25, 9, 4, 1, "hair_d")
    c.r(25, 12, 4, 1, "hair_d")


@part("hair.undercut", "Undercut", "salon", ("hair",))
def _hair_undercut(c: Canvas, _f: str) -> None:
    # shaved, dark sides
    c.r(10, 9, 20, 3, "hair_d")
    _salon_sym(c, 12, 10, 11, "hair_d", 5)
    _salon_sym(c, 17, 10, 10, "hair_d", 2)
    # tall swept top, leaning forward and to the right
    _salon_spans(c, 2, [(18, 26), (14, 28), (12, 30), (11, 30), (11, 30), (11, 29), (11, 29)], "hair")
    c.r(11, 9, 18, 3, "hair")
    c.r(11, 12, 12, 1, "hair")
    c.r(11, 13, 7, 1, "hair")
    # sweep lines
    for x, y in ((14, 4), (17, 3), (20, 2), (23, 2)):
        c.r(x, y, 3, 1, "hair_l")
    c.r(13, 6, 4, 1, "hair_l")
    c.r(19, 5, 5, 1, "hair_l")
    c.r(14, 8, 3, 1, "hair_l")
    c.r(11, 11, 12, 1, "hair_d")
    c.r(19, 9, 6, 1, "hair_d")
    c.r(25, 6, 4, 1, "hair_d")


@part("hair.braid", "Braid", "salon", ("hair", "accent"))
def _hair_braid(c: Canvas, _f: str) -> None:
    _salon_cap(c, 5)
    # centre part, hair tucked behind both ears, a bit of fringe
    c.r(10, 13, 2, 8, "hair")
    c.r(28, 13, 2, 3, "hair")
    c.r(12, 13, 5, 1, "hair")
    c.r(23, 13, 5, 1, "hair")
    c.r(19, 5, 2, 6, "hair_d")
    c.r(13, 7, 4, 1, "hair_l")
    c.r(23, 7, 3, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    c.r(10, 19, 2, 2, "hair_d")
    # the plait over the right shoulder: 3 wide, alternating links
    path = [(29, 14), (30, 15), (30, 16), (30, 17)] + [(30, y) for y in range(18, 28)] + [(30, 28), (31, 29), (31, 30)] + [(31, y) for y in range(31, 41)]
    for i, (x, y) in enumerate(path):
        c.r(x - 1, y, 3, 1, "hair" if i % 2 == 0 else "hair_d")
        c.p(x - 1 + (i // 2) % 2 * 2, y, "hair_l" if i % 2 == 0 else "hair_d")
    c.r(30, 41, 3, 1, "hair_d")
    c.r(29, 41, 4, 2, "accent")
    c.p(29, 41, "accent_l")
    c.r(29, 13, 2, 1, "hair")


@part("hair.wolf", "Wolf cut", "salon", ("hair",))
def _hair_wolf(c: Canvas, _f: str) -> None:
    # tousled crown: layered spikes
    c.r(10, 7, 20, 6, "hair")
    for x, y, h in ((10, 4, 4), (14, 2, 6), (18, 3, 5), (22, 1, 7), (26, 3, 5)):
        c.r(x, y, 3, h, "hair")
        c.p(x + 1, y, "hair_l")
    c.r(12, 6, 2, 1, "hair")
    c.r(29, 6, 2, 3, "hair")
    # curtain bangs part in the middle, brushed to the brows
    _salon_spans(c, 13, [(11, 17), (11, 16), (11, 15), (12, 14)], "hair")
    _salon_spans(c, 13, [(22, 28), (23, 28), (24, 28), (25, 27)], "hair")
    # jagged shag down both sides and a tail at the nape
    _salon_symspans(c, 17, [(9, 11), (8, 11), (8, 11), (7, 11), (8, 11), (7, 11), (8, 11), (8, 10), (9, 10), (9, 9)], "hair")
    _salon_pts(c, [(7, 21), (7, 22), (8, 25), (9, 26)], "hair", mirror=True)
    c.r(8, 26, 1, 1, "hair_d")
    # light and shade
    for x, y in ((14, 5), (23, 4), (14, 8), (19, 7), (26, 7)):
        c.r(x, y, 2, 1, "hair_l")
    _salon_pts(c, [(11, 14), (12, 15), (8, 20), (9, 23), (10, 25)], "hair_d", mirror=True)
    c.r(10, 12, 20, 1, "hair_d")
    c.r(17, 10, 6, 1, "hair_d")


@part("hair.topknot", "Top knot", "salon", ("hair", "accent"))
def _hair_topknot(c: Canvas, _f: str) -> None:
    # slick hair pulled up tight, short at the sides
    _salon_spans(c, 7, [(14, 25), (12, 27), (11, 28)], "hair")
    c.r(10, 10, 20, 3, "hair")
    _salon_sym(c, 13, 10, 11, "hair", 4)
    c.r(12, 13, 4, 1, "hair")
    c.r(24, 13, 4, 1, "hair")
    # the knot on top
    _salon_spans(c, 1, [(17, 22), (16, 23), (15, 24), (15, 24), (15, 24), (16, 23)], "hair")
    c.r(16, 7, 8, 1, "accent")
    c.r(16, 7, 2, 1, "accent_l")
    c.r(17, 2, 3, 1, "hair_l")
    c.r(16, 3, 2, 2, "hair_l")
    _salon_pts(c, [(22, 3), (22, 4), (23, 5)], "hair_d")
    c.r(14, 6, 12, 1, "hair_d")
    # pulled-back streaks and a fade at the temples
    for x in (14, 18, 22):
        c.r(x, 8, 2, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    _salon_sym(c, 13, 10, 10, "hair_d", 4)
    _salon_pts(c, [(16, 9), (20, 9), (24, 9)], "hair_d")


@part("hair.pompadour", "Pompadour", "salon", ("hair",))
def _hair_pompadour(c: Canvas, _f: str) -> None:
    # a big rolled quiff, sides faded in
    _salon_spans(c, 0, [(15, 25), (12, 28), (10, 29), (9, 30), (9, 30), (9, 30), (10, 30), (10, 29)], "hair")
    c.r(10, 8, 20, 5, "hair")
    _salon_sym(c, 13, 10, 11, "hair_d", 5)
    _salon_pts(c, [(10, 18), (10, 19)], "hair_d", mirror=True)
    c.r(12, 13, 4, 1, "hair")
    c.r(24, 13, 4, 1, "hair")
    # the roll's ridges, lit from the top left
    for x, y, w in ((15, 1, 6), (12, 2, 3), (22, 2, 4), (11, 4, 5), (18, 3, 7), (13, 6, 6)):
        c.r(x, y, w, 1, "hair_l")
    for x, y, w in ((20, 5, 8), (26, 7, 4), (12, 8, 7), (21, 9, 8)):
        c.r(x, y, w, 1, "hair_d")
    c.r(10, 12, 20, 1, "hair_d")


# ---- pack: Closet (closet) ------------------------------------------------

_PACK = "closet"


# ---------------------------------------------------------------------------
# helpers

def _closet_m(c: Canvas, x: int, y: int, w: int, h: int, col) -> None:
    """A rectangle and its mirror image across the centre line (x -> 39 - x)."""
    c.r(x, y, w, h, col)
    c.r(W - x - w, y, w, h, col)


def _closet_mp(c: Canvas, x: int, y: int, col) -> None:
    c.p(x, y, col)
    c.p(W - 1 - x, y, col)


def _closet_stamp(c: Canvas, ox: int, oy: int, rows: list[str], legend: dict, edge: str | None = "") -> None:
    """Draw ascii pixel art. '.' is empty. Cells whose char is in `edge` (or every cell
    when edge is "") get a one-pixel dark outline on empty 4-neighbours; edge=None: no outline."""
    cells: dict[tuple[int, int], object] = {}
    src: dict[tuple[int, int], str] = {}
    for dy, row in enumerate(rows):
        for dx, ch in enumerate(row):
            if ch != ".":
                cells[(ox + dx, oy + dy)] = legend[ch]
                src[(ox + dx, oy + dy)] = ch
    if edge is not None:
        for (x, y), ch in src.items():
            if edge and ch not in edge:
                continue
            for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if (nx, ny) not in cells:
                    c.p(nx, ny, "o")
    for (x, y), col in cells.items():
        c.p(x, y, col)


# ---------------------------------------------------------------------------
# outfits

@part("outfit.labcoat", "Lab coat", _PACK, ("outfit", "accent"))
def _outfit_labcoat(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(5, 33, 30, 11, "outfit")
    c.r(6, 33, 1, 11, "outfit_l")
    _closet_m(c, 11, 34, 1, 10, "outfit_d")
    # the shirt inside the open front
    c.r(16, 31, 8, 2, "accent")
    c.r(16, 33, 8, 1, "accent")
    c.r(17, 34, 6, 10, "accent")
    c.r(17, 34, 1, 10, "accent_d")
    c.r(22, 34, 1, 10, "accent_d")
    c.r(19, 36, 2, 1, "accent_l")
    c.r(19, 40, 2, 1, "accent_l")
    # coat edges and lapels
    _closet_mp(c, 15, 33, "outfit_d")
    _closet_m(c, 16, 34, 1, 10, "outfit_d")
    _closet_m(c, 13, 31, 3, 2, "outfit_l")
    _closet_m(c, 14, 33, 1, 1, "outfit_l")
    _closet_mp(c, 12, 32, "outfit_d")
    # pocket with pens
    c.r(26, 37, 5, 5, "outfit_d")
    c.r(27, 38, 3, 3, "outfit")
    c.r(27, 36, 1, 2, "pink")
    c.r(28, 35, 1, 3, "cyan")
    c.r(29, 36, 1, 2, "yl")
    # hem pockets
    _closet_m(c, 8, 41, 3, 1, "outfit_d")


@part("outfit.sundress", "Sundress", _PACK, ("outfit", "accent", "skin"))
def _outfit_sundress(c: Canvas, _f: str) -> None:
    # bare shoulders and arms
    c.r(10, 32, 20, 2, "skin")
    _closet_m(c, 8, 34, 3, 6, "skin")
    _closet_m(c, 8, 34, 1, 6, "skin_d")
    # straps and bodice with a sweetheart neckline
    _closet_m(c, 12, 32, 2, 3, "outfit")
    c.r(11, 35, 18, 3, "outfit")
    c.r(12, 34, 16, 1, "outfit")
    c.r(16, 34, 8, 1, "skin")
    _closet_m(c, 15, 34, 1, 1, "outfit_l")
    c.r(12, 35, 1, 3, "outfit_l")
    c.r(18, 36, 1, 2, "outfit_d")
    c.r(21, 36, 1, 2, "outfit_d")
    # waist ribbon and bow
    c.r(11, 38, 18, 1, "accent_l")
    c.r(11, 39, 18, 1, "accent_d")
    _closet_m(c, 15, 37, 4, 3, "accent")
    c.r(19, 37, 2, 3, "accent_d")
    # skirt, flaring to the hem
    for i, y in enumerate(range(40, 44)):
        c.r(10 - i, y, 20 + 2 * i, 1, "outfit")
    for x in (12, 16, 20, 24):
        c.r(x, 40, 1, 4, "outfit_d")
    for x in (10, 14, 18, 22):
        c.r(x, 41, 1, 3, "outfit_l")
    c.r(7, 43, 26, 1, "accent_d")
    for x in (9, 13, 17, 21, 25, 29):
        c.p(x, 43, "accent")


@part("outfit.overalls", "Overalls", _PACK, ("outfit", "accent", "skin"))
def _outfit_overalls(c: Canvas, _f: str) -> None:
    # the tee underneath
    c.r(5, 33, 30, 6, "accent")
    c.r(6, 39, 28, 5, "accent")
    c.r(7, 33, 26, 1, "accent_l")
    _closet_m(c, 5, 39, 3, 5, "skin")
    _closet_m(c, 5, 39, 1, 5, "skin_d")
    _closet_m(c, 5, 38, 3, 1, "accent_d")
    c.r(15, 32, 10, 2, "accent_d")
    c.r(17, 33, 6, 1, "accent_l")
    # straps, bib, trousers
    _closet_m(c, 11, 32, 3, 5, "outfit")
    c.r(11, 32, 1, 5, "outfit_l")
    c.r(12, 37, 16, 7, "outfit")
    c.r(9, 40, 22, 4, "outfit")
    c.r(12, 37, 16, 1, "outfit_l")
    _closet_mp(c, 12, 37, "yl")
    _closet_mp(c, 12, 38, "outfit_d")
    c.r(17, 39, 6, 3, "outfit_d")
    c.r(18, 40, 4, 1, "outfit")
    c.r(18, 39, 4, 1, "accent")
    c.r(12, 40, 1, 4, "outfit_d")
    c.r(27, 40, 1, 4, "outfit_d")
    c.r(9, 40, 3, 1, "outfit_l")


@part("outfit.suit", "Suit & tie", _PACK, ("outfit", "accent"))
def _outfit_suit(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(4, 33, 32, 11, "outfit")
    c.r(5, 33, 1, 11, "outfit_l")
    # padded shoulders
    _closet_m(c, 4, 33, 4, 1, "outfit_l")
    # shirt V
    c.r(15, 31, 10, 2, "wh")
    c.r(16, 33, 8, 1, "wh")
    c.r(17, 34, 6, 1, "wh")
    c.r(18, 35, 4, 1, "wh")
    c.r(19, 36, 2, 1, "wh")
    # collar points
    _closet_mp(c, 15, 31, "st")
    # lapels
    for i in range(5):
        c.p(15 + i, 33 + i, "outfit_d")
        c.p(24 - i, 33 + i, "outfit_d")
    for i in range(5):
        c.p(14 + i, 33 + i, "outfit_l")
        c.p(25 - i, 33 + i, "outfit_l")
    c.r(19, 37, 2, 7, "outfit_d")
    # tie
    c.r(19, 33, 2, 1, "accent_d")
    c.r(19, 34, 2, 2, "accent")
    c.r(19, 36, 2, 6, "accent")
    c.r(18, 38, 4, 3, "accent")
    c.r(19, 41, 2, 1, "accent_d")
    c.r(18, 38, 1, 3, "accent_d")
    c.r(21, 38, 1, 3, "accent_l")
    # pocket square and buttons
    c.r(27, 37, 4, 1, "outfit_d")
    c.r(28, 36, 2, 1, "wh")
    c.p(29, 36, "st")
    _closet_mp(c, 16, 42, "accent_l")
    _closet_m(c, 9, 40, 4, 1, "outfit_d")


@part("outfit.sailor", "Sailor uniform", _PACK, ("outfit", "accent", "skin"))
def _outfit_sailor(c: Canvas, _f: str) -> None:
    c.r(8, 32, 24, 1, "outfit")
    c.r(6, 33, 28, 11, "outfit")
    c.r(7, 33, 1, 6, "outfit_l")
    # sleeves with cuff stripes, bare forearms
    _closet_m(c, 5, 34, 4, 5, "outfit")
    _closet_m(c, 5, 38, 4, 1, "accent")
    _closet_m(c, 5, 39, 3, 5, "skin")
    _closet_m(c, 5, 39, 1, 5, "skin_d")
    # skin showing in the V
    for i in range(4):
        c.r(16 + i, 32 + i, 8 - 2 * i, 1, "skin")
    # sailor collar bands
    for i in range(6):
        for (x0, x1) in ((10 + i, min(15 + i, 19)), ):
            c.r(x0, 32 + i, x1 - x0 + 1, 1, "wh")
            c.r(W - 1 - x1, 32 + i, x1 - x0 + 1, 1, "wh")
        c.p(12 + i, 32 + i, "accent")
        c.p(27 - i, 32 + i, "accent")
    # the stripe's last pixels meet the knot
    for i in range(6):
        c.p(10 + i, 32 + i, "st")
        c.p(29 - i, 32 + i, "st")
    # ribbon
    c.r(16, 37, 3, 3, "accent")
    c.r(21, 37, 3, 3, "accent")
    c.r(16, 37, 3, 1, "accent_l")
    c.r(21, 37, 3, 1, "accent_l")
    c.r(19, 38, 2, 2, "accent_d")
    c.r(17, 40, 2, 3, "accent_d")
    c.r(21, 40, 2, 3, "accent_d")
    # pleats
    for x in (11, 15, 24, 28):
        c.r(x, 41, 1, 3, "outfit_d")
    c.r(6, 43, 28, 1, "outfit_d")


@part("outfit.stripetee", "Striped tee", _PACK, ("outfit", "accent", "skin"))
def _outfit_stripetee(c: Canvas, _f: str) -> None:
    c.r(6, 33, 28, 11, "outfit")
    for y in range(34, 44, 4):
        c.r(6, y, 28, 2, "accent")
    # short sleeves (stripes run round) and bare arms
    _closet_m(c, 5, 34, 2, 5, "outfit")
    c.r(5, 36, 2, 2, "accent")
    c.r(33, 36, 2, 2, "accent")
    _closet_m(c, 5, 39, 3, 5, "skin")
    _closet_m(c, 5, 39, 1, 5, "skin_d")
    # boat neck
    c.r(14, 32, 12, 1, "outfit_d")
    c.r(15, 33, 10, 1, "outfit_d")
    c.r(16, 32, 8, 1, "skin")
    c.r(17, 33, 6, 1, "skin")
    c.r(7, 33, 1, 5, "outfit_l")
    c.r(6, 43, 28, 1, "outfit_d")


@part("outfit.turtleneck", "Turtleneck", _PACK, ("outfit", "accent"))
def _outfit_turtleneck(c: Canvas, _f: str) -> None:
    c.r(8, 32, 24, 1, "outfit")
    c.r(5, 33, 30, 11, "outfit")
    c.r(6, 33, 1, 11, "outfit_l")
    # the rolled neck, over the chin line but under the face
    c.r(14, 29, 12, 4, "outfit_l")
    c.r(13, 31, 14, 2, "outfit_l")
    for x in range(15, 25, 2):
        c.r(x, 29, 1, 4, "outfit")
    c.r(13, 33, 14, 1, "outfit_d")
    c.r(14, 32, 12, 1, "outfit")
    # arm seams, ribbing, a thin chest stripe
    _closet_m(c, 11, 34, 1, 10, "outfit_d")
    c.r(5, 37, 30, 1, "accent")
    c.r(5, 38, 30, 1, "accent_d")
    for x in range(13, 28, 2):
        c.r(x, 42, 1, 2, "outfit_d")


@part("outfit.armor", "Knight armour", _PACK, ("outfit", "accent"))
def _outfit_armor(c: Canvas, _f: str) -> None:
    # padding under the plates
    c.r(6, 34, 28, 10, "dk")
    c.r(7, 32, 26, 2, "dk")
    # pauldrons: domed, rimmed in gold, with a hanging lame
    for x in (4, 27):
        c.r(x + 1, 32, 8, 1, "outfit_l")
        c.r(x, 33, 9, 3, "outfit")
        c.r(x + 1, 36, 7, 2, "outfit_d")
        c.r(x + 2, 38, 5, 1, "outfit_d")
        c.r(x + 1, 35, 7, 1, "accent")
    c.r(5, 33, 4, 1, "outfit_l")
    c.r(28, 33, 3, 1, "outfit_l")
    c.r(6, 33, 1, 2, "st")
    # gorget
    c.r(13, 31, 14, 3, "outfit_d")
    c.r(14, 31, 12, 1, "outfit")
    # breastplate, tapering to the waist
    c.r(13, 34, 14, 4, "outfit")
    c.r(14, 38, 12, 3, "outfit")
    c.r(15, 41, 10, 2, "outfit")
    c.r(13, 34, 14, 1, "accent")
    c.r(13, 35, 2, 3, "outfit_l")
    c.r(14, 38, 1, 3, "outfit_l")
    c.r(25, 35, 2, 3, "outfit_d")
    c.r(25, 38, 1, 3, "outfit_d")
    c.r(24, 41, 1, 2, "outfit_d")
    c.r(19, 35, 2, 8, "outfit_d")
    c.r(18, 35, 1, 7, "outfit_l")
    # the crest: a gold diamond
    c.r(19, 36, 2, 1, "accent_l")
    c.r(18, 37, 4, 2, "accent")
    c.r(19, 39, 2, 1, "accent_d")
    c.p(19, 37, "accent_l")
    # belt and tassets
    c.r(14, 41, 12, 1, "accent_d")
    c.r(18, 41, 4, 1, "accent")
    _closet_m(c, 8, 40, 4, 4, "outfit_d")
    _closet_m(c, 8, 40, 4, 1, "accent")


@part("outfit.pyjamas", "Star pyjamas", _PACK, ("outfit", "accent"))
def _outfit_pyjamas(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(5, 33, 30, 11, "outfit")
    c.r(6, 33, 1, 11, "outfit_l")
    _closet_m(c, 11, 34, 1, 10, "outfit_d")
    # V neck with piping
    c.r(15, 31, 10, 1, "accent")
    for i in range(4):
        c.r(16 + i, 32 + i, 8 - 2 * i, 1, "skin")
        c.p(15 + i, 32 + i, "accent")
        c.p(24 - i, 32 + i, "accent")
    # placket and buttons
    c.r(19, 36, 2, 8, "outfit_d")
    for y in (37, 40, 43):
        c.r(19, y, 2, 1, "accent_l")
    # cuffs
    _closet_m(c, 5, 41, 5, 3, "accent")
    _closet_m(c, 5, 41, 5, 1, "accent_l")
    # stars
    for sx, sy, col in ((9, 36, "yl"), (31, 37, "st"), (14, 39, "st"), (26, 40, "yl"), (24, 36, "st"), (14, 34, "yl")):
        c.p(sx, sy, col)
        c.p(sx - 1, sy, col)
        c.p(sx + 1, sy, col)
        c.p(sx, sy - 1, col)
        c.p(sx, sy + 1, col)


@part("outfit.kimono", "Kimono", _PACK, ("outfit", "accent"))
def _outfit_kimono(c: Canvas, _f: str) -> None:
    c.r(8, 32, 24, 12, "outfit")
    # wide hanging sleeves
    _closet_m(c, 3, 33, 7, 11, "outfit")
    c.r(3, 34, 1, 10, "outfit_l")
    c.r(36, 34, 1, 10, "outfit_d")
    _closet_m(c, 9, 36, 1, 8, "outfit_d")
    _closet_m(c, 3, 42, 7, 2, "accent")
    _closet_m(c, 3, 42, 7, 1, "accent_l")
    # crossed collar: right panel over left
    c.r(15, 31, 10, 1, "wh")
    for i in range(4):
        c.r(17 + i, 32 + i, 6 - 2 * i, 1, "skin")
    for i in range(4):
        c.p(24 - i, 32 + i, "accent_d")
        c.p(23 - i, 32 + i, "accent")
    for i in range(7):
        c.p(15 + i, 32 + i, "accent_l")
        c.p(16 + i, 32 + i, "accent")
    # obi
    c.r(8, 38, 24, 4, "accent")
    c.r(8, 38, 24, 1, "accent_l")
    c.r(8, 41, 24, 1, "accent_d")
    c.r(23, 38, 6, 4, "accent_d")
    c.r(24, 39, 4, 2, "accent")
    c.r(24, 38, 4, 1, "accent_l")
    # blossoms
    for fx, fy in ((5, 37), (34, 38), (12, 35), (27, 34), (13, 43), (26, 43), (6, 40)):
        c.p(fx, fy, "pink")
        c.p(fx, fy - 1, "wh")
    for x in (12, 16, 21, 25):
        c.r(x, 42, 1, 2, "outfit_d")


# ---------------------------------------------------------------------------
# neck pieces (detail layer: x 15..24, y 28..38)

@part("neck.bowtie", "Bow tie", _PACK, ("accent",))
def _neck_bowtie(c: Canvas, _f: str) -> None:
    _closet_stamp(c, 14, 30, [
        ".lll.kk.lll.",
        "aaaaakkaaaaa",
        "aaaaakkaaaaa",
        ".ddd.kk.ddd.",
    ], {"l": "accent_l", "a": "accent", "d": "accent_d", "k": "accent_d"})
    # a stitched highlight on the knot
    c.p(19, 31, "accent")
    c.p(20, 31, "accent")


@part("neck.necktie", "Necktie", _PACK, ("accent",))
def _neck_necktie(c: Canvas, _f: str) -> None:
    _closet_stamp(c, 14, 31, [
        "....llll....",
        "....aaaa....",
        ".....dd.....",
        ".....aa.....",
        ".....aa.....",
        "....adda....",
        "....aaaa....",
        "....aaaa....",
        ".....dd.....",
    ], {"l": "accent_l", "a": "accent", "d": "accent_d"})


@part("neck.pendant", "Pendant", _PACK, ("accent",))
def _neck_pendant(c: Canvas, _f: str) -> None:
    _closet_stamp(c, 14, 30, [
        "..c......c..",
        "...c....c...",
        "....c..c....",
        ".....cc.....",
    ], {"c": "yl"}, edge=None)
    c.p(14, 30, "o")
    _closet_stamp(c, 14, 34, [
        ".....yy.....",
        "....qppr....",
        "....pwpr....",
        ".....rr.....",
    ], {"y": "yl", "q": "accent_l", "p": "accent", "r": "accent_d", "w": "wh"})


@part("neck.bandana", "Bandana", _PACK, ("accent",))
def _neck_bandana(c: Canvas, _f: str) -> None:
    _closet_stamp(c, 14, 30, [
        "llllllllllll",
        "aaaaaaaaaaaa",
        "daaaawwaaaad",
        ".daawaawaad.",
        "..daaaaaad..",
        "...daaaad...",
        "....daad....",
        ".....dd.....",
    ], {"l": "accent_l", "a": "accent", "d": "accent_d", "w": "wh"})


@part("neck.bellcollar", "Bell collar", _PACK, ("accent",))
def _neck_bellcollar(c: Canvas, _f: str) -> None:
    _closet_stamp(c, 14, 30, [
        "..lll..lll..",
        "..aaaaaaaa..",
        "....dddd....",
    ], {"l": "accent_l", "a": "accent", "d": "accent_d"})
    shade = (214, 160, 30)
    _closet_stamp(c, 14, 33, [
        ".....yy.....",
        "....yjyd....",
        "....yyyd....",
        "....dddd....",
        ".....kk.....",
    ], {"y": "yl", "j": "st", "d": shade, "k": "dk"})


@part("neck.pearls", "Pearl string", _PACK, ())
def _neck_pearls(c: Canvas, _f: str) -> None:
    shade = (196, 186, 226)
    _closet_stamp(c, 14, 30, [
        "hw........hw",
        "wd........wd",
        "..hw....hw..",
        "..wdhwhwwd..",
        "....wdwd....",
    ], {"h": "st", "w": "wh", "d": shade})


# ---- pack: Hats & Extras (extras) -----------------------------------------

PACK = "extras"
PACK_NAME = "Hats & Extras"


# ---------------------------------------------------------------------------
# helpers (all private, prefixed _extras_)

def _extras_row(c: Canvas, y: int, n: int, col: str, h: int = 1) -> None:
    """A row centred on the head: n pixels either side of the 19|20 seam (x = 20-n .. 19+n)."""
    c.r(20 - n, y, 2 * n, h, col)


def _extras_art(c: Canvas, x: int, y: int, rows: list[str], legend: dict[str, str]) -> set[tuple[int, int]]:
    """Draw ASCII rows: '.' is empty, any other char is looked up in legend. Returns the pixels drawn."""
    drawn: set[tuple[int, int]] = set()
    for dy, row in enumerate(rows):
        for dx, ch in enumerate(row):
            if ch != ".":
                c.p(x + dx, y + dy, legend[ch])
                drawn.add((x + dx, y + dy))
    return drawn


def _extras_halo(c: Canvas, drawn: set[tuple[int, int]]) -> None:
    """A dark edge around a floating piece, only on pixels that are still empty."""
    edge = set()
    for (x, y) in drawn:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (x + dx, y + dy)
            if n not in drawn and 0 <= n[0] < W and 0 <= n[1] < H and c.px[n[0], n[1]][3] == 0:
                edge.add(n)
    for (x, y) in edge:
        c.p(x, y, "o")


def _extras_mirror(rows: list[str]) -> list[str]:
    return [r[::-1] for r in rows]


# ---------------------------------------------------------------------------
# HATS

@part("hat.bucket", "Bucket hat", "extras", ("accent",))
def _hat_bucket(c: Canvas, _f: str) -> None:
    _extras_row(c, 2, 5, "accent")
    _extras_row(c, 3, 7, "accent")
    _extras_row(c, 4, 8, "accent", 4)
    _extras_row(c, 8, 8, "accent_d", 2)          # band
    _extras_row(c, 10, 11, "accent")
    _extras_row(c, 11, 12, "accent_d")
    c.r(14, 4, 3, 2, "accent_l")
    c.p(14, 3, "accent_l")
    c.r(11, 10, 3, 1, "accent_l")
    for x in (15, 19, 23):                       # stitching on the band
        c.p(x, 9, "accent")


@part("hat.witch", "Witch hat", "extras", ("accent",))
def _hat_witch(c: Canvas, _f: str) -> None:
    c.r(23, 0, 3, 1, "accent")                   # the bent tip
    c.r(20, 1, 5, 1, "accent")
    c.r(18, 2, 6, 1, "accent")
    for y, left in ((3, 16), (4, 15), (5, 14), (6, 13), (7, 13), (8, 12), (9, 12)):
        c.r(left, y, 40 - 2 * left, 1, "accent")
    c.r(18, 3, 2, 4, "accent_l")
    c.r(12, 8, 16, 2, "accent_d")                # band
    c.r(19, 8, 2, 2, "yl")                       # buckle
    c.p(19, 8, "wh")
    _extras_row(c, 10, 13, "accent")
    _extras_row(c, 11, 15, "accent_d")
    c.r(9, 10, 4, 1, "accent_l")


@part("hat.cowboy", "Cowboy hat", "extras", ("accent",))
def _hat_cowboy(c: Canvas, _f: str) -> None:
    c.r(12, 3, 7, 1, "accent")
    c.r(21, 3, 7, 1, "accent")
    c.r(19, 3, 2, 3, "accent_d")                 # the dent down the crown
    c.r(12, 4, 16, 1, "accent")
    c.r(12, 5, 7, 5, "accent")
    c.r(21, 5, 7, 5, "accent")
    c.r(19, 6, 2, 4, "accent")
    c.r(12, 8, 16, 2, "accent_d")                # band
    c.r(19, 8, 2, 1, "yl")
    c.r(14, 5, 2, 2, "accent_l")
    _extras_row(c, 10, 14, "accent")             # brim, curled up at the ends
    c.r(5, 9, 3, 1, "accent")
    c.r(32, 9, 3, 1, "accent")
    c.r(5, 8, 2, 1, "accent_l")
    c.r(33, 8, 2, 1, "accent_l")
    _extras_row(c, 11, 11, "accent_d")


@part("hat.catband", "Cat-ear band", "extras", ("accent",))
def _hat_catband(c: Canvas, _f: str) -> None:
    ear = [
        "XX...",
        "XXX..",
        "XXXX.",
        "XXXXX",
        "XXXXX",
    ]
    for x, rows in ((12, ear), (23, _extras_mirror(ear))):
        _extras_art(c, x, 3, rows, {"X": "accent"})
    # inner ear, in pink
    for x, y in ((12, 5), (13, 5), (12, 6), (13, 6), (14, 6), (12, 7), (13, 7), (14, 7)):
        c.p(x, y, "pink")
        c.p(39 - x, y, "pink")
    # the band over the hair and down behind the ears
    c.r(11, 8, 18, 2, "accent_d")
    c.r(10, 9, 1, 4, "accent_d")
    c.r(29, 9, 1, 4, "accent_d")
    c.r(14, 8, 3, 1, "accent_l")
    c.r(23, 8, 3, 1, "accent_l")


@part("hat.tophat", "Top hat", "extras", ("accent",))
def _hat_tophat(c: Canvas, _f: str) -> None:
    _extras_row(c, 1, 6, "accent")
    _extras_row(c, 2, 7, "accent", 7)
    _extras_row(c, 7, 7, "accent_d", 2)          # band
    c.r(14, 2, 2, 5, "accent_l")
    c.r(23, 7, 3, 1, "accent")                   # a notch of light on the band
    c.r(23, 8, 3, 1, "accent_l")
    _extras_row(c, 9, 10, "accent")
    _extras_row(c, 10, 11, "accent_d")


@part("hat.hood", "Hood up", "extras", ("accent",))
def _hat_hood(c: Canvas, _f: str) -> None:
    # a peaked cowl over the crown, thick sides framing the face, folds draping on the shoulders
    for y, n in ((0, 2), (1, 4), (2, 6), (3, 8), (4, 9), (5, 10), (6, 11)):
        _extras_row(c, y, n, "accent")
    _extras_row(c, 7, 12, "accent", 7)          # x8..31, y7..13
    c.r(6, 14, 6, 14, "accent")                 # sides, x6..11
    c.r(28, 14, 6, 14, "accent")                # x28..33
    c.r(5, 26, 8, 5, "accent")                  # the drape on the shoulders
    c.r(27, 26, 8, 5, "accent")
    # the lining round the opening (the face opening is x12..27, y14 down)
    c.r(12, 12, 16, 2, "accent_d")
    c.r(11, 14, 1, 13, "accent_d")
    c.r(28, 14, 1, 13, "accent_d")
    c.r(12, 12, 1, 1, "accent")
    c.r(27, 12, 1, 1, "accent")
    # shading and light
    c.r(19, 1, 2, 7, "accent_l")
    c.r(8, 8, 1, 10, "accent_l")
    c.r(31, 8, 1, 4, "accent_d")
    c.r(9, 18, 1, 8, "accent_d")
    c.r(30, 18, 1, 8, "accent_d")
    c.r(5, 30, 8, 1, "accent_d")
    c.r(27, 30, 8, 1, "accent_d")
    c.r(8, 26, 4, 1, "accent_d")
    c.r(28, 26, 4, 1, "accent_d")
    # drawstrings
    for x in (14, 25):
        c.r(x, 28, 1, 3, "wh")
        c.p(x, 31, "accent_l")


@part("hat.party", "Party hat", "extras", ("accent",))
def _hat_party(c: Canvas, _f: str) -> None:
    widths = [(2, 1), (3, 2), (4, 2), (5, 3), (6, 4), (7, 4), (8, 5), (9, 6), (10, 6), (11, 7), (12, 7)]
    for y, n in widths:
        _extras_row(c, y, n, "accent")
    for y, n in widths:
        if y in (4, 7, 10):
            _extras_row(c, y, n, "accent_d")
    c.r(18, 3, 1, 1, "accent_l")
    c.r(17, 6, 1, 1, "accent_l")
    c.r(16, 8, 1, 1, "accent_l")
    c.r(14, 11, 1, 1, "accent_l")
    for x, y in ((19, 6), (22, 8), (16, 9), (24, 11), (18, 12), (21, 12), (13, 12)):
        c.p(x, y, "wh")
    # the pompom
    c.r(19, 0, 2, 2, "yl")
    c.p(19, 0, "wh")
    # the elastic, down at each temple
    c.r(11, 13, 1, 3, "accent_d")
    c.r(28, 13, 1, 3, "accent_d")


@part("hat.beret", "Beret", "extras", ("accent",))
def _hat_beret(c: Canvas, _f: str) -> None:
    c.r(19, 2, 2, 2, "accent_d")                 # the stalk
    c.r(15, 4, 10, 1, "accent")
    c.r(12, 5, 16, 1, "accent")
    c.r(10, 6, 21, 1, "accent")
    c.r(9, 7, 23, 3, "accent")                   # slouched to the right
    c.r(10, 10, 21, 1, "accent")
    c.r(11, 11, 17, 1, "accent_d")
    c.r(11, 10, 17, 1, "accent_d")
    c.r(27, 10, 4, 1, "accent")
    c.r(12, 6, 5, 2, "accent_l")
    c.r(14, 5, 3, 1, "accent_l")
    c.r(27, 8, 4, 2, "accent_d")                 # the droop's shadow
    c.p(31, 9, "accent_d")


@part("hat.chef", "Chef hat", "extras", ("accent",))
def _hat_chef(c: Canvas, _f: str) -> None:
    shade = (206, 212, 232)
    c.r(15, 1, 10, 8, "wh")
    c.r(10, 3, 8, 6, "wh")
    c.r(22, 3, 8, 6, "wh")
    c.r(12, 2, 3, 1, "wh")
    c.r(25, 2, 3, 1, "wh")
    c.r(11, 9, 18, 1, "wh")
    # the pleats
    for x in (14, 19, 25):
        c.r(x, 4, 1, 5, shade)
    c.r(11, 8, 18, 1, shade)
    c.r(10, 6, 1, 2, shade)
    c.r(29, 6, 1, 2, shade)
    c.r(16, 2, 3, 1, "st")
    # the band
    c.r(12, 9, 16, 3, "accent")
    c.r(12, 11, 16, 1, "accent_d")
    c.r(14, 9, 3, 1, "accent_l")


@part("hat.viking", "Viking helmet", "extras", ("accent",))
def _hat_viking(c: Canvas, _f: str) -> None:
    bone = (244, 234, 200)
    bone_d = (196, 178, 140)
    for y, n in ((3, 5), (4, 7), (5, 8)):
        _extras_row(c, y, n, "accent")
    _extras_row(c, 6, 9, "accent", 3)
    c.r(15, 4, 3, 2, "accent_l")
    c.r(19, 3, 2, 6, "accent_l")                 # centre ridge
    c.r(11, 9, 18, 3, "accent_d")                # band
    c.r(11, 9, 18, 1, "accent")
    for x in (13, 17, 22, 26):                   # rivets
        c.p(x, 10, "yl")
    c.r(19, 12, 2, 2, "accent_d")                # short nose guard
    # horns: fat at the helmet, curling up to a point (left; the right is its mirror)
    horn = [
        "X......",
        "XX.....",
        "XXX....",
        "XXXX...",
        ".XXXX..",
        "..XXXXX",
        "..XXXXX",
        "...XXXX",
    ]
    for dy, row in enumerate(horn):
        for dx, ch in enumerate(row):
            if ch != ".":
                col = bone_d if (dx >= 4 and dy >= 5) else bone
                c.p(4 + dx, 3 + dy, col)
                c.p(35 - dx, 3 + dy, col)
    c.p(4, 3, "wh")
    c.p(35, 3, "wh")
    for dy in (4, 5):
        c.p(5 + (dy - 4), 3 + dy, "wh")
        c.p(34 - (dy - 4), 3 + dy, "wh")


# ---------------------------------------------------------------------------
# ACCESSORIES

@part("accessory.monocle", "Monocle", "extras", ())
def _accessory_monocle(c: Canvas, _f: str) -> None:
    gold, gold_d = "yl", (190, 140, 20)
    ring = [
        ".XXXX.",
        "X....X",
        "X....X",
        "X....X",
        "X....X",
        ".XXXX.",
    ]
    _extras_art(c, 21, 16, ring, {"X": gold})
    for x, y in ((21, 18), (21, 19), (26, 19), (26, 20), (22, 21), (25, 21)):
        c.p(x, y, gold_d)
    c.p(22, 16, "wh")
    # the chain: out of the ring's corner, swinging down to the collar
    for x, y in ((26, 21), (27, 22), (27, 23), (28, 24), (28, 25), (28, 26), (27, 27), (26, 28)):
        c.p(x, y, "yl" if (x + y) % 2 == 0 else gold_d)
    c.p(26, 28, gold_d)


@part("accessory.eyepatch", "Eyepatch", "extras", ())
def _accessory_eyepatch(c: Canvas, _f: str) -> None:
    patch = [
        ".XXXXXX.",
        "XXXXXXXX",
        "XXXXXXXX",
        "XXXXXXXX",
        "XXXXXXXX",
        ".XXXXXX.",
    ]
    # the strap runs up over the forehead to the other side and round the back
    for i in range(12):
        c.p(18 + i, 15 - (i * 5) // 11, "dk")
    for x, y in ((12, 16), (11, 15), (11, 14), (11, 13)):
        c.p(x, y, "dk")
    _extras_art(c, 12, 16, patch, {"X": "dk"})
    c.r(14, 17, 2, 1, (60, 52, 96))
    c.p(13, 17, (60, 52, 96))
    c.r(14, 20, 4, 1, (8, 5, 22))


@part("accessory.heartglasses", "Heart glasses", "extras", ("accent",))
def _accessory_heartglasses(c: Canvas, _f: str) -> None:
    heart = [
        ".XX...XX.",
        "XXXX.XXXX",
        "X..XXX..X",
        "X.......X",
        "X.......X",
        ".X.....X.",
        "..X...X..",
        "...X.X...",
        "....X....",
    ]
    _extras_art(c, 11, 14, heart, {"X": "accent"})
    _extras_art(c, 20, 14, _extras_mirror(heart), {"X": "accent"})
    # the shine on each rim and the arms back to the ears
    c.p(12, 15, "accent_l")
    c.p(27, 15, "accent_l")
    c.r(10, 16, 2, 1, "accent_d")
    c.r(28, 16, 2, 1, "accent_d")
    c.r(19, 15, 2, 1, "accent_d")


@part("accessory.glasses3d", "3D glasses", "extras", ())
def _accessory_glasses3d(c: Canvas, _f: str) -> None:
    red, red_d = (232, 48, 56), (150, 20, 40)
    cyan_d = (20, 130, 190)
    card = (236, 228, 214)
    for x, lens, lens_d in ((12, red, red_d), (21, "cyan", cyan_d)):
        # cardboard frame
        c.r(x, 16, 7, 1, card)
        c.r(x, 21, 7, 1, card)
        c.r(x, 16, 1, 6, card)
        c.r(x + 6, 16, 1, 6, card)
        # the lens, dithered so the eye shows through
        for yy in range(17, 21):
            for xx in range(x + 1, x + 6):
                if (xx + yy) % 2 == 0:
                    c.p(xx, yy, lens)
        c.p(x + 1, 21, lens_d)
        c.p(x + 5, 21, lens_d)
    c.r(19, 17, 2, 1, card)
    c.r(10, 17, 2, 1, card)
    c.r(28, 17, 2, 1, card)
    c.r(10, 18, 1, 1, (150, 140, 124))
    c.r(29, 18, 1, 1, (150, 140, 124))


@part("accessory.goggles", "Goggles up", "extras", ("accent",))
def _accessory_goggles(c: Canvas, _f: str) -> None:
    strap = "dk"
    c.r(9, 9, 22, 2, strap)
    lens = [
        ".XXXXX.",
        "XggggkX",
        "XgwgggX",
        "XggggkX",
        "XgggkkX",
        ".XXXXX.",
    ]
    key = {"X": "accent", "g": "cyan", "w": "wh", "k": (20, 130, 190)}
    _extras_art(c, 12, 7, lens, key)
    _extras_art(c, 21, 7, _extras_mirror(lens), key)
    c.r(19, 9, 2, 1, "accent_d")
    c.r(12, 7, 1, 1, "accent_l")
    c.r(27, 7, 1, 1, "accent_l")


@part("accessory.freckles", "Freckles", "extras", ("skin",))
def _accessory_freckles(c: Canvas, _f: str) -> None:
    for x, y in ((12, 22), (14, 23), (16, 22), (13, 21), (15, 24)):
        c.p(x, y, "skin_d")
        c.p(39 - x, y, "skin_d")
    c.p(19, 20, "skin_d")
    c.p(20, 20, "skin_d")


@part("accessory.whiskers", "Cat whiskers", "extras", ())
def _accessory_whiskers(c: Canvas, _f: str) -> None:
    # two whiskers a side fanning out from the nose, and a pink nose
    left = ((12, 21), (13, 22), (14, 22), (15, 22), (12, 26), (13, 25), (14, 25), (15, 24))
    for x, y in left:
        c.p(x, y, "dk")
        c.p(39 - x, y, "dk")
    c.r(19, 21, 2, 1, "pink")
    c.p(19, 22, "mc")
    c.p(20, 22, "mc")


@part("accessory.sparkles", "Sparkles", "extras", ())
def _accessory_sparkles(c: Canvas, _f: str) -> None:
    big = [
        "..Y..",
        "..Y..",
        "YYWYY",
        "..Y..",
        "..Y..",
    ]
    small = [
        ".Y.",
        "YWY",
        ".Y.",
    ]
    key = {"Y": "yl", "W": "wh"}
    cy = {"Y": "cyan", "W": "wh"}
    pk = {"Y": "pink", "W": "wh"}
    drawn: set[tuple[int, int]] = set()
    drawn |= _extras_art(c, 2, 8, big, key)
    drawn |= _extras_art(c, 33, 14, big, cy)
    drawn |= _extras_art(c, 34, 3, small, pk)
    drawn |= _extras_art(c, 5, 21, small, cy)
    drawn |= _extras_art(c, 3, 29, small, key)
    drawn |= _extras_art(c, 35, 25, small, key)
    _extras_halo(c, drawn)


@part("accessory.notes", "Music notes", "extras", ())
def _accessory_notes(c: Canvas, _f: str) -> None:
    note = [
        "..XXX",
        "..X.X",
        "..X..",
        "..X..",
        "XXX..",
        "XXX..",
    ]
    beam = [
        "..XXXXX",
        "..XXXXX",
        "..X...X",
        "..X...X",
        "XXX.XXX",
        "XXX.XXX",
    ]
    drawn: set[tuple[int, int]] = set()
    drawn |= _extras_art(c, 31, 6, beam, {"X": "pink"})
    drawn |= _extras_art(c, 3, 12, note, {"X": "cyan"})
    drawn |= _extras_art(c, 33, 21, note, {"X": "yl"})
    drawn |= _extras_art(c, 2, 22, [".X.", "XXX", ".X."], {"X": "st"})
    _extras_halo(c, drawn)


@part("accessory.orbpal", "Orb pal", "extras", ("accent",))
def _accessory_orbpal(c: Canvas, _f: str) -> None:
    pal = [
        "..XXXX..",
        ".XllXXXX",
        "XllXXXXX",
        "XlXXXXXX",
        "XXdXXdXX",
        "XXdXXdXX",
        "XXXXXXXX",
        ".XXXXXd.",
        "..dddd..",
    ]
    key = {"X": "accent", "l": "accent_l", "d": "accent_d"}
    drawn = _extras_art(c, 31, 8, pal, key)
    # the eyes
    for x, y in ((33, 12), (33, 13), (36, 12), (36, 13)):
        c.p(x, y, "dk")
    c.p(33, 12, "wh")
    c.p(36, 12, "wh")
    # a little glow sparkle
    drawn |= _extras_art(c, 30, 5, [".Y.", "YWY", ".Y."], {"Y": "yl", "W": "wh"})
    _extras_halo(c, drawn)


# ---- pack: Scenes (scenes) ------------------------------------------------

RGB = tuple[int, int, int]


# ---- helpers -----------------------------------------------------------------

def _scenes_dith(c: Canvas, x: int, y: int, w: int, h: int, a: RGB, b: RGB, phase: int = 0) -> None:
    """A checkerboard of a and b."""
    for yy in range(y, y + h):
        for xx in range(x, x + w):
            c.p(xx, yy, a if (xx + yy + phase) % 2 == 0 else b)


def _scenes_grad(c: Canvas, y0: int, y1: int, cols: list[RGB], x0: int = 0, x1: int = W) -> None:
    """Banded vertical gradient from y0 to y1 (exclusive), with a two-row dither between bands."""
    n = len(cols)
    span = y1 - y0
    for i, col in enumerate(cols):
        ya = y0 + span * i // n
        yb = y0 + span * (i + 1) // n
        c.r(x0, ya, x1 - x0, yb - ya, col)
        if i + 1 < n:
            nxt = cols[i + 1]
            for xx in range(x0, x1):
                if (xx + yb) % 2 == 0:
                    c.p(xx, yb - 1, nxt)
                if (xx + yb) % 2 == 1:
                    c.p(xx, yb, col)
                else:
                    c.p(xx, yb, nxt)


def _scenes_circle(c: Canvas, cx: int, cy: int, r: float, col: RGB) -> None:
    for yy in range(int(cy - r - 1), int(cy + r + 2)):
        for xx in range(int(cx - r - 1), int(cx + r + 2)):
            if (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r + 0.5:
                c.p(xx, yy, col)


def _scenes_hash(i: int, j: int = 0) -> int:
    n = (i * 73856093) ^ (j * 19349663) ^ 0x5BD1E995
    n = (n ^ (n >> 13)) * 1274126177 & 0xFFFFFFFF
    return n ^ (n >> 16)


def _scenes_pine(c: Canvas, cx: int, base: int, h: int, dark: RGB, light: RGB, trunk: RGB) -> None:
    """A tiered pine: widening tiers, light on the left rim."""
    c.r(cx, base - 2, 1, 2, trunk)
    if h > 12:
        c.r(cx - 1, base - 3, 3, 3, trunk)
    top = base - h
    for i in range(h - 2):
        t, j = divmod(i, 4)
        half = 1 + t + j // 2
        y = top + i
        c.r(cx - half, y, half * 2 + 1, 1, dark)
        if j in (0, 1):
            c.p(cx - half, y, light)
            c.p(cx - half + 1, y, light) if j == 0 and half > 2 else None


# ---- 1. forest clearing ----------------------------------------------------------

@part("backdrop.pines", "Pine Forest", "scenes", ())
def _backdrop_pines(c: Canvas, _f: str) -> None:
    _scenes_grad(c, 0, 32, [(16, 36, 58), (30, 62, 82), (56, 100, 100), (100, 144, 118)])
    # Moon and a few stars.
    _scenes_circle(c, 31, 6, 2.5, (236, 242, 214))
    c.p(32, 5, (196, 214, 190))
    for x, y in ((4, 3), (13, 2), (22, 5), (37, 12), (9, 9), (26, 1)):
        c.p(x, y, (190, 220, 220))
    # Distant ridge and the ground.
    for x in range(W):
        top = 30 + int(1.6 * math.sin(x / 4.0)) + (x % 7 == 0)
        c.r(x, top, 1, 34 - top, (40, 86, 78))
    c.r(0, 33, W, 11, (16, 38, 38))
    _scenes_dith(c, 0, 33, W, 1, (16, 38, 38), (40, 86, 78))
    _scenes_dith(c, 0, 40, W, 4, (16, 38, 38), (12, 30, 32))
    # Far pines, then the big ones framing the edges.
    for cx, base, h in ((11, 35, 14), (29, 35, 12), (15, 34, 9)):
        _scenes_pine(c, cx, base, h, (34, 76, 70), (52, 104, 86), (34, 28, 28))
    for cx, base, h in ((4, 42, 28), (36, 43, 31), (31, 40, 17)):
        _scenes_pine(c, cx, base, h, (8, 24, 30), (22, 62, 56), (40, 28, 26))
    # Fireflies.
    for x, y in ((9, 27), (24, 38), (33, 22), (2, 15)):
        c.p(x, y, (255, 230, 100))


# ---- 2. night city ---------------------------------------------------------------

@part("backdrop.city", "Night City", "scenes", ())
def _backdrop_city(c: Canvas, _f: str) -> None:
    _scenes_grad(c, 0, 36, [(14, 12, 40), (28, 20, 62), (52, 30, 84), (92, 48, 110)])
    for x, y in ((3, 2), (12, 4), (20, 1), (27, 5), (36, 3), (31, 9), (7, 9)):
        c.p(x, y, (200, 200, 240))
    _scenes_circle(c, 33, 7, 2, (240, 232, 200))
    back = (30, 22, 60)
    front = (18, 14, 38)
    lit = ((255, 214, 92), (255, 150, 80), (120, 220, 255))
    # (x, width, top, colour) back row then front row; the middle ones are low and dark.
    rows = [
        ((0, 7, 22), (7, 6, 30), (13, 7, 32), (20, 6, 31), (26, 6, 29), (32, 8, 20)),
        ((0, 8, 14), (8, 5, 34), (13, 6, 37), (19, 8, 36), (27, 4, 35), (31, 9, 12)),
    ]
    for ri, row in enumerate(rows):
        col = back if ri == 0 else front
        for bx, bw, top in row:
            c.r(bx, top, bw, H - top, col)
            if ri == 1 and bw >= 8:
                c.r(bx + bw // 2, top - 3, 1, 3, col)  # aerial
            edge = bx < 10 or bx + bw > 30
            for wy in range(top + 2, 40, 3):
                for wx in range(bx + 1, bx + bw - 1, 2):
                    h = _scenes_hash(wx, wy + ri * 50)
                    if edge and h % 3 == 0:
                        c.p(wx, wy, lit[h % 3 + (h >> 4) % 2 if False else (h >> 3) % 3])
                    elif not edge and h % 9 == 0:
                        c.p(wx, wy, (96, 70, 70))
    # The street glow along the bottom.
    _scenes_dith(c, 0, 40, W, 1, (18, 14, 38), (40, 24, 60))
    c.r(0, 41, W, 3, (24, 16, 44))


# ---- 3. beach sunset -------------------------------------------------------------

@part("backdrop.beach", "Beach Sunset", "scenes", ())
def _backdrop_beach(c: Canvas, _f: str) -> None:
    _scenes_grad(c, 0, 28, [(62, 44, 112), (118, 58, 128), (196, 84, 128), (240, 120, 108), (252, 168, 104)])
    # Sun, half set into the sea on the right.
    _scenes_circle(c, 35, 26, 5, (255, 222, 120))
    # Sea.
    _scenes_grad(c, 28, 37, [(96, 70, 150), (70, 62, 140), (50, 54, 124)])
    for x in range(30, 40):
        c.p(x, 28, (255, 222, 120))
    # Sun glitter on the water and wave crests.
    for x, y in ((33, 30), (37, 30), (35, 32), (31, 33), (36, 34), (34, 35)):
        c.r(x, y, 2, 1, (255, 190, 120))
    for x, y in ((3, 29), (12, 31), (20, 33), (8, 34), (16, 36), (37, 36)):
        c.r(x, y, 3, 1, (140, 120, 190))
    # Sand and foam.
    c.r(0, 37, W, 7, (222, 176, 122))
    _scenes_dith(c, 0, 37, W, 1, (222, 176, 122), (236, 224, 214))
    for x in range(W):
        if x % 3 != 1:
            c.p(x, 38, (236, 224, 214))
    _scenes_dith(c, 0, 40, W, 4, (222, 176, 122), (196, 146, 104))
    c.r(0, 43, W, 1, (170, 120, 90))
    # Palm on the left.
    trunk = (58, 36, 44)
    for x, y in ((3, 41), (3, 38), (3, 35), (3, 32), (4, 29), (4, 26), (4, 23), (5, 20), (5, 17)):
        c.r(x, y, 2, 3, trunk)
    leaf = (22, 34, 60)
    leaf2 = (44, 70, 96)
    cx, cy = 6, 16
    # Fronds: (dx, dy) steps from the crown, drooping to the left and up.
    fronds = (
        ((-1, 0), (-2, 0), (-3, 1), (-4, 2), (-5, 4), (-6, 6)),
        ((-1, -1), (-2, -2), (-3, -2), (-4, -2), (-5, -1), (-6, 1)),
        ((0, -1), (-1, -3), (-1, -4), (0, -5), (1, -5)),
        ((1, 0), (2, 0), (3, 1), (4, 2), (5, 4), (5, 6)),
        ((1, -1), (2, -2), (3, -3), (4, -3), (5, -2)),
    )
    for fr in fronds:
        for dx, dy in fr:
            c.p(cx + dx, cy + dy, leaf)
            c.p(cx + dx, cy + dy + 1, leaf)
            c.p(cx + dx, cy + dy - 1, leaf2) if dy > -3 else None
    c.p(5, 18, (150, 100, 60))
    c.p(7, 18, (150, 100, 60))
    # A little far sailboat.
    c.r(19, 29, 3, 1, (60, 40, 100))
    c.p(20, 28, (250, 220, 200))
    c.p(20, 27, (250, 220, 200))


# ---- 4. cafe window --------------------------------------------------------------

@part("backdrop.cafe", "Rainy Cafe", "scenes", ())
def _backdrop_cafe(c: Canvas, _f: str) -> None:
    wall = (66, 40, 40)
    c.fill(wall)
    _scenes_dith(c, 0, 0, W, 2, wall, (56, 34, 36))
    # Wainscot.
    c.r(0, 30, W, 14, (46, 28, 32))
    c.r(0, 30, W, 1, (96, 62, 48))
    for x in range(3, W, 8):
        c.r(x, 32, 1, 12, (54, 34, 38))
    # Window top right: night rain.
    wood = (126, 80, 54)
    c.r(28, 1, 12, 22, wood)
    c.r(29, 2, 10, 20, (22, 34, 66))
    _scenes_grad(c, 2, 22, [(20, 30, 62), (28, 42, 80), (40, 58, 98)], 29, 39)
    c.r(33, 2, 1, 20, wood)
    c.r(29, 11, 10, 1, wood)
    c.r(27, 22, 13, 2, (160, 108, 72))
    for x, y in ((30, 4), (31, 8), (35, 3), (36, 7), (38, 5), (30, 14), (35, 13), (37, 17), (31, 18), (35, 19), (38, 13)):
        c.p(x, y, (120, 160, 214))
        c.p(x, y + 1, (84, 120, 180))
    # A streetlamp blur outside.
    c.p(36, 20, (255, 214, 120))
    c.p(35, 20, (150, 110, 90))
    # Hanging lamp top left with a dithered glow.
    c.r(5, 0, 1, 7, (30, 20, 22))
    c.r(3, 7, 5, 2, (255, 220, 120))
    c.r(2, 6, 7, 1, (200, 120, 70))
    _scenes_dith(c, 0, 9, 11, 2, wall, (110, 70, 52))
    _scenes_dith(c, 1, 11, 9, 2, wall, (96, 60, 48), 1)
    _scenes_dith(c, 3, 13, 5, 1, wall, (84, 52, 44))
    # Shelf with cups and a plant.
    c.r(0, 20, 9, 1, (126, 80, 54))
    c.r(1, 17, 3, 3, (230, 220, 200))
    c.p(4, 18, (230, 220, 200))
    c.r(6, 18, 2, 2, (200, 120, 110))
    c.r(1, 14, 1, 3, (60, 120, 80))
    c.r(2, 15, 1, 2, (84, 150, 90))
    # Counter and a steaming mug on the right.
    c.r(0, 40, W, 4, (96, 58, 40))
    c.r(0, 40, W, 1, (150, 96, 64))
    c.r(34, 36, 4, 4, (236, 226, 206))
    c.p(38, 37, (236, 226, 206))
    c.r(35, 36, 2, 1, (110, 60, 44))
    for x, y in ((35, 33), (36, 31), (35, 29)):
        c.p(x, y, (140, 110, 100))


# ---- 5. deep sea -----------------------------------------------------------------

@part("backdrop.underwater", "Deep Sea", "scenes", ())
def _backdrop_underwater(c: Canvas, _f: str) -> None:
    _scenes_grad(c, 0, 44, [(34, 120, 160), (26, 96, 148), (22, 74, 130), (18, 56, 110), (14, 40, 88), (12, 32, 72)])
    # Light shafts from the top.
    for x0 in (2, 12, 26, 34):
        for y in range(0, 14):
            a = x0 + y // 2
            if (a + y) % 2 == 0:
                c.p(a, y, (60, 150, 186))
                c.p(a + 1, y, (60, 150, 186)) if y < 8 else None
    # Sea floor.
    for x in range(W):
        top = 41 + (x % 5 == 0) - (x % 7 == 3)
        c.r(x, top, 1, 44 - top, (40, 72, 92))
    _scenes_dith(c, 0, 42, W, 2, (40, 72, 92), (30, 56, 80))
    # Seaweed.
    for x, h, ph in ((2, 14, 0), (5, 9, 1), (36, 16, 1), (33, 10, 0), (38, 8, 0)):
        for i in range(h):
            c.p(x + (1 if (i // 3 + ph) % 2 else 0), 42 - i, (36, 140, 110) if i % 2 else (24, 108, 96))
    # Coral.
    for x, y in ((0, 40), (1, 39), (2, 40), (0, 38)):
        c.p(x, y, (230, 90, 130))
    for x, y in ((38, 40), (39, 39), (37, 40), (39, 37)):
        c.p(x, y, (236, 120, 100))
    # Fish: orange left, yellow right.
    def fish(x: int, y: int, d: int, body: RGB, fin: RGB) -> None:
        c.r(x, y, 4, 2, body)
        c.p(x + (3 if d > 0 else 0), y - 1, fin)
        c.p(x + (-1 if d > 0 else 4), y, fin)
        c.p(x + (-1 if d > 0 else 4), y + 1, fin)
        c.p(x + (2 if d > 0 else 1), y, (250, 250, 250))
        c.p(x + (3 if d > 0 else 0), y, (20, 20, 40))
    fish(3, 20, 1, (255, 150, 60), (255, 190, 90))
    fish(33, 12, -1, (255, 220, 90), (255, 160, 70))
    fish(5, 30, -1, (255, 130, 160), (255, 190, 200))
    # Bubbles.
    for x, y in ((8, 25), (9, 22), (7, 19), (35, 28), (34, 24), (36, 20), (31, 6), (4, 8), (3, 5), (37, 36)):
        c.p(x, y, (170, 226, 244))
    c.p(8, 24, (90, 170, 206))
    c.p(35, 27, (90, 170, 206))


# ---- 6. pink starry sky ----------------------------------------------------------

@part("backdrop.pinkstars", "Pink Starfall", "scenes", ())
def _backdrop_pinkstars(c: Canvas, _f: str) -> None:
    _scenes_grad(c, 0, 44, [(52, 28, 100), (92, 40, 128), (146, 56, 148), (206, 84, 164), (240, 126, 182), (250, 176, 204)])
    # Crescent moon, top left.
    _scenes_circle(c, 6, 6, 3.5, (255, 236, 220))
    _scenes_circle(c, 8, 5, 3, (92, 40, 128))
    # Stars: dots and a few sparkles near the edges.
    for x, y in ((14, 2), (24, 3), (37, 8), (2, 14), (36, 19), (4, 23), (38, 30), (2, 34), (12, 41), (28, 41), (35, 38), (31, 2)):
        c.p(x, y, (255, 244, 230))
    for sx, sy in ((33, 5), (3, 19), (36, 25), (5, 38)):
        c.p(sx, sy, (255, 250, 240))
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            c.p(sx + dx, sy + dy, (255, 214, 220))
    # Soft cloud wisps on the horizon edges.
    cl = (255, 200, 218)
    for x0, y0, w in ((0, 37, 8), (31, 35, 9), (30, 40, 10), (0, 41, 6)):
        c.r(x0, y0, w, 2, cl)
        c.r(x0 + 1, y0 - 1, w - 3, 1, cl)
        _scenes_dith(c, x0, y0 + 2, w, 1, (250, 176, 204), cl)


# ---- 7. lab ----------------------------------------------------------------------

@part("backdrop.lab", "Bubbling Lab", "scenes", ())
def _backdrop_lab(c: Canvas, _f: str) -> None:
    wall = (24, 52, 62)
    c.fill(wall)
    for x in range(0, W, 6):
        c.r(x, 0, 1, 40, (30, 62, 72))
    for y in range(0, 40, 6):
        c.r(0, y, W, 1, (30, 62, 72))
    wood = (112, 80, 58)

    def flask(x: int, y: int, w: int, h: int, liquid: RGB) -> None:
        c.r(x + 1, y - 2, w - 2, 2, (180, 210, 220))
        c.r(x, y, w, h, (150, 190, 204))
        c.r(x + 1, y + h // 2, w - 2, h - h // 2 - 1, liquid)
        c.p(x + 1, y + 1, (230, 246, 250))

    # Left shelf.
    c.r(0, 17, 10, 1, wood)
    flask(1, 12, 3, 5, (255, 90, 120))
    flask(6, 13, 3, 4, (90, 230, 150))
    c.r(0, 8, 8, 1, wood)
    c.r(1, 5, 2, 3, (120, 220, 255))
    c.r(4, 4, 2, 4, (255, 230, 100))
    # Right shelf.
    c.r(30, 14, 10, 1, wood)
    flask(31, 9, 4, 5, (180, 110, 255))
    flask(36, 10, 3, 4, (100, 230, 255))
    c.r(32, 6, 6, 1, wood)
    for i, col in enumerate(((255, 120, 150), (120, 230, 150), (255, 230, 100), (120, 200, 255))):
        c.r(32 + i * 2 - (1 if i == 0 else 0), 2, 1, 4, col)
    # Bench along the bottom, with a bubbling flask and beaker.
    c.r(0, 38, W, 6, (50, 42, 52))
    c.r(0, 38, W, 1, (150, 160, 170))
    flask(2, 30, 5, 8, (90, 240, 130))
    c.r(3, 27, 3, 2, (150, 190, 204))
    for x, y, col in ((3, 25, (150, 255, 180)), (5, 22, (120, 240, 160)), (3, 20, (150, 255, 180)), (4, 17, (120, 240, 160))):
        c.p(x, y, col)
    flask(33, 31, 5, 7, (255, 110, 200))
    c.r(36, 36, 3, 2, (255, 110, 200))
    for x, y in ((34, 28), (36, 26), (35, 23)):
        c.p(x, y, (255, 170, 220))
    _scenes_dith(c, 0, 39, W, 5, (50, 42, 52), (40, 34, 44))


# ---- 8. library ------------------------------------------------------------------

@part("backdrop.library", "Library", "scenes", ())
def _backdrop_library(c: Canvas, _f: str) -> None:
    wall = (44, 28, 38)
    c.fill(wall)
    for x in range(14, 27, 6):
        c.r(x, 0, 1, 40, (50, 32, 42))
    wood = (118, 78, 52)
    book_cols = [(168, 56, 64), (60, 100, 150), (214, 170, 70), (70, 130, 96), (130, 80, 150), (216, 120, 70), (230, 220, 200), (60, 60, 110)]

    def shelf(x0: int, x1: int) -> None:
        c.r(x0, 0, x1 - x0, 40, (34, 22, 30))
        for sy in (0, 10, 20, 30):
            by = sy + 9
            c.r(x0, by, x1 - x0, 1, wood)
            x = x0
            k = _scenes_hash(x0, sy) % 8
            while x < x1:
                bw = 1 + _scenes_hash(x, sy + 1) % 2
                bh = 5 + _scenes_hash(x, sy + 2) % 4
                if _scenes_hash(x, sy + 3) % 9 == 0:
                    x += 1  # a gap
                    continue
                col = book_cols[(k + x) % 8]
                c.r(x, by - bh, bw, bh, col)
                c.p(x, by - bh, tuple(min(255, v + 40) for v in col))
                x += bw
        c.r(x1 if x0 == 0 else x0 - 1, 0, 1, 40, wood)

    shelf(0, 9)
    shelf(31, 40)
    # Little lamp glow on the wall top middle.
    _scenes_dith(c, 15, 0, 10, 2, wall, (60, 40, 46))
    # Reading lamp and a rug on the floor.
    c.r(0, 40, W, 4, (88, 32, 46))
    c.r(0, 40, W, 1, (60, 36, 40))
    for x in range(0, W, 4):
        c.p(x, 42, (214, 170, 70))
        c.p(x + 2, 43, (214, 170, 70))
    c.r(35, 37, 1, 3, (214, 170, 70))
    c.r(34, 36, 3, 1, (255, 224, 140))


# ---- 9. neon alley ---------------------------------------------------------------

@part("backdrop.neonalley", "Neon Alley", "scenes", ())
def _backdrop_neonalley(c: Canvas, _f: str) -> None:
    c.fill((14, 10, 30))
    _scenes_grad(c, 0, 33, [(14, 10, 30), (18, 12, 38), (24, 16, 48)])
    # Brick walls either side, dithered.
    for x0, x1 in ((0, 10), (30, 40)):
        c.r(x0, 0, x1 - x0, 34, (30, 20, 50))
        for y in range(0, 34, 3):
            c.r(x0, y, x1 - x0, 1, (22, 14, 40))
            for x in range(x0 + (y // 3 % 2) * 2, x1, 5):
                c.p(x, y + 1, (22, 14, 40))
                c.p(x, y + 2, (22, 14, 40))
    pink, cy = (255, 79, 184), (34, 230, 255)
    pk_g, cy_g = (98, 30, 100), (20, 90, 120)
    # Pink vertical sign (left) with glow.
    _scenes_dith(c, 0, 4, 9, 17, (30, 20, 50), pk_g)
    c.r(2, 5, 5, 15, (14, 10, 30))
    c.r(2, 5, 5, 1, pink)
    c.r(2, 19, 5, 1, pink)
    c.r(2, 5, 1, 15, pink)
    c.r(6, 5, 1, 15, pink)
    for y in (8, 11, 14, 17):
        c.r(3, y, 3, 1, pink if y % 2 else (255, 200, 100))
    # Cyan sign (right), a bar and an arrow.
    _scenes_dith(c, 31, 8, 9, 8, (30, 20, 50), cy_g)
    c.r(32, 9, 7, 6, (14, 10, 30))
    c.r(32, 9, 7, 1, cy)
    c.r(32, 14, 7, 1, cy)
    c.r(32, 9, 1, 6, cy)
    c.r(38, 9, 1, 6, cy)
    c.r(34, 11, 3, 1, cy)
    c.p(36, 12, cy)
    c.p(35, 10, cy)
    # Pipe and a little yellow lamp.
    c.r(37, 20, 2, 14, (46, 36, 70))
    c.r(2, 24, 1, 10, (46, 36, 70))
    c.r(1, 24, 3, 1, (255, 214, 100))
    # Wet street with reflections.
    _scenes_grad(c, 34, 44, [(26, 18, 46), (20, 14, 38), (14, 10, 30)])
    c.r(0, 34, W, 1, (60, 40, 90))
    for x, y in ((3, 36), (3, 38), (4, 41), (2, 43)):
        c.r(x, y, 3, 1, (150, 50, 120))
    for x, y in ((34, 36), (35, 39), (33, 42)):
        c.r(x, y, 4, 1, (24, 120, 150))
    # Soft far glow in the middle.
    _scenes_dith(c, 15, 28, 10, 2, (24, 16, 48), (34, 22, 62))


# ---- 10. aurora over snow hills -----------------------------------------------------

@part("backdrop.aurora", "Aurora Hills", "scenes", ())
def _backdrop_aurora(c: Canvas, _f: str) -> None:
    _scenes_grad(c, 0, 36, [(6, 10, 30), (10, 18, 44), (14, 28, 62), (20, 42, 84)])
    # Ribbons: bright at the sides, faint in the middle.
    ramp = [(120, 250, 180), (70, 220, 160), (44, 170, 160), (50, 120, 170), (90, 84, 190)]
    for x in range(W):
        edge = abs(x - 19.5) / 19.5  # 0 centre .. 1 edge
        top = int(5 + 3 * math.sin(x / 5.0) + 1.5 * math.sin(x / 2.3 + 1))
        length = 4 + int(9 * edge)
        for dy in range(length):
            k = dy * len(ramp) // length
            col = ramp[k]
            # dither across band joins and the fading tail
            if (dy * len(ramp)) % length < len(ramp) and dy > 0 and (x + dy) % 2 == 0 and k > 0:
                col = ramp[k - 1]
            if dy >= length - 2 and (x + dy) % 2 == 0:
                continue
            if edge < 0.5:
                col = tuple(v * 2 // 5 + 12 for v in col)
            c.p(x, top + dy, col)
    for x, y in ((3, 1), (11, 2), (22, 1), (29, 3), (37, 2), (7, 20), (34, 19), (16, 17), (26, 14), (1, 14)):
        c.p(x, y, (210, 230, 255))
    # Far hills, then snow hills in front.
    for x in range(W):
        top = 31 + int(2.5 * math.sin(x / 6.0 + 1))
        c.r(x, top, 1, 44 - top, (40, 56, 108))
        if x % 2 == 0:
            c.p(x, top, (64, 84, 140))
    for x in range(W):
        top = 35 + int(3 * math.sin(x / 7.0 + 3.5)) + (1 if 12 < x < 28 else 0)
        c.r(x, top, 1, 44 - top, (150, 172, 214))
        c.p(x, top, (214, 228, 248))
        if top + 2 < 44:
            _scenes_dith(c, x, top + 2, 1, 2, (150, 172, 214), (120, 142, 190), x)
    c.r(0, 41, W, 3, (96, 116, 170))
    _scenes_dith(c, 0, 40, W, 1, (150, 172, 214), (96, 116, 170))
    # A couple of tiny dark pines on the hills.
    for cx, base, h in ((4, 38, 9), (36, 38, 11), (32, 37, 6)):
        _scenes_pine(c, cx, base, h, (14, 28, 56), (30, 50, 90), (30, 30, 50))


# ---- pack: Winter Holiday (holiday) ---------------------------------------

PACK = "holiday"
PACK_NAME = "Winter Holiday"

# One-off colours (nothing here is a recolour key).
_HOLIDAY_GREEN = (46, 150, 72)
_HOLIDAY_GREEN_D = (26, 98, 56)
_HOLIDAY_RED = (222, 52, 60)
_HOLIDAY_RED_D = (150, 28, 44)
_HOLIDAY_FUR_S = (196, 212, 234)   # shaded fur / snow
_HOLIDAY_BROWN = (122, 78, 44)
_HOLIDAY_GOLD = (255, 214, 64)


# ---------------------------------------------------------------------------
# helpers (all private, prefixed _holiday_)

def _holiday_art(c: Canvas, x: int, y: int, rows: list[str], legend: dict[str, object], mirror: bool = False) -> set[tuple[int, int]]:
    """ASCII rows, '.' is empty. With mirror=True the art is also drawn flipped about the 19|20 seam."""
    drawn: set[tuple[int, int]] = set()
    for dy, row in enumerate(rows):
        for dx, ch in enumerate(row):
            if ch == ".":
                continue
            col = legend[ch]
            c.p(x + dx, y + dy, col)  # type: ignore[arg-type]
            drawn.add((x + dx, y + dy))
            if mirror:
                c.p(W - 1 - (x + dx), y + dy, col)  # type: ignore[arg-type]
                drawn.add((W - 1 - (x + dx), y + dy))
    return drawn


def _holiday_spans(c: Canvas, spans: list[tuple[int, int, int]], base: str, light: str | None = None, dark: str | None = None) -> None:
    """Rows of (y, x0, x1): the body in base, the first pixel in light, the last two in dark."""
    for y, x0, x1 in spans:
        c.r(x0, y, x1 - x0 + 1, 1, base)
        if light:
            c.p(x0, y, light)
        if dark:
            c.p(x1, y, dark)
            if x1 - x0 > 4:
                c.p(x1 - 1, y, dark)


def _holiday_halo(c: Canvas, drawn: set[tuple[int, int]]) -> None:
    """A dark edge around a floating piece, only on pixels that are still empty."""
    edge = set()
    for (x, y) in drawn:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (x + dx, y + dy)
            if n not in drawn and 0 <= n[0] < W and 0 <= n[1] < H and c.px[n[0], n[1]][3] == 0:
                edge.add(n)
    for x, y in edge:
        c.p(x, y, "o")


def _holiday_rib(x: int) -> str:
    """Knit ribbing, symmetric about the seam: x%4 in (1,2) is the lit rib."""
    return "accent" if x % 4 in (1, 2) else "accent_d"


def _holiday_pom(c: Canvas, cx: int, y: int) -> None:
    """A 5x5 white pom-pom, left edge at cx, top at y, shaded low right."""
    for dy, (a, b) in enumerate(((1, 3), (0, 4), (0, 4), (0, 4), (1, 3))):
        c.r(cx + a, y + dy, b - a + 1, 1, "wh")
    c.r(cx + 3, y + 2, 2, 2, _HOLIDAY_FUR_S)
    c.p(cx + 2, y + 4, _HOLIDAY_FUR_S)
    c.p(cx + 1, y + 1, "st")


# ---------------------------------------------------------------------------
# hats

@part("hat.santa", "Santa hat", "holiday", ("accent",))
def _hat_santa(c: Canvas, _f: str) -> None:
    # The red cone, leaning and slumping to the right, with a pom-pom hanging beside the head.
    spans = [(3, 17, 22), (4, 15, 24), (5, 14, 26), (6, 13, 28), (7, 13, 30), (8, 12, 32), (9, 12, 32),
             (10, 30, 33), (11, 31, 33)]
    for y, x0, x1 in spans:
        c.r(x0, y, x1 - x0 + 1, 1, "accent")
        c.p(x0, y, "accent_l")
        c.p(x1, y, "accent_d")
        if x1 - x0 > 5:
            c.p(x1 - 1, y, "accent_d")
    c.r(15, 5, 3, 1, "accent_l")
    c.r(17, 3, 2, 1, "accent_l")
    # Fur trim over the brow.
    c.r(10, 9, 22, 4, "wh")
    c.r(10, 12, 20, 1, _HOLIDAY_FUR_S)
    for x in (13, 17, 22, 26):
        c.p(x, 11, _HOLIDAY_FUR_S)
    c.p(10, 12, "wh")
    c.p(29, 12, "wh")
    _holiday_pom(c, 30, 11)


@part("hat.antlers", "Reindeer antlers", "holiday", ("accent",))
def _hat_antlers(c: Canvas, _f: str) -> None:
    left = [
        "..L......",
        "..LA.....",
        ".L.AA..L.",
        ".A.AA..A.",
        "..A.AAA..",
        "...AAD...",
        ".....AD..",
        ".....AD..",
        "......AD.",
    ]
    _holiday_art(c, 7, 0, left, {"L": "accent_l", "A": "accent", "D": "accent_d"}, mirror=True)
    # The headband across the hair, with a little bell at each end.
    c.r(10, 9, 20, 1, "accent")
    c.r(10, 10, 20, 1, "accent_d")
    c.r(15, 9, 3, 1, "accent_l")
    c.r(22, 9, 3, 1, "accent_l")
    for x in (10, 28):
        c.r(x, 11, 2, 2, "yl")
        c.p(x, 11, "wh")
        c.p(x + 1, 12, "dk")


@part("hat.elf", "Elf hat", "holiday", ("accent", "outfit"))
def _hat_elf(c: Canvas, _f: str) -> None:
    # A tall cone in the outfit colour, the tip curling over to the right with a bell on the end.
    spans = [(1, 24, 29), (2, 20, 29), (3, 16, 27), (4, 13, 27), (5, 12, 28), (6, 12, 28), (7, 11, 28), (8, 11, 28)]
    _holiday_spans(c, spans, "outfit", "outfit_l", "outfit_d")
    c.r(12, 8, 17, 1, "outfit_d")
    c.r(14, 5, 2, 2, "outfit_l")
    c.r(18, 3, 3, 1, "outfit_l")
    # The bell.
    c.r(29, 3, 3, 3, "yl")
    c.p(29, 3, "wh")
    c.p(30, 5, "dk")
    # The zig-zag trim: a lit band over triangles hanging from it.
    c.r(10, 9, 20, 1, "accent_d")
    for i in range(5):
        x = 10 + i * 4
        col = "accent" if i % 2 == 0 else "accent_l"
        c.r(x, 10, 4, 1, col)
        c.r(x, 11, 4, 1, col)
        c.r(x + 1, 12, 2, 1, col)


@part("hat.snow_beanie", "Snowflake beanie", "holiday", ("accent",))
def _hat_snow_beanie(c: Canvas, _f: str) -> None:
    for y, x0, x1 in ((3, 15, 24), (4, 12, 27), (5, 11, 28)):
        c.r(x0, y, x1 - x0 + 1, 1, "accent")
    c.r(10, 6, 20, 4, "accent")
    c.r(10, 9, 20, 1, "accent_d")
    c.r(12, 4, 3, 1, "accent_l")
    # The knit cuff, ribbed.
    for x in range(10, 30):
        c.r(x, 10, 1, 3, _holiday_rib(x))
    c.r(10, 10, 20, 1, "accent_l")
    # Snowflakes knitted in white: two pluses and a little diamond between them.
    for cx in (14, 25):
        for dx, dy in ((0, 0), (-1, 0), (1, 0), (0, -1), (0, 1)):
            c.p(cx + dx, 7 + dy, "wh")
    c.p(19, 6, "wh")
    c.p(20, 6, "wh")
    c.p(18, 7, "wh")
    c.p(21, 7, "wh")
    c.p(19, 8, "wh")
    c.p(20, 8, "wh")
    c.p(17, 5, "st")
    c.p(22, 5, "st")
    c.p(11, 8, "st")
    c.p(28, 8, "st")
    # The pom.
    _holiday_pom(c, 17, 0)
    c.r(18, 0, 4, 1, "wh")


# ---------------------------------------------------------------------------
# neck

@part("neck.candy_scarf", "Candy scarf", "holiday", ("accent",))
def _neck_candy_scarf(c: Canvas, _f: str) -> None:
    def stripe(x: int, y: int) -> str:
        return "accent" if ((x + y) // 3) % 2 == 0 else "wh"

    # The wrap round the neck.
    c.r(16, 28, 8, 1, "o")
    for y in range(29, 33):
        c.p(15, y, "o")
        c.p(24, y, "o")
        for x in range(16, 24):
            c.p(x, y, stripe(x, y))
    c.p(15, 28, "o")
    c.p(24, 28, "o")
    c.r(15, 33, 10, 1, "o")
    # A short tail, left.
    for y in range(33, 37):
        c.p(16, y, "o")
        c.p(19, y, "o")
        for x in range(17, 19):
            c.p(x, y, stripe(x, y))
    c.r(16, 37, 4, 1, "o")
    # The knot, offset to the right.
    c.r(19, 31, 5, 4, "o")
    for y in range(32, 34):
        for x in range(20, 24):
            c.p(x, y, "accent_d" if y == 33 else "accent")
    c.p(20, 32, "accent_l")
    c.p(21, 32, "wh")
    c.r(20, 34, 4, 1, "accent_d")
    c.p(19, 31, "o")
    # The long tail hanging from the knot.
    for y in range(35, 39):
        c.p(19, y, "o")
        c.p(24, y, "o")
        for x in range(20, 24):
            c.p(x, y, stripe(x, y))
    c.p(24, 34, "o")
    c.p(24, 33, "o")
    c.p(24, 32, "o")
    # Fringe.
    for x, col in ((20, "wh"), (21, "o"), (22, "accent"), (23, "o")):
        c.p(x, 39, col)
    c.p(19, 39, "o")
    c.p(24, 39, "o")
    c.r(20, 40, 4, 1, "o")


# ---------------------------------------------------------------------------
# outfits

@part("outfit.xmas_sweater", "Ugly Christmas sweater", "holiday", ("outfit", "accent"))
def _outfit_xmas_sweater(c: Canvas, _f: str) -> None:
    c.r(5, 35, 30, 9, "outfit")
    c.r(7, 32, 26, 3, "outfit")
    # Ribbed crew collar.
    for x in range(13, 27):
        c.p(x, 31, _holiday_rib(x))
        c.p(x, 32, _holiday_rib(x))
    c.r(13, 33, 14, 1, "outfit_d")
    # A zig-zag fair-isle yoke.
    for x in range(8, 32):
        c.p(x, 34, "wh" if x % 4 in (0, 3) else "outfit_d")
        c.p(x, 35, "outfit_d" if x % 4 in (0, 3) else "wh")
    # Sleeve seams and light on the left shoulder.
    c.r(9, 36, 1, 8, "outfit_d")
    c.r(30, 36, 1, 8, "outfit_d")
    c.r(6, 36, 1, 4, "outfit_l")
    # The tree.
    c.r(19, 36, 2, 1, _HOLIDAY_GOLD)
    c.r(19, 37, 2, 1, _HOLIDAY_GREEN)
    c.r(18, 38, 4, 1, _HOLIDAY_GREEN)
    c.r(17, 39, 6, 1, _HOLIDAY_GREEN)
    c.r(16, 40, 8, 1, _HOLIDAY_GREEN)
    c.r(21, 38, 1, 1, _HOLIDAY_GREEN_D)
    c.r(21, 39, 2, 1, _HOLIDAY_GREEN_D)
    c.r(22, 40, 2, 1, _HOLIDAY_GREEN_D)
    c.r(19, 41, 2, 1, _HOLIDAY_BROWN)
    c.p(18, 39, _HOLIDAY_RED)
    c.p(20, 38, _HOLIDAY_GOLD)
    c.p(17, 40, _HOLIDAY_GOLD)
    c.p(21, 40, _HOLIDAY_RED)
    c.p(23, 40, _HOLIDAY_GOLD)
    # Snowflakes either side.
    for cx in (12, 27):
        for dx, dy in ((0, 0), (-1, 0), (1, 0), (0, -1), (0, 1)):
            c.p(cx + dx, 38 + dy, "wh")
        for dx, dy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
            c.p(cx + dx, 38 + dy, "cyan")
    # Little reindeer-red and gold dots along the hem band.
    for x in (11, 14, 25, 28):
        c.p(x, 41, _HOLIDAY_RED if x in (11, 28) else _HOLIDAY_GOLD)
    # Ribbed hem and cuffs.
    for x in range(5, 35):
        c.r(x, 42, 1, 2, _holiday_rib(x))
    for x in list(range(5, 9)) + list(range(31, 35)):
        c.r(x, 40, 1, 4, _holiday_rib(x))
    c.r(5, 40, 4, 1, "accent_l")
    c.r(31, 40, 4, 1, "accent_l")


@part("outfit.winter_coat", "Winter parka", "holiday", ("outfit", "accent"))
def _outfit_winter_coat(c: Canvas, _f: str) -> None:
    c.r(4, 35, 32, 9, "outfit")
    c.r(6, 32, 28, 3, "outfit")
    # Puffy quilted panels: dark seams, a light catch on the left of each panel.
    for y in (37, 41):
        c.r(5, y, 30, 1, "outfit_d")
    for y in (34, 38):
        c.r(7, y, 4, 1, "outfit_l")
    c.r(7, 42, 4, 1, "outfit_l")
    c.r(5, 35, 1, 2, "outfit_l")
    c.r(9, 35, 1, 9, "outfit_d")
    c.r(30, 35, 1, 9, "outfit_d")
    # Cuffs of the sleeves in the accent.
    c.r(4, 42, 5, 2, "accent")
    c.r(31, 42, 5, 2, "accent")
    c.r(4, 42, 5, 1, "accent_l")
    c.r(31, 42, 5, 1, "accent_l")
    # The zipper with its pull, and toggles either side.
    for y in range(35, 44):
        c.p(19, y, "wh" if y % 2 else "dk")
        c.p(20, y, "dk" if y % 2 else "wh")
    c.r(19, 35, 2, 2, "yl")
    c.p(19, 36, "accent_d")
    for x0 in (14, 23):
        c.r(x0, 39, 4, 1, "accent_d")
        c.r(x0, 38, 4, 1, "accent")
    c.p(17, 38, "accent_l")
    c.p(23, 38, "accent_l")
    # The fur-trimmed hood, bunched round the neck in a V.
    fur = [(29, 13, 15), (29, 24, 26), (30, 12, 16), (30, 23, 27), (31, 11, 16), (31, 23, 28), (32, 10, 17), (32, 22, 29),
           (33, 10, 18), (33, 21, 29), (34, 11, 19), (34, 20, 28), (35, 12, 18), (35, 21, 27)]
    for y, x0, x1 in fur:
        c.r(x0, y, x1 - x0 + 1, 1, "wh")
    for y, x0, x1 in fur:
        for x in range(x0, x1 + 1):
            if (x * 3 + y * 5) % 7 == 0:
                c.p(x, y, _HOLIDAY_FUR_S)
        c.p(x1 if x0 < 20 else x0, y, _HOLIDAY_FUR_S)


# ---------------------------------------------------------------------------
# backdrops

def _holiday_pine(c: Canvas, cx: int, top: int, tiers: int, snow: bool = True) -> None:
    """A snowy pine: stacked triangles, trunk, and a snow cap on every tier."""
    dark = (16, 62, 56)
    mid = (28, 96, 78)
    y = top
    for t in range(tiers):
        h = 4
        for dy in range(h):
            hw = 1 + dy + t
            c.r(cx - hw, y + dy, 2 * hw + 1, 1, mid)
            c.p(cx + hw, y + dy, dark)
            c.p(cx + hw - 1, y + dy, dark)
            if snow and dy == 0:
                c.r(cx - hw + 1, y + dy, 2 * hw - 1, 1, (214, 232, 248))
            elif snow and dy == 1:
                c.p(cx - hw, y + dy, (214, 232, 248))
        y += 3
    c.r(cx, y + 1, 1, 2, _HOLIDAY_BROWN)
    c.r(cx - 1, y + 1, 1, 2, _HOLIDAY_BROWN)


@part("backdrop.snowfall", "Snowfall", "holiday")
def _backdrop_snowfall(c: Canvas, _f: str) -> None:
    # Night sky in four soft bands.
    for y in range(H):
        if y < 9:
            col = (8, 10, 34)
        elif y < 18:
            col = (13, 19, 54)
        elif y < 27:
            col = (21, 31, 80)
        else:
            col = (32, 46, 104)
        c.r(0, y, W, 1, col)
    # A few stars and the moon, top right.
    for x, y in ((4, 2), (14, 4), (24, 1), (8, 9), (36, 12), (2, 15)):
        c.p(x, y, "st")
    for x, y in ((18, 6), (29, 4)):
        c.p(x, y, (120, 140, 200))
    for yy in range(2, 11):
        for xx in range(30, 38):
            if math.hypot(xx - 33.5, yy - 6) <= 3.8 and math.hypot(xx - 35.3, yy - 5) > 3.4:
                c.p(xx, yy, (255, 244, 190))
    # Far hills.
    for x in range(W):
        top = 31 + round(2 * math.sin(x * 0.32) + 1.5 * math.sin(x * 0.13 + 1))
        c.r(x, top, 1, H - top, (58, 76, 132))
    # The cabin on the left hill, its window aglow.
    c.r(1, 27, 8, 5, (88, 54, 44))
    c.r(1, 27, 8, 1, (70, 42, 36))
    for dy in range(3):
        c.r(0 + dy, 25 + 2 - dy, 10 - 2 * dy, 1, (232, 242, 252))
    c.r(1, 27, 8, 1, (214, 232, 248))
    c.r(3, 29, 2, 2, "yl")
    c.p(3, 29, (255, 246, 170))
    c.r(6, 29, 2, 3, (60, 34, 30))
    c.r(6, 22, 1, 3, (88, 54, 44))
    c.r(6, 21, 1, 1, (214, 232, 248))
    # Pines on the right.
    _holiday_pine(c, 35, 16, 3)
    _holiday_pine(c, 31, 24, 2)
    # Near drifts, pale, only the edges show.
    for x in range(W):
        top = 37 + round(1.2 * math.sin(x * 0.5))
        c.r(x, top, 1, H - top, (200, 220, 242))
        c.p(x, top, (232, 244, 255))
        c.r(x, top + 3, 1, H - top - 3, (150, 176, 214))
    # Falling flakes: thick at the edges, a few faint ones over the middle.
    for x, y in ((1, 6), (7, 2), (5, 12), (9, 17), (2, 20), (7, 24), (38, 1), (34, 10), (30, 14), (37, 22),
                 (32, 5), (9, 31), (3, 34), (37, 28), (8, 7)):
        c.p(x, y, "wh")
    for x, y in ((12, 3), (27, 8), (23, 2), (16, 1), (29, 20), (10, 28), (30, 29), (6, 15), (35, 17), (4, 9)):
        c.p(x, y, (150, 170, 220))


@part("backdrop.tree_lights", "Tree lights", "holiday")
def _backdrop_tree_lights(c: Canvas, _f: str) -> None:
    wall = (56, 30, 46)
    # Wall with faint wallpaper stripes, skirting and a wood floor.
    c.r(0, 0, W, 35, wall)
    for x in range(2, W, 6):
        c.r(x, 0, 1, 34, (63, 35, 51))
    c.r(0, 33, W, 2, (118, 76, 52))
    c.r(0, 35, W, 9, (88, 54, 40))
    for y in (38, 41):
        c.r(0, y, W, 1, (72, 44, 34))
    for x in range(0, W, 7):
        c.r(x, 35, 1, 9, (72, 44, 34))
    # Fireplace glow on the right wall (a dithered halo).
    for y in range(14, 34):
        for x in range(24, W):
            d = math.hypot(x - 36, (y - 30) * 0.8)
            if d < 9 and (x + y) % 2 == 0:
                c.p(x, y, (96, 48, 44))
            elif d < 6:
                c.p(x, y, (96, 48, 44))
    # The fireplace: brick, mantel, firebox, flames, logs.
    c.r(32, 19, 8, 16, (142, 66, 54))
    for y in range(20, 34, 2):
        c.r(32, y, 8, 1, (112, 50, 44))
    c.r(30, 17, 10, 2, (176, 128, 80))
    c.r(30, 17, 10, 1, (206, 160, 104))
    c.r(34, 27, 6, 8, (24, 12, 16))
    c.r(35, 31, 4, 3, (255, 144, 40))
    c.r(36, 29, 2, 4, (255, 144, 40))
    c.r(36, 31, 2, 2, _HOLIDAY_GOLD)
    c.p(37, 28, (255, 90, 30))
    c.r(34, 34, 6, 1, _HOLIDAY_BROWN)
    # A stocking on the mantel.
    c.r(33, 19, 2, 1, "wh")
    c.r(33, 20, 2, 3, _HOLIDAY_RED)
    c.r(33, 23, 3, 1, _HOLIDAY_RED)
    c.p(35, 24, _HOLIDAY_RED_D)
    # The tree on the left, cut off by the edge: three tiers, a star, coloured lights.
    cx = 1
    for top, h, mx in ((6, 8, 4), (12, 9, 6), (20, 11, 8)):
        for dy in range(h):
            hw = 1 + dy * (mx - 1) // (h - 1)
            c.r(max(0, cx - hw), top + dy, cx + hw - max(0, cx - hw) + 1, 1, _HOLIDAY_GREEN_D)
            c.r(max(0, cx - hw), top + dy, max(0, hw - 1), 1, _HOLIDAY_GREEN)
    c.r(0, 31, 3, 4, _HOLIDAY_BROWN)
    c.r(0, 3, 3, 3, _HOLIDAY_GOLD)
    c.p(2, 3, "wh")
    lights = [((2, 9), _HOLIDAY_RED), ((0, 11), "yl"), ((4, 14), "cyan"), ((1, 16), "pink"), ((5, 18), _HOLIDAY_RED),
              ((2, 22), "yl"), ((6, 23), "cyan"), ((0, 25), _HOLIDAY_RED), ((4, 27), "pink"), ((7, 29), "yl"),
              ((2, 30), "cyan"), ((3, 20), "pink"), ((5, 12), "yl")]
    for (x, y), col in lights:
        c.p(x, y, col)
    # Presents under the tree and on the right.
    c.r(0, 38, 4, 5, _HOLIDAY_RED)
    c.r(1, 38, 1, 5, "wh")
    c.r(0, 40, 4, 1, "wh")
    c.r(0, 36, 2, 2, (50, 120, 210))
    c.r(36, 36, 4, 7, _HOLIDAY_GREEN)
    c.r(37, 36, 1, 7, _HOLIDAY_RED)
    c.r(36, 39, 4, 1, _HOLIDAY_RED)
    c.r(35, 41, 1, 2, _HOLIDAY_GOLD)
    c.r(33, 40, 2, 3, "purple")


# ---------------------------------------------------------------------------
# accessory

@part("accessory.snowflakes", "Snowflakes", "holiday")
def _accessory_snowflakes(c: Canvas, _f: str) -> None:
    big = [
        "c.w.c",
        ".sws.",
        "wwcww",
        ".sws.",
        "c.w.c",
    ]
    small = [
        ".w.",
        "wcw",
        ".w.",
    ]
    tiny = [
        ".s.",
        "scs",
        ".s.",
    ]
    legend = {"w": "wh", "s": "st", "c": "cyan"}
    drawn: set[tuple[int, int]] = set()
    for x, y, art in ((4, 4, big), (33, 2, small), (33, 17, big), (3, 19, small), (7, 29, tiny), (31, 29, tiny)):
        drawn |= _holiday_art(c, x, y, art, legend)
    for x, y in ((9, 11), (30, 10), (2, 13), (36, 8)):
        c.p(x, y, "st")
        drawn.add((x, y))
    _holiday_halo(c, drawn)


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
