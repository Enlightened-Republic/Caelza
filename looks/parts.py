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
    "c080412": (8, 4, 18),
    "c0a0a22": (10, 10, 34),
    "c0c081a": (12, 8, 26),
    "c0c081c": (12, 8, 28),
    "c0e122a": (14, 18, 42),
    "c120c24": (18, 12, 36),
    "c120c2c": (18, 12, 44),
    "c141034": (20, 16, 52),
    "c141e46": (20, 30, 70),
    "c147896": (20, 120, 150),
    "c161634": (22, 22, 52),
    "c161a3a": (22, 26, 58),
    "c181038": (24, 16, 56),
    "c183838": (24, 56, 56),
    "c186380": (24, 99, 128),
    "c1c244c": (28, 36, 76),
    "c1c4a62": (28, 74, 98),
    "c1c7642": (28, 118, 66),
    "c1e142c": (30, 20, 44),
    "c1e1c34": (30, 28, 52),
    "c22224c": (34, 34, 76),
    "c22bef0": (34, 190, 240),
    "c241636": (36, 22, 54),
    "c24223c": (36, 34, 60),
    "c245c74": (36, 92, 116),
    "c246e46": (36, 110, 70),
    "c262036": (38, 32, 54),
    "c281a50": (40, 26, 80),
    "c28243a": (40, 36, 58),
    "c282642": (40, 38, 66),
    "c282858": (40, 40, 88),
    "c28466e": (40, 70, 110),
    "c28468c": (40, 70, 140),
    "c2c1c3e": (44, 28, 62),
    "c2c1e54": (44, 30, 84),
    "c2e1c44": (46, 28, 68),
    "c2e2054": (46, 32, 84),
    "c2e6854": (46, 104, 84),
    "c2e6e88": (46, 110, 136),
    "c2ea85c": (46, 168, 92),
    "c32242c": (50, 36, 44),
    "c322e5c": (50, 46, 92),
    "c34285a": (52, 40, 90),
    "c363048": (54, 48, 72),
    "c38284c": (56, 40, 76),
    "c3874d4": (56, 116, 212),
    "c3a1e42": (58, 30, 66),
    "c3c1e46": (60, 30, 70),
    "c3c244e": (60, 36, 78),
    "c3c965a": (60, 150, 90),
    "c3e2634": (62, 38, 52),
    "c3e3a5c": (62, 58, 92),
    "c3e6290": (62, 98, 144),
    "c42307a": (66, 48, 122),
    "c423a58": (66, 58, 88),
    "c423e76": (66, 62, 118),
    "c445088": (68, 80, 136),
    "c461426": (70, 20, 38),
    "c462854": (70, 40, 84),
    "c46285e": (70, 40, 94),
    "c462e28": (70, 46, 40),
    "c463250": (70, 50, 80),
    "c4a3232": (74, 50, 50),
    "c4e2c68": (78, 44, 104),
    "c4e787a": (78, 120, 122),
    "c4e92e6": (78, 146, 230),
    "c522680": (82, 38, 128),
    "c543a3e": (84, 58, 62),
    "c545076": (84, 80, 118),
    "c584260": (88, 66, 96),
    "c5a5490": (90, 84, 144),
    "c5c3842": (92, 56, 66),
    "c5c3844": (92, 56, 68),
    "c5c403a": (92, 64, 58),
    "c601a2c": (96, 26, 44),
    "c602e6c": (96, 46, 108),
    "c603864": (96, 56, 100),
    "c60587c": (96, 88, 124),
    "c606ebc": (96, 110, 188),
    "c607cb4": (96, 124, 180),
    "c64aadc": (100, 170, 220),
    "c682c54": (104, 44, 84),
    "c6e182c": (110, 24, 44),
    "c6e768e": (110, 118, 142),
    "c6eb0f0": (110, 176, 240),
    "c6ec8ff": (110, 200, 255),
    "c702664": (112, 38, 100),
    "c706339": (112, 99, 57),
    "c7464a4": (116, 100, 164),
    "c7694cc": (118, 148, 204),
    "c783e66": (120, 62, 102),
    "c785a6e": (120, 90, 110),
    "c7878aa": (120, 120, 170),
    "c78c6a7": (120, 198, 167),
    "c7e2838": (126, 40, 56),
    "c7e3c52": (126, 60, 82),
    "c7e5846": (126, 88, 70),
    "c82cd82": (130, 205, 130),
    "c8c4286": (140, 66, 134),
    "c8c4c46": (140, 76, 70),
    "c8c6e82": (140, 110, 130),
    "c963e60": (150, 62, 96),
    "c964260": (150, 66, 96),
    "c96467a": (150, 70, 122),
    "c965064": (150, 80, 100),
    "c966a52": (150, 106, 82),
    "c9680bc": (150, 128, 188),
    "c96827c": (150, 130, 124),
    "c9682b4": (150, 130, 180),
    "c968ac8": (150, 138, 200),
    "c9696be": (150, 150, 190),
    "c96ccf8": (150, 204, 248),
    "c96ffc8": (150, 255, 200),
    "ca06446": (160, 100, 70),
    "ca62434": (166, 36, 52),
    "caa466c": (170, 70, 108),
    "caa5a50": (170, 90, 80),
    "caa6076": (170, 96, 118),
    "caa704c": (170, 112, 76),
    "caa8cc4": (170, 140, 196),
    "caab2c4": (170, 178, 196),
    "cb04050": (176, 64, 80),
    "cb04854": (176, 72, 84),
    "cb0b8d6": (176, 184, 214),
    "cb0beee": (176, 190, 238),
    "cb0c8ec": (176, 200, 236),
    "cb0cef0": (176, 206, 240),
    "cbae0fc": (186, 224, 252),
    "cbe5a7e": (190, 90, 126),
    "cbebee6": (190, 190, 230),
    "cbed6f4": (190, 214, 244),
    "cc65a82": (198, 90, 130),
    "cc6b57a": (198, 181, 122),
    "cc8328c": (200, 50, 140),
    "cc85a64": (200, 90, 100),
    "cc88c46": (200, 140, 70),
    "cc88c64": (200, 140, 100),
    "cc8a0c8": (200, 160, 200),
    "cccc6f0": (204, 198, 240),
    "cd0caa6": (208, 202, 166),
    "cd28264": (210, 130, 100),
    "cd2a082": (210, 160, 130),
    "cd2aa5a": (210, 170, 90),
    "cd2e8fc": (210, 232, 252),
    "cd65c96": (214, 92, 150),
    "cd670a0": (214, 112, 160),
    "cd696c0": (214, 150, 192),
    "cd6a0c8": (214, 160, 200),
    "cd6b0d6": (214, 176, 214),
    "cdc6076": (220, 96, 118),
    "ce46c60": (228, 108, 96),
    "ce6c8e6": (230, 200, 230),
    "ce6d2f0": (230, 210, 240),
    "ce6d8c4": (230, 216, 196),
    "ce6e6fa": (230, 230, 250),
    "ce88cb8": (232, 140, 184),
    "ce8be96": (232, 190, 150),
    "ce8ceec": (232, 206, 236),
    "cecb8d6": (236, 184, 214),
    "cf0be46": (240, 190, 70),
    "cf0bea0": (240, 190, 160),
    "cf0eac4": (240, 234, 196),
    "cf49696": (244, 150, 150),
    "cf4cca0": (244, 204, 160),
    "cf8d6e6": (248, 214, 230),
    "cfab0ce": (250, 176, 206),
    "cfac8e0": (250, 200, 224),
    "cfadcaa": (250, 220, 170),
    "cfcc4be": (252, 196, 190),
    "cfce2d2": (252, 226, 210),
    "cfce6e8": (252, 230, 232),
    "cfcfeff": (252, 254, 255),
    "cff4646": (255, 70, 70),
    "cff6e96": (255, 110, 150),
    "cff788c": (255, 120, 140),
    "cff78be": (255, 120, 190),
    "cff8cbe": (255, 140, 190),
    "cff9664": (255, 150, 100),
    "cffa464": (255, 164, 100),
    "cffb064": (255, 176, 100),
    "cffbe6e": (255, 190, 110),
    "cffbee1": (255, 190, 225),
    "cffc4dc": (255, 196, 220),
    "cffc85a": (255, 200, 90),
    "cffc86e": (255, 200, 110),
    "cffcc78": (255, 204, 120),
    "cffd058": (255, 208, 88),
    "cffd66e": (255, 214, 110),
    "cffe26e": (255, 226, 110),
    "cffe28c": (255, 226, 140),
    "cffe88c": (255, 232, 140),
    "cffecf4": (255, 236, 244),
    "cffeeaa": (255, 238, 170),
    "cfff0f6": (255, 240, 246),
    "cfff4dc": (255, 244, 220),
    "cfff6e8": (255, 246, 232),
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
    # a tall rolled wave swept up from the forehead, sides cropped short
    _salon_spans(c, 1, [(17, 25), (14, 27), (12, 28), (11, 29), (10, 29), (10, 29), (10, 29), (10, 29)], "hair")
    c.r(10, 9, 20, 4, "hair")
    # the swept fringe, well above the eyes
    c.r(12, 13, 16, 1, "hair")
    c.r(13, 14, 5, 1, "hair")
    c.r(25, 14, 3, 1, "hair")
    c.r(13, 15, 2, 1, "hair")
    # cropped sides: short, faded darker toward the ears
    _salon_sym(c, 13, 10, 12, "hair", 5)
    _salon_sym(c, 14, 10, 10, "hair_d", 5)
    _salon_sym(c, 18, 10, 11, "hair_d", 1)
    # shadow under the roll, and a dark hairline under the fringe
    c.r(11, 9, 18, 1, "hair_d")
    c.r(10, 9, 3, 4, "hair_d")
    c.r(27, 9, 3, 4, "hair_d")
    c.r(13, 13, 14, 1, "hair_d")
    c.r(13, 14, 5, 1, "hair_d")
    c.r(25, 14, 3, 1, "hair_d")
    c.r(13, 15, 2, 1, "hair_d")
    # the roll: curved highlight streaks sweeping up to the right, each with a shadow beneath
    for x, y, w in ((17, 1, 6), (16, 2, 8), (13, 3, 3), (11, 4, 2), (17, 4, 8), (14, 5, 3), (12, 6, 2), (18, 6, 8), (15, 7, 3)):
        c.r(x, y, w, 1, "hair_l")
    for x, y, w in ((16, 3, 8), (13, 4, 4), (11, 5, 3), (17, 5, 9), (14, 6, 4), (12, 7, 3), (18, 7, 9), (27, 4, 2), (27, 6, 2)):
        c.r(x, y, w, 1, "hair_d")
    # the front of the wave above the fringe: a sweep of light over a shaded base
    c.r(16, 10, 6, 1, "hair_l")
    c.r(14, 11, 3, 1, "hair_l")
    c.r(11, 8, 18, 1, "hair_d")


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
    # pauldrons: rounded plates that stick out past the torso, gold rimmed
    shape = [(6, 10), (4, 11), (3, 11), (2, 11), (2, 11), (3, 11), (4, 11), (5, 10)]
    for i, (a, b) in enumerate(shape):
        _salon_sym(c, 31 + i, a, b, "outfit")
    _salon_sym(c, 31, 6, 10, "outfit_l")
    _salon_sym(c, 32, 4, 9, "outfit_l")
    _salon_sym(c, 33, 3, 6, "outfit_l")
    _salon_sym(c, 35, 3, 10, "outfit_d")
    _salon_sym(c, 36, 4, 11, "outfit_d")
    _salon_sym(c, 37, 5, 10, "outfit_d")
    _salon_sym(c, 34, 2, 2, "yl")
    _salon_sym(c, 35, 2, 2, "yl")
    _salon_sym(c, 38, 5, 10, "yl")
    c.p(4, 32, "yl")
    c.p(35, 32, "yl")
    # gorget: a collar plate under the chin
    c.r(13, 31, 14, 3, "outfit_d")
    c.r(14, 31, 12, 1, "outfit_l")
    c.r(13, 33, 14, 1, "yl")
    c.r(15, 32, 10, 1, "outfit")
    # breastplate, tapering to the waist, gold rimmed
    c.r(12, 34, 16, 4, "outfit")
    c.r(13, 38, 14, 3, "outfit")
    c.r(14, 41, 12, 2, "outfit")
    c.r(12, 34, 1, 4, "yl")
    c.r(27, 34, 1, 4, "yl")
    c.r(13, 38, 1, 3, "yl")
    c.r(26, 38, 1, 3, "yl")
    c.r(14, 41, 1, 2, "yl")
    c.r(25, 41, 1, 2, "yl")
    # highlight edge down the lit side, shade down the other
    c.r(13, 34, 2, 4, "outfit_l")
    c.r(14, 38, 1, 3, "outfit_l")
    c.r(15, 41, 1, 2, "outfit_l")
    c.r(25, 34, 2, 4, "outfit_d")
    c.r(25, 38, 1, 3, "outfit_d")
    c.r(24, 41, 1, 2, "outfit_d")
    # crest emblem: a diamond in the accent colour
    c.r(19, 35, 2, 1, "accent_l")
    c.r(18, 36, 4, 2, "accent")
    c.r(19, 38, 2, 1, "accent_d")
    c.p(19, 36, "accent_l")
    c.p(21, 37, "accent_d")
    # belt and tassets
    c.r(14, 41, 12, 1, "yl")
    c.r(18, 41, 4, 1, "accent")
    _closet_m(c, 8, 40, 4, 4, "outfit_d")
    _closet_m(c, 8, 40, 4, 1, "yl")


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
    # wide hanging sleeves with a cuff band
    _closet_m(c, 3, 33, 7, 11, "outfit")
    c.r(3, 34, 1, 10, "outfit_l")
    c.r(36, 34, 1, 10, "outfit_d")
    _closet_m(c, 9, 36, 1, 8, "outfit_d")
    _closet_m(c, 3, 42, 7, 2, "accent")
    _closet_m(c, 3, 42, 7, 1, "accent_l")
    # crossed collar: the left panel lies over the right (a V that closes at the obi)
    c.r(15, 31, 10, 1, "wh")
    for i in range(4):
        c.r(16 + i, 32 + i, 7 - 2 * i, 1, "skin")
    for i in range(4):
        c.p(15 + i, 32 + i, "outfit_d")
        c.p(14 + i, 32 + i, "outfit_d")
    for i in range(6):
        c.p(24 - i, 32 + i, "accent")
        c.p(25 - i, 32 + i, "outfit_l")
    # obi: a wide accent sash with a small knot
    c.r(8, 38, 24, 4, "accent")
    c.r(8, 38, 24, 1, "accent_l")
    c.r(8, 41, 24, 1, "accent_d")
    c.r(18, 38, 4, 5, "accent_d")
    c.r(19, 39, 2, 2, "accent_l")
    # a few blossoms, nothing more
    for fx, fy in ((6, 37), (34, 36), (13, 35), (27, 44)):
        c.p(fx, fy, "pink")
        c.p(fx, fy - 1, "wh")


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
    # open heart rims: the lens centre is empty, so each eye stays fully visible
    heart = [
        ".XXX.XXX.",
        "X...X...X",
        "X.......X",
        "X.......X",
        "X.......X",
        "X.......X",
        "X.......X",
        "X.......X",
        ".X.....X.",
        "..X...X..",
        "...X.X...",
        "....X....",
    ]
    _extras_art(c, 10, 13, heart, {"X": "accent"})
    _extras_art(c, 21, 13, _extras_mirror(heart), {"X": "accent"})
    # light on the upper-left of each lobe, shade down the lower-right edge
    for x, y in ((11, 13), (10, 14), (10, 15), (22, 13), (21, 14), (21, 15)):
        c.p(x, y, "accent_l")
    for x, y in ((18, 20), (18, 21), (17, 22), (16, 23), (15, 24), (29, 20), (29, 21), (28, 22), (27, 23), (26, 24)):
        c.p(x, y, "accent_d")
    # the bridge and the arms back to the ears
    c.r(19, 16, 2, 1, "accent_d")
    c.r(8, 16, 2, 1, "accent_d")
    c.r(30, 16, 2, 1, "accent_d")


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
    # thick 2px branches: a leaning beam with three tines
    left = [
        "..LL...LL.",
        "..AA...AA.",
        "L.AA...AA.",
        "AAAA..AAA.",
        "AAAAA.AA..",
        "..AAAAAA..",
        "...AAAD...",
        "....AAD...",
        ".....AAD..",
    ]
    _holiday_art(c, 5, 0, left, {"L": "accent_l", "A": "accent", "D": "accent_d"}, mirror=True)
    # The headband across the hair, with a tiny bell at each end.
    c.r(10, 9, 20, 2, "accent")
    c.r(10, 9, 20, 1, "accent_l")
    c.r(10, 10, 20, 1, "accent_d")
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


# ---- pack: Moods 2 (moods2) -----------------------------------------------

TEAR = (150, 215, 255)
SCAR = (176, 72, 84)
GUM = (255, 140, 190)
GUM_D = (214, 92, 150)


def _moods2_pts(c: Canvas, pts, col) -> None:
    for x, y in pts:
        c.p(x, y, col)


def _moods2_sym(c: Canvas, pts, col) -> None:
    """Points on the left half plus their mirror (x -> 39 - x)."""
    for x, y in pts:
        c.p(x, y, col)
        c.p(39 - x, y, col)


def _moods2_line(c: Canvas, x: int) -> None:
    c.r(x, 19, 4, 1, "o")


# ---- worried ------------------------------------------------------------------

@part("face.worried", "Worried", "moods", ("eyes",))
def _worried(c: Canvas, f: str) -> None:
    _nose(c)
    # brows pinched up in the middle
    _moods2_sym(c, ((14, 15), (15, 15), (16, 14), (17, 13), (17, 14)), "o")
    for x in (14, 22):
        if f == "blink":
            _moods2_line(c, x)
            _moods2_pts(c, ((x, 20), (x + 3, 20)), "o")
        else:
            c.r(x, 17, 4, 4, "wh")
            c.r(x + 1, 17, 2, 2, "eyes")  # small pupils, looking up and out
            c.p(x + 1, 17, "dk")
            c.p(x + 2, 17, "dk")
            c.p(x + 1, 18, "dk")
            c.p(x + 2, 18, "wh")
    # sweat drop
    _moods2_pts(c, ((27, 13), (26, 14), (27, 14), (27, 15)), TEAR)
    c.p(26, 14, "wh")
    if f == "open":  # a trembling little "oh"
        c.r(19, 24, 2, 1, "mc")
        c.r(18, 25, 4, 2, "mc")
        _moods2_pts(c, ((17, 26), (22, 26)), "mc")
    else:  # wobbly line
        _moods2_pts(c, ((17, 26), (18, 25), (19, 25), (20, 25), (21, 25), (22, 26)), "mc")


# ---- deadpan ------------------------------------------------------------------

@part("face.deadpan", "Deadpan", "moods", ("eyes",))
def _deadpan(c: Canvas, f: str) -> None:
    _nose(c)
    c.r(14, 15, 4, 1, "o")
    c.r(22, 15, 4, 1, "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 2, "o")
        else:
            c.r(x, 17, 4, 4, "wh")
            c.p(x + 1, 18, "eyes")  # a single staring dot
            c.r(x + 1, 18, 2, 2, "eyes")
            c.p(x + 1, 19, "dk")
            c.p(x + 2, 19, "dk")
            c.p(x + 1, 18, "dk")
            c.p(x + 2, 18, "dk")
            c.r(x, 17, 4, 1, "o")  # lid pinned flat across the top
    if f == "open":  # a flat "..." of a reply
        c.r(18, 25, 4, 2, "mc")
    else:
        c.r(17, 25, 6, 1, "mc")


# ---- excited ------------------------------------------------------------------

@part("face.excited", "Excited", "moods", ("eyes",))
def _excited(c: Canvas, f: str) -> None:
    _nose(c)
    c.r(14, 13, 4, 1, "o")
    c.r(22, 13, 4, 1, "o")
    for x in (14, 22):
        if f == "blink":
            _moods2_pts(c, ((x, 19), (x + 1, 18), (x + 2, 18), (x + 3, 19)), "o")
        else:
            c.r(x, 16, 4, 5, "wh")
            c.r(x + 1, 16, 2, 5, "eyes")
            c.r(x + 1, 17, 2, 3, "dk")
            c.p(x + 1, 17, "wh")
            c.p(x + 2, 19, "wh")
    # speed lines of pure energy
    _moods2_sym(c, ((12, 13), (11, 15), (12, 17)), "yl")
    c.r(13, 22, 2, 1, "bl")
    c.r(25, 22, 2, 1, "bl")
    if f == "open":  # a huge open D
        c.r(16, 23, 8, 1, "mc")
        c.r(17, 24, 6, 3, "mc")
        c.r(18, 26, 4, 1, "mg")
        c.r(18, 24, 4, 1, "wh")
    else:  # toothy grin
        c.r(16, 23, 8, 1, "mc")
        c.r(17, 24, 6, 1, "wh")
        c.r(18, 25, 4, 1, "mc")


# ---- exhausted ----------------------------------------------------------------

@part("face.exhausted", "Exhausted", "moods", ("eyes", "skin"))
def _exhausted(c: Canvas, f: str) -> None:
    _nose(c)
    _moods2_sym(c, ((14, 15), (15, 15), (16, 15), (17, 14)), "o")
    for x in (14, 22):
        c.r(x, 21, 4, 2, "skin_d")  # deep bags
        c.r(x + 1, 23, 2, 1, "skin_d")
        if f == "blink":
            c.r(x, 20, 4, 1, "o")
        else:
            c.r(x, 18, 4, 3, "wh")
            c.r(x, 17, 4, 1, "skin_d")
            c.r(x, 18, 4, 1, "o")  # drooping lid
            c.r(x + 1, 19, 2, 2, "eyes")
            c.p(x + 1, 20, "dk")
            c.p(x + 2, 20, "dk")
    if f == "open":  # the soul leaves the body
        c.r(18, 25, 4, 2, "mc")
        _moods2_pts(c, ((23, 25), (24, 24), (23, 23), (24, 22), (25, 21)), "wh")
        _moods2_pts(c, ((25, 23), (26, 22)), "st")
    else:
        c.r(17, 25, 5, 1, "mc")
        c.p(22, 26, "mc")


# ---- stern --------------------------------------------------------------------

@part("face.stern", "Stern", "moods", ("eyes", "skin"))
def _stern(c: Canvas, f: str) -> None:
    _nose(c)
    c.r(14, 15, 4, 2, "o")  # a heavy, level brow
    c.r(22, 15, 4, 2, "o")
    c.p(13, 16, "o")
    c.p(26, 16, "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 18, 4, 2, "wh")
            c.r(x + 1, 18, 2, 2, "eyes")
            c.p(x + 1, 19, "dk")
            c.p(x + 2, 19, "dk")
            c.p(x, 18, "wh")
    # a battle scar across the cheek
    _moods2_pts(c, ((24, 21), (25, 22), (26, 23)), SCAR)
    _moods2_pts(c, ((25, 21), (24, 22), (26, 22), (25, 23)), "skin_d")
    if f == "open":  # barking an order
        c.r(18, 24, 4, 3, "mc")
        c.r(18, 24, 4, 1, "wh")
    else:
        c.r(17, 25, 6, 1, "mc")
        _moods2_pts(c, ((16, 26), (23, 26)), "mc")


# ---- mischief -----------------------------------------------------------------

@part("face.mischief", "Mischief", "moods", ("eyes", "skin"))
def _mischief(c: Canvas, f: str) -> None:
    _nose(c)
    _moods2_pts(c, ((14, 14), (15, 13), (16, 13), (17, 14)), "o")  # one brow arched
    _moods2_pts(c, ((22, 15), (23, 15), (24, 14), (25, 14)), "o")  # the other plotting
    for x, inner in ((14, 3), (22, 0)):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
            c.p(x + inner, 20, "o")
        else:
            # slanted, narrowed eye, inner corner low
            lo = x + 3 if inner == 3 else x
            hi = x if inner == 3 else x + 3
            c.r(x, 18, 4, 3, "dk")
            c.p(hi, 20, "skin")
            c.p(lo, 18, "skin")
            c.p(x + 1, 19, "eyes")
            c.p(x + 2, 19, "eyes")
            c.p(x + 1 if inner == 3 else x + 2, 18, "wh")
    # a long, toothy Cheshire grin
    _moods2_pts(c, ((14, 22), (25, 22), (15, 23), (24, 23)), "mc")
    if f == "open":
        c.r(16, 23, 8, 1, "mc")
        c.r(16, 24, 8, 3, "mc")
        c.r(16, 24, 8, 1, "wh")
        _moods2_pts(c, ((18, 24), (20, 24), (22, 24)), "mc")
        c.r(19, 26, 3, 1, "mg")
    else:
        c.r(16, 23, 8, 1, "mc")
        c.r(17, 24, 6, 1, "wh")
        _moods2_pts(c, ((18, 24), (20, 24), (22, 24)), "mc")
        c.r(18, 25, 4, 1, "mc")


# ---- pout ---------------------------------------------------------------------

@part("face.pout", "Pout", "moods", ("eyes", "skin"))
def _pout(c: Canvas, f: str) -> None:
    _nose(c)
    _moods2_sym(c, ((14, 14), (15, 15), (16, 15), (17, 15)), "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 17, 4, 4, "wh")
            c.r(x, 17, 4, 1, "o")
            c.r(x, 18, 2, 3, "eyes")  # looking pointedly away
            c.r(x, 19, 2, 2, "dk")
    # puffed-out cheeks
    for x in (12, 26):
        c.r(x, 22, 3, 3, "skin_l")
        c.r(x, 23, 3, 1, "bl")
    c.p(11, 23, "skin_d")
    c.p(28, 23, "skin_d")
    if f == "open":  # huffing out
        c.r(19, 25, 2, 2, "mc")
        _moods2_pts(c, ((22, 26), (23, 25), (24, 26), (24, 24)), "st")
    else:
        _moods2_pts(c, ((18, 26), (19, 25), (20, 25), (21, 26)), "mc")


# ---- silly --------------------------------------------------------------------

@part("face.silly", "Silly", "moods", ("eyes",))
def _silly(c: Canvas, f: str) -> None:
    _nose(c)
    _moods2_pts(c, ((14, 14), (15, 13), (16, 13), (17, 14)), "o")
    c.r(22, 15, 4, 1, "o")
    for x, px in ((14, 16), (22, 22)):  # cross-eyed
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 17, 4, 4, "wh")
            c.r(px, 18, 2, 3, "eyes")
            c.r(px, 19, 2, 2, "dk")
    # tongue out to one side
    c.r(16, 23, 8, 1, "mc")
    _moods2_pts(c, ((16, 22), (23, 22)), "mc")
    if f == "open":
        c.r(18, 24, 5, 1, "mc")
        c.r(19, 25, 4, 3, "mg")
        c.r(20, 25, 1, 3, "pink")
    else:
        c.r(20, 24, 3, 1, "mc")
        c.r(20, 25, 3, 2, "mg")
        c.p(21, 25, "pink")
        c.p(21, 26, "pink")


# ---- laughing -----------------------------------------------------------------

@part("face.laughing", "Laughing", "moods", ())
def _laughing(c: Canvas, f: str) -> None:
    _nose(c)
    _moods2_sym(c, ((14, 14), (15, 13), (16, 13), (17, 14)), "o")
    if f == "blink":
        for x in (14, 22):
            _moods2_pts(c, ((x, 19), (x + 1, 18), (x + 2, 18), (x + 3, 19)), "o")
    else:  # > < squeezed shut
        _moods2_sym(c, ((14, 17), (15, 18), (16, 19), (15, 20), (14, 21)), "o")
    # tears of joy
    _moods2_sym(c, ((12, 19), (12, 20), (11, 22)), TEAR)
    _moods2_sym(c, ((12, 19),), "wh")
    c.r(13, 22, 2, 1, "bl")
    c.r(25, 22, 2, 1, "bl")
    if f == "open":  # roaring with laughter
        c.r(15, 23, 10, 1, "mc")
        c.r(16, 24, 8, 4, "mc")
        c.r(17, 24, 6, 1, "wh")
        c.r(18, 26, 4, 2, "mg")
    else:
        c.r(16, 23, 8, 1, "mc")
        c.r(17, 24, 6, 1, "wh")
        c.r(18, 25, 4, 1, "mc")


# ---- robot --------------------------------------------------------------------

@part("face.robot", "Robot", "moods", ("eyes",))
def _robot(c: Canvas, f: str) -> None:
    # no nose: an LED visor and a speaker grille
    for x in (14, 22):
        c.r(x - 1, 16, 6, 6, "dk")
        if f == "blink":
            c.r(x, 19, 4, 1, "eyes")
        else:
            c.r(x, 17, 4, 4, "eyes")
            c.r(x, 19, 4, 1, "dk")  # scanline
            c.p(x, 17, "wh")
    _moods2_pts(c, ((12, 15), (27, 15), (12, 22), (27, 22)), "st")  # rivets
    if f == "open":  # equalizer bars while talking
        c.r(16, 24, 8, 4, "dk")
        for x, h in ((17, 2), (19, 4), (21, 3), (23, 1)):
            c.r(x, 28 - h, 1, h, "eyes")
    else:
        c.r(16, 24, 8, 3, "dk")
        for x in (17, 19, 21, 23):
            c.p(x, 25, "eyes")


# ---- bored --------------------------------------------------------------------

@part("face.bored", "Bored", "moods", ("eyes",))
def _bored(c: Canvas, f: str) -> None:
    _nose(c)
    c.r(14, 14, 4, 1, "o")
    c.r(22, 14, 4, 1, "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "o")
        else:
            c.r(x, 18, 4, 1, "o")  # heavy lid
            c.r(x, 19, 4, 2, "wh")
            c.r(x, 19, 2, 2, "eyes")  # staring off at something else
            c.r(x, 20, 2, 1, "dk")
    if f == "open":  # blowing a bubble of gum
        c.r(21, 24, 2, 2, "mc")
        c.r(22, 22, 5, 5, GUM)
        c.r(23, 21, 3, 7, GUM)
        c.r(21, 23, 2, 3, GUM)
        c.p(24, 22, "wh")
        _moods2_pts(c, ((23, 27), (25, 27), (26, 25), (26, 23)), GUM_D)
        c.r(23, 27, 3, 1, GUM_D)
        c.p(24, 22, "wh")
    else:  # mouth shoved off to one side
        c.r(19, 25, 3, 1, "mc")
        _moods2_pts(c, ((18, 24), (22, 26)), "mc")


# ---- glitch -------------------------------------------------------------------

@part("face.glitch", "Glitch", "moods", ("eyes",))
def _glitch(c: Canvas, f: str) -> None:
    _nose(c)
    c.r(14, 15, 4, 1, "o")
    c.r(23, 15, 2, 1, "o")
    c.r(26, 14, 2, 1, "o")
    for x in (14, 22):
        if f == "blink":
            c.r(x, 19, 4, 1, "dk")
            c.p(x - 1, 19, "cyan")
            c.r(x + 1, 20, 3, 1, "mg")
        else:
            c.r(x, 17, 4, 2, "dk")
            c.r(x + 1, 19, 4, 2, "dk")  # a slice shifted sideways
            c.r(x - 1, 17, 1, 2, "cyan")  # chromatic ghosts
            c.r(x + 5, 19, 1, 2, "mg")
            c.p(x + 1, 17, "wh")
            c.r(x + 2, 18, 2, 1, "eyes")
    # static
    _moods2_pts(c, ((12, 16), (13, 16), (26, 22), (27, 22), (28, 22), (12, 21)), "st")
    if f == "open":  # a torn, shifted mouth block
        c.r(17, 24, 6, 1, "mc")
        c.r(18, 25, 6, 1, "mc")
        c.r(16, 26, 6, 1, "mc")
        c.p(16, 24, "cyan")
        c.p(24, 25, "mg")
    else:
        c.r(17, 24, 3, 1, "mc")
        c.r(20, 25, 3, 1, "mc")
        c.p(16, 24, "cyan")
        c.p(23, 25, "mg")


# ---- pack: Salon 2 (salon2) -----------------------------------------------

# ---------------------------------------------------------------------------
# helpers (mirror axis: x -> 39 - x)

def _salon2_sym(c: Canvas, y: int, x0: int, x1: int, col, h: int = 1) -> None:
    c.r(x0, y, x1 - x0 + 1, h, col)
    c.r(39 - x1, y, x1 - x0 + 1, h, col)


def _salon2_spans(c: Canvas, y0: int, spans, col) -> None:
    for i, (a, b) in enumerate(spans):
        c.r(a, y0 + i, b - a + 1, 1, col)


def _salon2_symspans(c: Canvas, y0: int, spans, col) -> None:
    for i, (a, b) in enumerate(spans):
        _salon2_sym(c, y0 + i, a, b, col)


def _salon2_pts(c: Canvas, pts, col, mirror: bool = False) -> None:
    for x, y in pts:
        c.p(x, y, col)
        if mirror:
            c.p(39 - x, y, col)


def _salon2_head(c: Canvas, jaw=None, chamfer: int = 1) -> None:
    """Skin head with a lit forehead and shaded jaw. jaw = (x0, x1) for rows y24..27."""
    jaw = jaw or [(11, 28)] * 4
    c.r(11, 11, 18, 13, "skin")
    if chamfer:
        c.r(12, 10, 16, 1, "skin")
    else:
        c.r(11, 10, 18, 1, "skin")
    for i, (a, b) in enumerate(jaw):
        c.r(a, 24 + i, b - a + 1, 1, "skin")
    c.r(13, 11, 4, 1, "skin_l")
    c.r(12, 12, 1, 3, "skin_l")
    c.r(11, 26, 18, 1, "skin_d")
    c.r(11, 27, 18, 1, "skin_d")
    for i, (a, b) in enumerate(jaw):
        if 24 + i >= 26:
            continue
        c.p(a, 24 + i, "skin_d")
        c.p(b, 24 + i, "skin_d")


def _salon2_neck(c: Canvas) -> None:
    c.r(13, 28, 14, 1, "skin_d")
    c.r(16, 29, 8, 3, "skin_d")


def _salon2_torso(c: Canvas, x0: int, x1: int, shoulder: int = 3) -> None:
    c.r(x0 + shoulder, 32, x1 - x0 + 1 - 2 * shoulder, 1, "skin_d")
    c.r(x0, 33, x1 - x0 + 1, 11, "skin_d")


def _salon2_disk(c: Canvas, cx: float, cy: float, r: float, col) -> None:
    for y in range(int(cy - r) - 1, int(cy + r) + 2):
        for x in range(int(cx - r) - 1, int(cx + r) + 2):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r * r + 0.3:
                c.p(x, y, col)


# ---------------------------------------------------------------------------
# bodies

@part("body.fox", "Fox ears", "salon", ("skin",))
def _body_fox(c: Canvas, _f: str) -> None:
    _salon2_head(c, jaw=[(11, 28), (12, 27), (13, 26), (14, 25)])
    # tall pointed ears, dark tips, lit inner
    ear = [(11, 12), (11, 13), (11, 14), (11, 15), (12, 16), (12, 17), (13, 18), (13, 19)]
    _salon2_symspans(c, 2, ear, "skin")
    _salon2_symspans(c, 4, [(12, 13), (12, 14), (13, 15), (13, 16), (14, 17)], "skin_l")
    _salon2_pts(c, [(11, 2), (12, 2), (11, 3), (12, 3)], "skin_d", mirror=True)
    _salon2_pts(c, [(11, 5), (11, 6)], "skin_d", mirror=True)
    # white blaze on the forehead
    c.r(18, 11, 4, 1, "skin_l")
    c.r(19, 12, 2, 2, "skin_l")
    # fluffy cheek tufts, two points each
    _salon2_symspans(c, 19, [(10, 10), (9, 10), (7, 10), (8, 10), (7, 10), (9, 10)], "skin_l")
    _salon2_pts(c, [(10, 25), (9, 25)], "skin_d", mirror=True)
    _salon2_neck(c)
    _salon2_torso(c, 9, 30, 4)


@part("body.robot_a", "Robot plated", "salon", ("skin", "accent"))
def _body_robot_a(c: Canvas, _f: str) -> None:
    # boxy plated head
    c.r(11, 10, 18, 18, "skin")
    for x, y in ((11, 10), (28, 10), (11, 27), (28, 27)):
        c.clear(x, y)
    c.r(12, 10, 16, 1, "skin_l")
    c.r(11, 11, 1, 6, "skin_l")
    c.r(28, 12, 1, 14, "skin_d")
    c.r(12, 26, 16, 2, "skin_d")
    c.r(12, 13, 16, 1, "skin_d")
    c.r(12, 23, 3, 1, "skin_d")
    c.r(25, 23, 3, 1, "skin_d")
    # rivets
    _salon2_pts(c, [(13, 11), (13, 25), (14, 12)], "skin_l", mirror=True)
    _salon2_pts(c, [(13, 12), (13, 26)], "skin_d", mirror=True)
    # antenna stub
    c.r(19, 7, 2, 3, "skin_d")
    c.r(19, 4, 2, 3, "accent")
    c.p(19, 4, "accent_l")
    c.p(20, 6, "accent_d")
    # ear plates
    c.r(8, 15, 3, 7, "skin_d")
    c.r(29, 15, 3, 7, "skin_d")
    c.r(8, 15, 3, 1, "skin")
    c.r(29, 15, 3, 1, "skin")
    c.r(9, 17, 1, 3, "accent")
    c.r(30, 17, 1, 3, "accent")
    # ribbed neck with bolts
    c.r(14, 28, 12, 1, "skin_d")
    c.r(16, 29, 8, 3, "skin_d")
    c.r(16, 30, 8, 1, "skin")
    c.r(13, 29, 3, 3, "accent_d")
    c.r(24, 29, 3, 3, "accent_d")
    c.r(13, 30, 2, 1, "accent_l")
    c.r(25, 30, 2, 1, "accent_l")
    # square shoulders
    c.r(7, 32, 26, 12, "skin_d")
    c.r(7, 32, 26, 1, "skin")
    _salon2_pts(c, [(10, 35), (11, 35)], "skin_l", mirror=True)


@part("body.robot_b", "Robot tin can", "salon", ("skin", "accent"))
def _body_robot_b(c: Canvas, _f: str) -> None:
    # round retro can: lid band, curved sides
    c.r(11, 10, 18, 18, "skin")
    for x, y in ((11, 10), (12, 10), (11, 11), (28, 10), (27, 10), (28, 11), (11, 27), (28, 27), (11, 26), (28, 26)):
        c.clear(x, y)
    c.r(13, 10, 14, 1, "skin_l")
    c.r(12, 12, 16, 1, "skin_d")
    c.r(12, 25, 16, 1, "skin_d")
    c.r(12, 26, 16, 2, "skin_d")
    c.r(12, 27, 16, 1, "skin_l")
    c.r(11, 12, 1, 14, "skin_l")
    c.r(28, 13, 1, 12, "skin_d")
    c.r(12, 13, 1, 11, "skin_l")
    # top knob
    c.r(18, 7, 4, 3, "accent")
    c.r(18, 7, 4, 1, "accent_l")
    c.r(18, 9, 4, 1, "accent_d")
    c.r(19, 5, 2, 2, "skin_d")
    # ear dials
    for x0 in (7, 29):
        c.r(x0, 15, 4, 6, "skin_d")
        c.r(x0 + 1, 16, 2, 4, "accent")
        c.p(x0 + 1, 16, "accent_l")
        c.r(x0 + 1 + (1 if x0 < 20 else 0), 17, 1, 2, "dk")
    # accordion neck
    c.r(13, 28, 14, 1, "skin_d")
    c.r(16, 29, 8, 3, "skin_d")
    c.r(16, 30, 8, 1, "skin")
    # barrel body
    _salon2_torso(c, 8, 31, 5)
    c.r(13, 32, 14, 1, "skin")
    c.r(9, 34, 1, 8, "skin")


@part("body.chibi", "Chibi cheeks", "salon", ("skin",))
def _body_chibi(c: Canvas, _f: str) -> None:
    # extra round head, wide cheek pads
    rows = ([(14, 25), (12, 27), (11, 28), (10, 29)] + [(9, 30)] * 3 + [(8, 31)] * 8 + [(9, 30)] * 2
            + [(10, 29), (11, 28), (12, 27), (13, 26)])
    _salon2_spans(c, 10, rows, "skin")
    c.r(13, 11, 4, 1, "skin_l")
    c.r(11, 12, 2, 1, "skin_l")
    c.r(10, 13, 1, 3, "skin_l")
    c.r(9, 17, 1, 2, "skin_l")
    # shaded jaw and cheek curves
    _salon2_symspans(c, 21, [(8, 8), (8, 8), (9, 9), (10, 10), (11, 12)], "skin_d")
    c.r(14, 27, 12, 1, "skin_d")
    # short neck, small shoulders
    c.r(14, 28, 12, 1, "skin_d")
    c.r(17, 29, 6, 3, "skin_d")
    _salon2_torso(c, 11, 28, 4)
    c.r(15, 32, 10, 1, "skin_d")


@part("body.tall", "Tall oval", "salon", ("skin",))
def _body_tall(c: Canvas, _f: str) -> None:
    rows = [(16, 23), (14, 25), (13, 26)] + [(12, 27)] * 15 + [(13, 26), (14, 25), (15, 24)]
    _salon2_spans(c, 7, rows, "skin")
    c.r(11, 17, 1, 4, "skin")
    c.r(28, 17, 1, 4, "skin")
    c.r(17, 7, 4, 1, "skin_l")
    c.r(14, 8, 3, 1, "skin_l")
    c.r(13, 9, 1, 6, "skin_l")
    c.r(12, 15, 1, 3, "skin_l")
    c.r(27, 11, 1, 14, "skin_d")
    c.r(13, 26, 14, 1, "skin_d")
    c.r(14, 27, 12, 1, "skin_d")
    c.r(14, 25, 12, 1, "skin_d")
    c.r(12, 23, 1, 3, "skin_d")
    _salon2_neck(c)
    c.r(15, 28, 10, 1, "skin_d")
    c.r(17, 29, 6, 3, "skin_d")
    _salon2_torso(c, 8, 31, 4)


@part("body.broad", "Broad shoulders", "salon", ("skin",))
def _body_broad(c: Canvas, _f: str) -> None:
    _salon2_head(c, jaw=[(11, 28), (11, 28), (12, 27), (13, 26)])
    c.r(10, 17, 1, 4, "skin")
    c.r(29, 17, 1, 4, "skin")
    c.p(10, 17, "skin_l")
    # thick neck, trapezius slope, wide chest
    c.r(14, 28, 12, 1, "skin_d")
    c.r(14, 29, 12, 3, "skin_d")
    _salon2_symspans(c, 30, [(13, 13), (11, 11), (8, 8), (5, 5)], "skin_d")
    c.r(14, 30, 12, 1, "skin_d")
    c.r(11, 31, 18, 1, "skin_d")
    c.r(8, 32, 24, 1, "skin_d")
    c.r(5, 33, 30, 1, "skin_d")
    c.r(3, 34, 34, 10, "skin_d")
    # collarbone light along the slope
    c.r(15, 32, 3, 1, "skin")
    c.r(22, 32, 3, 1, "skin")
    c.r(8, 34, 1, 8, "skin")


@part("body.dragon", "Dragon", "salon", ("skin", "accent"))
def _body_dragon(c: Canvas, _f: str) -> None:
    _salon2_head(c, jaw=[(10, 29), (11, 28), (11, 28), (12, 27)])
    # small horn nubs, leaning back
    _salon2_symspans(c, 6, [(15, 15), (14, 15), (14, 16), (13, 16)], "accent")
    _salon2_pts(c, [(14, 8), (13, 9)], "accent_l", mirror=True)
    _salon2_pts(c, [(16, 7), (16, 8), (17, 9)], "accent_d", mirror=True)
    # side fins: three spines joined by a membrane
    mem = [(9, 10), (7, 10), (4, 10), (7, 10), (8, 10), (7, 10), (3, 10), (7, 10), (8, 10), (7, 10), (4, 10), (7, 10)]
    _salon2_symspans(c, 12, mem, "accent")
    _salon2_pts(c, [(8, 15), (8, 16), (8, 17), (8, 19), (8, 20), (8, 21), (9, 14), (9, 18), (9, 22)], "accent_d", mirror=True)
    _salon2_pts(c, [(4, 14), (3, 18), (4, 22)], "accent_l", mirror=True)
    # forehead scales
    _salon2_pts(c, [(19, 12), (20, 12), (19, 13)], "accent", mirror=False)
    _salon2_pts(c, [(18, 11), (21, 11)], "accent_d", mirror=False)
    # belly plates
    _salon2_neck(c)
    c.r(17, 29, 6, 1, "accent_d")
    c.r(17, 31, 6, 1, "accent_d")
    c.r(18, 30, 4, 1, "accent")
    _salon2_torso(c, 9, 30, 3)
    _salon2_pts(c, [(14, 34), (17, 34), (20, 34), (23, 34), (26, 34)], "skin", mirror=False)


@part("body.leaf", "Plant sprout", "salon", ("skin", "accent"))
def _body_leaf(c: Canvas, _f: str) -> None:
    _salon2_head(c, jaw=[(11, 28), (11, 28), (12, 27), (13, 26)])
    # sprout: a stem and two leaves with midribs
    c.r(19, 5, 2, 5, "accent_d")
    _salon2_symspans(c, 1, [(11, 12), (11, 14), (11, 16), (12, 18), (14, 18), (16, 18)], "accent")
    _salon2_pts(c, [(12, 2), (13, 3), (14, 3), (15, 4), (16, 4), (17, 5), (18, 5)], "accent_l", mirror=True)
    _salon2_pts(c, [(14, 5), (15, 6), (16, 6), (12, 4), (13, 4)], "accent_d", mirror=True)
    c.p(19, 4, "accent_l")
    c.p(20, 4, "accent_l")
    _salon2_neck(c)
    _salon2_torso(c, 9, 30, 4)


# ---------------------------------------------------------------------------
# hair

def _salon2_cap(c: Canvas, top: int = 5, col="hair") -> None:
    """Rounded cap of hair from `top` down to y12, 10 px each side of the centre line."""
    for i, (a, b) in enumerate([(14, 25), (12, 27), (11, 28), (10, 29)]):
        c.r(a, top + i, b - a + 1, 1, col)
    c.r(10, top + 4, 20, 13 - (top + 4), col)


def _salon2_curl(c: Canvas, cx: float, cy: float, r: float) -> None:
    """A round curl: hair body, light up-left, shade down-right."""
    _salon2_disk(c, cx, cy, r, "hair")
    for y in range(int(cy - r) - 1, int(cy + r) + 2):
        for x in range(int(cx - r) - 1, int(cx + r) + 2):
            d2 = (x - cx) ** 2 + (y - cy) ** 2
            if d2 > r * r + 0.3:
                continue
            if d2 >= (r - 1.1) ** 2 and (x - cx) + (y - cy) > 0.9 * r:
                c.p(x, y, "hair_d")
            elif (x - cx) + (y - cy) < -0.7 * r and (x - cx) + (y - cy) > -1.3 * r and d2 <= (r - 0.4) ** 2:
                c.p(x, y, "hair_l")


@part("hair.sidesweep", "Side sweep", "salon", ("hair",))
def _hair_sidesweep(c: Canvas, _f: str) -> None:
    _salon2_cap(c, 5)
    c.r(10, 10, 20, 3, "hair")
    # tall wave at the crown
    c.r(18, 3, 7, 2, "hair")
    c.r(22, 2, 4, 1, "hair")
    # the sweep: from the right parting across the forehead, tip ending at y16
    _salon2_spans(c, 13, [(10, 25), (10, 22), (10, 18), (10, 14)], "hair")
    c.p(10, 17, "hair")
    # a long lock past the left ear
    _salon2_spans(c, 17, [(9, 11)] * 8 + [(10, 11), (10, 11)], "hair")
    c.r(28, 13, 2, 4, "hair")
    # strand lines and light
    for x, y in ((23, 12), (20, 13), (17, 14), (14, 15)):
        c.r(x, y, 2, 1, "hair_d")
    for x, y in ((22, 9), (19, 10), (16, 11), (13, 12)):
        c.r(x, y, 3, 1, "hair_l")
    c.r(19, 3, 4, 1, "hair_l")
    c.r(14, 7, 4, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    _salon2_pts(c, [(9, 20), (9, 22), (10, 25), (10, 26)], "hair_d")
    c.r(10, 18, 1, 5, "hair_d")
    c.r(28, 15, 2, 1, "hair_d")


@part("hair.mullet", "Mullet", "salon", ("hair",))
def _hair_mullet(c: Canvas, _f: str) -> None:
    _salon2_cap(c, 6)
    c.r(10, 10, 20, 3, "hair")
    # messy short crown
    for x, y, w, h in ((11, 4, 3, 3), (15, 3, 3, 4), (19, 4, 3, 3), (23, 3, 3, 4), (26, 5, 3, 2)):
        c.r(x, y, w, h, "hair")
    # choppy short fringe
    for x, w in ((11, 3), (16, 3), (21, 3), (26, 3)):
        c.r(x, 13, w, 1, "hair")
    c.r(11, 14, 2, 1, "hair")
    c.r(22, 14, 2, 1, "hair")
    c.r(27, 14, 2, 1, "hair")
    # short sides, long flowing back
    c.r(10, 14, 2, 8, "hair")
    c.r(28, 14, 2, 8, "hair")
    _salon2_symspans(c, 22, [(9, 12), (8, 12), (8, 12)] + [(7, 12)] * 6 + [(8, 12)] * 3 + [(8, 11), (9, 11), (9, 10)], "hair")
    # jagged ends
    for x, y in ((7, 30), (8, 33), (11, 34), (9, 35)):
        c.clear(x, y)
        c.clear(39 - x, y)
    # light and shade
    for x, y in ((12, 5), (16, 4), (24, 4), (27, 6), (14, 8), (22, 8)):
        c.r(x, y, 2, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    for y in range(22, 34, 3):
        _salon2_sym(c, y, 11, 12, "hair_d", 2)
    _salon2_sym(c, 22, 8, 8, "hair_l", 3)
    _salon2_sym(c, 28, 7, 8, "hair_l", 3)
    _salon2_pts(c, [(10, 16), (10, 19)], "hair_d", mirror=True)


@part("hair.curlybob", "Curly bob", "salon", ("hair",))
def _hair_curlybob(c: Canvas, _f: str) -> None:
    c.r(10, 6, 20, 8, "hair")
    c.r(9, 12, 4, 14, "hair")
    c.r(27, 12, 4, 14, "hair")
    # curls around the outline, back to front
    for cx, cy, r in ((9, 25, 3), (10, 21, 3), (9, 17, 3), (10, 13, 3), (11, 9, 3), (13, 6, 3), (16, 4, 3), (19, 4, 3)):
        _salon2_curl(c, cx, cy, r)
        _salon2_curl(c, 39 - cx, cy, r)
    # curly fringe, ends at y14
    for cx in (14, 17, 20):
        _salon2_curl(c, cx, 11, 2.6)
        _salon2_curl(c, 39 - cx, 11, 2.6)
    # keep the temples tidy
    c.r(10, 12, 20, 1, "hair_d")
    _salon2_pts(c, [(12, 26), (11, 27)], "hair_d", mirror=True)


@part("hair.wavy", "Long wavy", "salon", ("hair",))
def _hair_wavy(c: Canvas, _f: str) -> None:
    import math
    _salon2_cap(c, 5)
    c.r(10, 10, 20, 3, "hair")
    # centre part with curtains
    _salon2_spans(c, 13, [(10, 16), (10, 14), (10, 12)], "hair")
    _salon2_spans(c, 13, [(23, 29), (25, 29), (27, 29)], "hair")
    c.r(19, 5, 2, 8, "hair_d")
    # long waves down both sides
    for i, y in enumerate(range(13, 42)):
        sh = round(2 * math.sin((y - 13) / 3.4))
        w = 5 if y < 36 else 5 - (y - 35) // 2
        x0 = 7 + sh
        c.r(x0, y, w, 1, "hair")
        c.r(39 - x0 - w + 1, y, w, 1, "hair")
        if y >= 17:
            c.p(x0 + w - 1, y, "hair_d")
            c.p(39 - x0 - w + 1, y, "hair_d")
            if y % 6 < 2:
                c.p(x0 + 1, y, "hair_l")
                c.p(38 - x0 - w + 1 + (w - 2), y, "hair_l")
    c.r(14, 7, 4, 1, "hair_l")
    c.r(23, 7, 3, 1, "hair_l")
    c.r(13, 8, 2, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")


@part("hair.shaggy", "Bed head", "salon", ("hair",))
def _hair_shaggy(c: Canvas, _f: str) -> None:
    c.r(10, 7, 20, 5, "hair")
    _salon2_cap(c, 6)
    # tufts at all angles
    for x, y, w, h in ((10, 4, 3, 3), (13, 2, 3, 5), (16, 3, 3, 4), (19, 1, 3, 6), (22, 2, 3, 5), (25, 3, 3, 4), (27, 5, 3, 3)):
        c.r(x, y, w, h, "hair")
    c.r(22, 1, 3, 1, "hair")   # cowlick
    c.r(24, 1, 2, 1, "hair")
    c.r(8, 6, 3, 2, "hair")    # stray tuft left
    c.r(7, 5, 2, 2, "hair")
    # ragged sides
    c.r(10, 10, 20, 3, "hair")
    for x, y, w, h in ((9, 12, 3, 3), (8, 14, 3, 3), (9, 17, 3, 3), (10, 20, 2, 2)):
        c.r(x, y, w, h, "hair")
    for x, y, w, h in ((28, 12, 3, 2), (29, 14, 3, 3), (28, 17, 4, 2), (30, 19, 3, 2), (31, 21, 2, 1)):
        c.r(x, y, w, h, "hair")
    # ragged fringe
    for x, y, w, h in ((11, 13, 2, 3), (14, 13, 2, 2), (17, 13, 3, 3), (21, 13, 2, 2), (24, 13, 3, 3), (27, 13, 2, 2)):
        c.r(x, y, w, h, "hair")
    # light and shade
    for x, y in ((13, 3), (16, 4), (19, 2), (22, 3), (25, 4), (11, 5), (14, 8), (20, 8), (26, 8)):
        c.r(x, y, 1, 2, "hair_l")
    for x, y in ((15, 6), (21, 6), (18, 9), (12, 10), (24, 10), (10, 15), (9, 18)):
        c.r(x, y, 2, 1, "hair_d")
    c.r(10, 12, 20, 1, "hair_d")
    _salon2_pts(c, [(12, 15), (15, 15), (19, 15), (22, 14), (26, 15), (28, 14)], "hair_d")
    _salon2_pts(c, [(31, 20), (30, 17)], "hair_d")


@part("hair.quiff", "Tall quiff", "salon", ("hair",))
def _hair_quiff(c: Canvas, _f: str) -> None:
    # faded sides
    c.r(10, 9, 20, 4, "hair_d")
    _salon2_sym(c, 13, 10, 11, "hair_d", 6)
    _salon2_sym(c, 13, 10, 10, "hair_d", 8)
    # the tall brushed-up tower, leaning forward to the right, reaching y1
    _salon2_spans(c, 1, [(18, 28), (15, 30), (13, 30), (13, 29), (13, 29), (12, 29), (12, 29), (11, 29)], "hair")
    c.r(29, 3, 2, 3, "hair")
    c.r(10, 9, 20, 4, "hair")
    c.r(10, 12, 20, 1, "hair_d")
    # widow's peak and a lifted front
    c.r(18, 13, 4, 1, "hair")
    c.r(12, 13, 2, 1, "hair")
    c.r(26, 13, 2, 1, "hair")
    # swept ridges
    for x, y, w in ((19, 1, 5), (16, 2, 6), (14, 4, 6), (14, 6, 5), (13, 8, 4)):
        c.r(x, y, w, 1, "hair_l")
    for x, y, w in ((25, 2, 4), (22, 4, 6), (21, 6, 7), (19, 8, 8), (16, 10, 10)):
        c.r(x, y, w, 1, "hair_d")
    c.r(28, 3, 1, 3, "hair_d")
    c.r(27, 10, 2, 2, "hair_d")


@part("hair.twists", "Twists", "salon", ("hair", "accent"))
def _hair_twists(c: Canvas, _f: str) -> None:
    _salon2_cap(c, 6)
    c.r(10, 10, 20, 3, "hair")
    # twist tips on top
    _salon2_sym(c, 4, 12, 13, "hair", 3)
    _salon2_sym(c, 3, 15, 16, "hair", 4)
    c.r(18, 2, 4, 5, "hair")
    c.r(18, 2, 2, 1, "hair_l")
    _salon2_sym(c, 3, 15, 15, "hair_l", 1)
    # short front twists, ending at y14
    for x in (12, 15, 24, 27):
        c.r(x, 13, 2, 2, "hair")
    c.r(10, 12, 20, 1, "hair_d")
    # the hanging locks: (x, y0, length), a twisted pattern and accent beads
    locks = [(6, 12, 22), (8, 12, 28), (10, 13, 22), (12, 14, 13)]
    for x, y0, n in locks:
        for i in range(n):
            y = y0 + i
            if i % 3 == 2:
                cols = ("hair_d", "hair_d")
            elif i % 3 == 1:
                cols = ("hair", "hair_d")
            else:
                cols = ("hair_l", "hair")
            for xx, col in ((x, cols[0]), (x + 1, cols[1])):
                c.p(xx, y, col)
                c.p(39 - xx, y, col)
        # a bead at the tip
        c.r(x, y0 + n - 2, 2, 2, "accent")
        c.r(38 - x, y0 + n - 2, 2, 2, "accent")
        c.p(x, y0 + n - 2, "accent_l")
        c.p(39 - x, y0 + n - 2, "accent_l")
        c.p(x + 1, y0 + n - 1, "accent_d")
        c.p(38 - x, y0 + n - 1, "accent_d")


@part("hair.braidpair", "Braid pair", "salon", ("hair", "accent"))
def _hair_braidpair(c: Canvas, _f: str) -> None:
    _salon2_cap(c, 5)
    c.r(10, 10, 20, 3, "hair")
    # side-parted fringe
    _salon2_spans(c, 13, [(10, 17), (10, 15), (11, 14)], "hair")
    _salon2_spans(c, 13, [(22, 29), (24, 29), (25, 28)], "hair")
    c.r(19, 5, 2, 8, "hair_d")
    c.r(14, 7, 4, 1, "hair_l")
    c.r(23, 7, 3, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")
    # hair gathered behind the ears into two ties
    _salon2_sym(c, 13, 9, 11, "hair", 6)
    _salon2_sym(c, 15, 9, 9, "hair_d", 4)
    _salon2_sym(c, 19, 8, 11, "accent", 2)
    _salon2_pts(c, [(8, 19)], "accent_l", mirror=True)
    # the braids hang over the shoulders: 3 wide, interlocking
    for i, y in enumerate(range(21, 40)):
        w = 3 if y < 38 else 2
        pat = ("hair", "hair", "hair_d") if (i // 2) % 2 == 0 else ("hair_d", "hair", "hair")
        x0 = 8 if w == 3 else 9
        for k in range(w):
            c.p(x0 + k, y, pat[k])
            c.p(39 - x0 - k, y, pat[k])
        if i % 4 == 0:
            c.p(x0 + 1, y, "hair_l")
            c.p(38 - x0, y, "hair_l")
    _salon2_sym(c, 39, 8, 10, "accent", 2)
    _salon2_pts(c, [(8, 39)], "accent_l", mirror=True)
    _salon2_sym(c, 41, 9, 10, "hair_d", 1)


@part("hair.afro", "Huge afro", "salon", ("hair",))
def _hair_afro(c: Canvas, _f: str) -> None:
    cx, cy, rx, ry = 19.5, 12.5, 17.5, 11.5
    cells = set()
    for y in range(0, 26):
        for x in range(0, 40):
            if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0:
                cells.add((x, y))
    # the face hole: the afro frames the face from y14
    for x in range(12, 28):
        for y in range(14, 28):
            cells.discard((x, y))
    for x, y in cells:
        c.p(x, y, "hair")
    # curl texture: little arcs of light and shade
    for x, y in sorted(cells):
        if (x * 3 + y * 5) % 13 == 0 and (x, y + 1) in cells:
            c.p(x, y, "hair_l")
        elif (x * 5 + y * 3) % 23 == 0 and (x + 1, y) in cells:
            c.p(x, y, "hair_d")
    # shade the hairline and the underside of the puff
    for x, y in sorted(cells):
        if y == 13 and 11 <= x <= 28:
            c.p(x, y, "hair_d")
        elif (x, y + 1) not in cells and y > 13:
            c.p(x, y, "hair_d")
    # highlights on the crown
    for x, y, w in ((10, 3, 4), (15, 2, 3), (6, 7, 2), (24, 2, 3), (28, 4, 3)):
        c.r(x, y, w, 1, "hair_l")


@part("hair.hime", "Hime cut", "salon", ("hair",))
def _hair_hime(c: Canvas, _f: str) -> None:
    _salon2_cap(c, 5)
    c.r(10, 10, 20, 3, "hair")
    # blunt straight bangs, ending at y14
    c.r(11, 13, 18, 2, "hair")
    c.r(16, 13, 1, 2, "hair_d")
    c.r(23, 13, 1, 2, "hair_d")
    c.r(11, 14, 18, 1, "hair_d")
    # long straight side locks, one slab each side, blunt ends
    _salon2_sym(c, 15, 8, 12, "hair", 20)
    _salon2_sym(c, 15, 8, 8, "hair_d", 20)
    _salon2_sym(c, 15, 12, 12, "hair_d", 20)
    _salon2_sym(c, 34, 8, 12, "hair_d", 1)
    for y in range(17, 34, 4):
        _salon2_sym(c, y, 10, 10, "hair_l", 2)
    # halo sheen
    c.r(14, 7, 5, 1, "hair_l")
    c.r(21, 7, 5, 1, "hair_l")
    c.r(12, 8, 2, 1, "hair_l")
    c.r(26, 8, 2, 1, "hair_l")
    c.r(10, 12, 20, 1, "hair_d")


# ---- pack: Closet 2 (closet2) ---------------------------------------------

_PACK = "closet"


def _closet2_m(c: Canvas, x: int, y: int, w: int, h: int, col) -> None:
    """A rectangle and its mirror across the centre line (x -> 39 - x)."""
    c.r(x, y, w, h, col)
    c.r(W - x - w, y, w, h, col)


def _closet2_mp(c: Canvas, x: int, y: int, col) -> None:
    c.p(x, y, col)
    c.p(W - 1 - x, y, col)


def _closet2_stamp(c: Canvas, ox: int, oy: int, rows: list[str], legend: dict, edge: str | None = "") -> None:
    """ASCII pixel art; '.' is empty. Cells in `edge` (all when "") get a dark outline on empty
    4-neighbours; edge=None means no outline."""
    n = len(rows[0])
    assert all(len(r) == n for r in rows), rows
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


_GREEN = (46, 168, 92)
_GREEN_D = (28, 118, 66)
_STEEL = (170, 178, 196)
_STEEL_D = (110, 118, 142)
_VEST = (38, 32, 54)
_VEST_L = (66, 58, 88)


# ---------------------------------------------------------------------------
# outfits

@part("outfit.hawaiian", "Hawaiian shirt", _PACK, ("outfit", "accent", "skin"))
def _outfit_hawaiian(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(8, 33, 24, 11, "outfit")
    _closet2_m(c, 5, 33, 4, 5, "outfit")
    _closet2_m(c, 5, 37, 4, 1, "outfit_d")
    _closet2_m(c, 5, 38, 3, 6, "skin")
    _closet2_m(c, 5, 38, 1, 6, "skin_l")
    c.r(34, 38, 1, 6, "skin_d")
    c.r(6, 33, 1, 4, "outfit_l")
    # open collar with a V of chest
    _closet2_m(c, 14, 31, 3, 2, "outfit_l")
    _closet2_m(c, 16, 32, 1, 1, "outfit_d")
    c.r(17, 32, 6, 1, "skin")
    c.r(18, 33, 4, 1, "skin")
    c.r(19, 34, 2, 1, "skin")
    _closet2_m(c, 17, 33, 1, 1, "outfit_d")
    _closet2_m(c, 18, 34, 1, 1, "outfit_d")
    c.r(19, 35, 2, 9, "outfit_d")
    _closet2_m(c, 17, 35, 1, 1, "outfit_l")
    # print: leaves and hibiscus
    for lx, ly in ((10, 36), (13, 40), (24, 37), (28, 41), (8, 41), (31, 35)):
        c.p(lx, ly, "accent_d")
        c.p(lx + 1, ly + 1, "accent_d")
        c.p(lx + 1, ly, "accent")
    for fx, fy, col in ((11, 34, "pink"), (27, 35, "yl"), (14, 38, "wh"), (22, 40, "pink"), (29, 39, "wh"),
                        (10, 42, "yl"), (7, 34, "pink"), (32, 42, "pink")):
        c.p(fx, fy, col)
        c.p(fx - 1, fy, col)
        c.p(fx + 1, fy, col)
        c.p(fx, fy - 1, col)
        c.p(fx, fy + 1, col)
        c.p(fx, fy, "accent_l")


@part("outfit.denimjacket", "Denim jacket", _PACK, ("outfit", "accent"))
def _outfit_denimjacket(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(5, 33, 30, 11, "outfit")
    c.r(6, 33, 1, 10, "outfit_l")
    # tee in the open front
    c.r(15, 32, 10, 12, "accent")
    c.r(17, 32, 6, 1, "accent_d")
    c.r(18, 33, 4, 1, "accent_d")
    c.r(19, 38, 2, 2, "accent_l")
    # front edges, collar, buttons
    _closet2_m(c, 15, 33, 1, 11, "outfit_d")
    _closet2_m(c, 12, 31, 4, 2, "outfit_l")
    _closet2_m(c, 13, 33, 2, 1, "outfit_l")
    _closet2_m(c, 12, 32, 1, 1, "outfit_d")
    _closet2_m(c, 13, 35, 1, 1, "yl")
    _closet2_m(c, 13, 39, 1, 1, "yl")
    # chest pockets with flaps and stitching
    _closet2_m(c, 8, 35, 5, 2, "outfit_d")
    _closet2_m(c, 8, 37, 5, 3, "outfit_l")
    _closet2_m(c, 10, 36, 1, 1, "yl")
    _closet2_m(c, 9, 38, 3, 1, "outfit")
    # seams, cuffs, waistband
    _closet2_m(c, 9, 34, 1, 10, "outfit_d")
    _closet2_m(c, 5, 41, 4, 3, "outfit_d")
    _closet2_m(c, 6, 41, 1, 1, "yl")
    c.r(10, 42, 5, 2, "outfit_d")
    c.r(25, 42, 5, 2, "outfit_d")


@part("outfit.tanktop", "Tank top", _PACK, ("outfit", "accent", "skin"))
def _outfit_tanktop(c: Canvas, _f: str) -> None:
    # bare shoulders and arms, a narrow top
    c.r(8, 32, 24, 2, "skin")
    _closet2_m(c, 5, 34, 5, 10, "skin")
    _closet2_m(c, 5, 34, 1, 10, "skin_l")
    c.r(34, 34, 1, 10, "skin_d")
    _closet2_m(c, 9, 36, 1, 8, "skin_d")
    c.r(10, 34, 20, 10, "outfit")
    _closet2_m(c, 11, 32, 3, 3, "outfit")
    c.r(14, 34, 12, 1, "skin")
    c.r(16, 35, 8, 1, "skin")
    c.r(18, 36, 4, 1, "skin")
    _closet2_m(c, 14, 35, 2, 1, "outfit_d")
    _closet2_m(c, 16, 36, 2, 1, "outfit_d")
    c.r(18, 37, 4, 1, "outfit_d")
    c.r(10, 34, 1, 10, "outfit_l")
    c.r(10, 41, 20, 1, "accent")
    c.r(10, 42, 20, 2, "outfit_d")
    # logo: a little heart
    for x, y in ((24, 37), (26, 37), (23, 38), (24, 38), (25, 38), (26, 38), (27, 38), (24, 39), (25, 39),
                 (26, 39), (25, 40)):
        c.p(x, y, "accent_l")
    c.p(24, 38, "accent")


@part("outfit.poncho", "Poncho", _PACK, ("outfit", "accent"))
def _outfit_poncho(c: Canvas, _f: str) -> None:
    for y in range(32, 44):
        x0 = max(2, 10 - ((y - 32) * 8 + 5) // 11)
        c.r(x0, y, W - 2 * x0, 1, "outfit")
        c.p(x0, y, "outfit_l")
    # neckline
    c.r(14, 31, 12, 2, "outfit_d")
    c.r(16, 32, 8, 1, "outfit")
    c.r(15, 33, 10, 1, "outfit_d")
    # zigzag band
    for x in range(4, 36):
        c.p(x, 38, "accent_d")
        c.p(x, 39 if (x // 2) % 2 == 0 else 40, "accent")
    for x in range(3, 37, 4):
        c.p(x, 38, "accent_l")
    for x in range(14, 26, 2):
        c.p(x, 35, "accent_l")
    for x in range(16, 24, 3):
        c.p(x, 36, "outfit_d")
    # fringe
    c.r(2, 42, 36, 1, "accent_d")
    for x in range(2, 38, 2):
        c.p(x, 43, "accent")
    for x in range(3, 38, 2):
        c.p(x, 43, "accent_d")


@part("outfit.apron", "Apron", _PACK, ("outfit", "accent", "skin"))
def _outfit_apron(c: Canvas, _f: str) -> None:
    # short-sleeved shirt underneath
    c.r(7, 32, 26, 1, "accent")
    c.r(8, 33, 24, 11, "accent")
    _closet2_m(c, 5, 33, 4, 5, "accent")
    _closet2_m(c, 5, 37, 4, 1, "accent_d")
    _closet2_m(c, 5, 38, 3, 6, "skin")
    _closet2_m(c, 5, 38, 1, 6, "skin_l")
    c.r(34, 38, 1, 6, "skin_d")
    c.r(6, 33, 1, 4, "accent_l")
    c.r(17, 31, 6, 1, "accent_d")
    # apron: halter straps, bib, skirt
    _closet2_m(c, 14, 31, 2, 3, "outfit")
    c.r(14, 34, 12, 3, "outfit")
    c.r(12, 37, 16, 7, "outfit")
    c.r(14, 34, 1, 10, "outfit_l")
    c.r(25, 37, 3, 6, "outfit_d")
    _closet2_m(c, 12, 37, 1, 1, "accent")
    c.r(10, 37, 3, 2, "outfit_d")
    c.r(27, 37, 3, 2, "outfit_d")
    c.r(13, 37, 14, 1, "outfit_l")
    # pocket and trim
    c.r(16, 39, 8, 3, "outfit_l")
    c.r(16, 39, 8, 1, "outfit_d")
    c.r(19, 40, 2, 1, "accent")
    c.r(18, 36, 4, 1, "accent_l")
    c.r(12, 43, 16, 1, "outfit_d")
    for x in range(13, 28, 3):
        c.p(x, 42, "accent_l")


@part("outfit.tuxedo", "Tuxedo", _PACK, ("outfit", "accent"))
def _outfit_tuxedo(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(6, 33, 28, 11, "outfit")
    c.r(7, 33, 1, 10, "outfit_l")
    _closet2_m(c, 5, 34, 2, 10, "outfit")
    _closet2_m(c, 5, 42, 3, 1, "wh")
    _closet2_m(c, 5, 43, 3, 1, "outfit_d")
    # shirt front
    c.r(16, 31, 8, 13, "wh")
    c.r(17, 31, 6, 1, "st")
    # shawl lapels
    for i in range(7):
        _closet2_m(c, 14 + i // 3, 32 + i, 2 - i // 5, 1, "outfit_l")
        _closet2_m(c, 15 + i // 3, 32 + i, 1, 1, "outfit_d")
    _closet2_m(c, 13, 31, 3, 2, "outfit_l")
    _closet2_m(c, 14, 36, 2, 8, "outfit")
    _closet2_m(c, 15, 38, 1, 6, "outfit_d")
    # bow tie, studs, cummerbund, pocket square
    _closet2_m(c, 16, 32, 3, 2, "accent")
    c.r(19, 32, 2, 2, "accent_d")
    _closet2_m(c, 16, 32, 3, 1, "accent_l")
    c.r(19, 32, 2, 1, "accent")
    for y in (35, 37, 39):
        c.r(19, y, 2, 1, "dk")
    c.r(14, 41, 12, 2, "accent")
    c.r(14, 41, 12, 1, "accent_l")
    c.r(8, 36, 3, 1, "wh")
    c.p(9, 35, "pink")
    c.p(10, 35, "wh")
    c.r(8, 40, 4, 1, "outfit_d")
    c.r(28, 40, 4, 1, "outfit_d")


@part("outfit.spacesuit", "Space suit", _PACK, ("outfit", "accent"))
def _outfit_spacesuit(c: Canvas, _f: str) -> None:
    c.r(8, 32, 24, 1, "outfit")
    c.r(5, 33, 30, 11, "outfit")
    _closet2_m(c, 4, 33, 5, 11, "outfit")
    _closet2_m(c, 4, 33, 5, 2, "outfit_l")
    c.r(4, 33, 1, 11, "outfit_l")
    # neck ring
    c.r(13, 31, 14, 3, "accent_d")
    c.r(13, 31, 14, 1, "accent_l")
    c.r(14, 32, 12, 1, "accent")
    c.r(17, 33, 6, 1, "outfit_d")
    _closet2_m(c, 14, 33, 2, 1, "outfit_d")
    _closet2_m(c, 13, 32, 1, 1, "wh")
    # arm joints, cuffs, belt
    _closet2_m(c, 4, 38, 5, 1, "outfit_d")
    _closet2_m(c, 4, 41, 5, 3, "accent")
    _closet2_m(c, 4, 41, 5, 1, "accent_l")
    _closet2_m(c, 9, 34, 1, 10, "outfit_d")
    c.r(10, 42, 20, 1, "accent_d")
    c.r(10, 43, 20, 1, "outfit_d")
    # chest control box
    c.r(15, 36, 10, 5, "dk")
    c.r(15, 36, 10, 1, "outfit_d")
    c.p(16, 38, "cyan")
    c.p(18, 38, "pink")
    c.p(20, 38, "yl")
    c.p(22, 38, "cyan")
    c.r(16, 39, 8, 1, "navy")
    c.p(17, 39, "st")
    # mission patch on the left chest, flag on the right arm
    c.r(10, 35, 4, 4, "accent")
    c.r(10, 35, 4, 1, "accent_l")
    c.r(10, 38, 4, 1, "accent_d")
    c.p(11, 36, "st")
    c.p(12, 37, "yl")
    c.r(28, 36, 4, 3, "wh")
    c.r(28, 36, 4, 1, "pink")
    c.r(28, 38, 4, 1, "cyan")


@part("outfit.varsity", "Varsity jacket", _PACK, ("outfit", "accent"))
def _outfit_varsity(c: Canvas, _f: str) -> None:
    c.r(8, 32, 24, 1, "outfit")
    c.r(8, 33, 24, 11, "outfit")
    # contrast sleeves
    _closet2_m(c, 5, 33, 4, 11, "wh")
    _closet2_m(c, 5, 35, 4, 1, "accent")
    _closet2_m(c, 5, 37, 4, 1, "accent")
    _closet2_m(c, 5, 42, 4, 2, "accent_d")
    c.r(5, 33, 1, 9, "st")
    _closet2_m(c, 8, 34, 1, 10, "outfit_d")
    # ribbed collar and waistband
    c.r(13, 31, 14, 2, "accent")
    c.r(13, 31, 14, 1, "accent_l")
    _closet2_m(c, 16, 33, 1, 1, "accent_d")
    c.r(17, 33, 6, 1, "outfit_d")
    c.r(9, 42, 22, 2, "accent_d")
    c.r(9, 42, 22, 1, "accent")
    # snaps and welt pockets
    c.r(19, 33, 2, 9, "outfit_d")
    for y in (35, 38, 41):
        c.p(19, y, "wh")
    _closet2_m(c, 11, 40, 4, 1, "outfit_d")
    # the letter C on the chest
    for x, y in ((11, 35), (12, 35), (13, 35), (10, 36), (10, 37), (10, 38), (11, 39), (12, 39), (13, 39)):
        c.p(x, y, "accent_l")
    for x, y in ((11, 36), (11, 37), (11, 38)):
        c.p(x, y, "outfit")
    c.p(9, 36, "wh")
    c.p(9, 38, "wh")


@part("outfit.raincoat", "Raincoat", _PACK, ("outfit", "accent"))
def _outfit_raincoat(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(5, 33, 30, 8, "outfit")
    # flared hem
    for i, y in enumerate((41, 42, 43)):
        c.r(4 - i // 2, y, 32 + 2 * (i // 2), 1, "outfit")
    c.r(6, 33, 1, 10, "outfit_l")
    c.r(5, 33, 1, 1, "outfit_l")
    # hood bunched at the neck with a ruff
    c.r(12, 31, 16, 3, "outfit_l")
    c.r(11, 32, 1, 2, "outfit_l")
    c.r(28, 32, 1, 2, "outfit_l")
    c.r(13, 34, 14, 1, "outfit_d")
    for x in range(13, 27, 2):
        c.p(x, 34, "outfit_l")
    c.r(14, 33, 12, 1, "outfit")
    c.r(16, 31, 8, 1, "outfit_d")
    # storm placket, snaps, pockets
    c.r(19, 35, 2, 9, "outfit_d")
    c.r(18, 35, 1, 9, "outfit")
    for y in (36, 39, 42):
        c.p(19, y, "accent")
        c.p(20, y, "accent_l")
    _closet2_m(c, 9, 38, 6, 3, "outfit_d")
    _closet2_m(c, 9, 38, 6, 1, "outfit")
    # elastic cuffs and reflective strip
    _closet2_m(c, 5, 38, 4, 1, "outfit_d")
    _closet2_m(c, 5, 39, 4, 2, "accent_d")
    c.r(5, 41, 30, 1, "accent")
    # raindrop shine
    for x, y in ((11, 35), (28, 36), (8, 34), (24, 40)):
        c.p(x, y, "outfit_l")
        c.p(x, y + 1, "outfit_l")


@part("outfit.pouchhoodie", "Pouch hoodie", _PACK, ("outfit", "accent"))
def _outfit_pouchhoodie(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(5, 33, 30, 11, "outfit")
    c.r(6, 33, 1, 10, "outfit_l")
    # rolled hood
    c.r(11, 31, 18, 2, "outfit_l")
    c.r(12, 33, 16, 1, "outfit_d")
    c.r(15, 33, 10, 1, "outfit_l")
    c.r(14, 32, 12, 1, "outfit_d")
    c.r(16, 31, 8, 1, "outfit_d")
    # drawstrings with aglets
    for x in (16, 23):
        c.r(x, 34, 1, 5, "accent")
        c.p(x, 39, "accent_l")
        c.p(x, 33, "accent_d")
    # sleeves and ribbed cuffs and hem
    _closet2_m(c, 8, 34, 1, 9, "outfit_d")
    _closet2_m(c, 5, 41, 4, 3, "outfit_d")
    c.r(9, 42, 22, 2, "outfit_d")
    for x in range(10, 30, 2):
        c.p(x, 42, "outfit")
    for x in range(5, 9):
        if x % 2:
            c.p(x, 42, "outfit")
    # kangaroo pouch
    c.r(11, 38, 18, 4, "outfit_d")
    c.r(12, 38, 16, 1, "outfit_l")
    c.r(12, 39, 16, 2, "outfit")
    c.r(19, 38, 2, 4, "outfit_d")
    _closet2_m(c, 11, 38, 1, 1, "outfit_d")
    _closet2_m(c, 12, 37, 1, 1, "outfit_l")
    _closet2_m(c, 13, 41, 1, 1, "outfit_d")


@part("outfit.wizardrobe", "Wizard robe", _PACK, ("outfit", "accent"))
def _outfit_wizardrobe(c: Canvas, _f: str) -> None:
    c.r(8, 32, 24, 12, "outfit")
    # bell sleeves
    _closet2_m(c, 2, 33, 8, 11, "outfit")
    c.r(2, 33, 1, 11, "outfit_l")
    _closet2_m(c, 9, 35, 1, 9, "outfit_d")
    # mantle over the shoulders
    c.r(9, 32, 22, 3, "outfit_d")
    c.r(9, 34, 22, 1, "accent")
    c.r(14, 31, 12, 2, "outfit_d")
    c.r(16, 32, 8, 1, "outfit")
    # rope belt with tassel, then trim down the front opening and on the sleeve hems
    c.r(10, 38, 20, 1, "accent_d")
    c.r(25, 38, 2, 2, "accent_l")
    c.r(25, 40, 1, 3, "accent")
    c.r(26, 40, 1, 2, "accent_d")
    c.r(19, 35, 2, 9, "outfit_d")
    _closet2_m(c, 18, 35, 1, 9, "accent")
    _closet2_m(c, 2, 42, 8, 2, "accent")
    _closet2_m(c, 2, 42, 8, 1, "accent_l")
    for x in range(2, 10, 2):
        c.p(x, 41, "accent_d")
        c.p(W - 1 - x, 41, "accent_d")
    # stars and a crescent
    for x, y in ((12, 37), (14, 41), (5, 36), (34, 37), (6, 39), (31, 41), (28, 36)):
        c.p(x, y, "st")
    for x, y in ((11, 40), (30, 39), (4, 38), (35, 35)):
        c.p(x, y, "yl")
    c.p(12, 37, "yl")
    c.p(12, 36, "st")
    c.p(11, 37, "st")
    c.p(13, 37, "st")
    c.p(12, 38, "st")


@part("outfit.punkvest", "Punk vest", _PACK, ("outfit", "accent", "skin"))
def _outfit_punkvest(c: Canvas, _f: str) -> None:
    c.r(7, 32, 26, 1, "outfit")
    c.r(8, 33, 24, 11, "outfit")
    _closet2_m(c, 5, 33, 4, 4, "outfit")
    _closet2_m(c, 5, 36, 4, 1, "outfit_d")
    _closet2_m(c, 5, 37, 3, 7, "skin")
    _closet2_m(c, 5, 37, 1, 7, "skin_l")
    c.r(34, 37, 1, 7, "skin_d")
    # torn tee front with an accent mark
    c.r(16, 32, 8, 12, "outfit")
    c.r(17, 32, 6, 1, "outfit_d")
    for x, y in ((18, 36), (19, 37), (20, 38), (21, 39), (21, 36), (20, 37), (19, 38), (18, 39)):
        c.p(x, y, "accent_l" if x < 20 else "accent")
    # leather vest panels
    for y in range(32, 44):
        _closet2_m(c, 9, y, 7, 1, _VEST)
    _closet2_m(c, 9, 32, 1, 12, _VEST_L)
    _closet2_m(c, 14, 33, 2, 1, _VEST_L)
    _closet2_m(c, 13, 31, 3, 2, _VEST)
    _closet2_m(c, 15, 34, 1, 1, _VEST_L)
    _closet2_m(c, 15, 36, 1, 8, "dk")
    # studs along the lapel edge and shoulders, chain and a pin
    for y in (34, 36, 38, 40, 42):
        _closet2_mp(c, 15, y, "st")
    for x in (10, 12):
        _closet2_mp(c, x, 33, "st")
    _closet2_mp(c, 13, 31, "st")
    for x, y in ((10, 41), (11, 42), (12, 42), (13, 41)):
        c.p(x, y, "yl")
    c.p(10, 37, "accent")
    c.p(11, 37, "accent_l")
    c.p(10, 38, "accent_d")
    c.p(11, 38, "accent")
    c.r(9, 43, 7, 1, "dk")
    c.r(24, 43, 7, 1, "dk")


# ---------------------------------------------------------------------------
# neck pieces (detail layer: x 15..24, y 28..38)

@part("neck.scarf", "Scarf & knot", _PACK, ("accent",))
def _neck_scarf(c: Canvas, _f: str) -> None:
    _closet2_stamp(c, 14, 30, [
        "..llllllll..",
        ".aaaaaaaaaa.",
        ".dddaaaaddd.",
        "...kkkkkk...",
        "...aaa.aaa..",
        "...alk.alk..",
        "...aaa.aaa..",
        "...ada.aad..",
        "...a.a.a.a..",
    ], {"l": "accent_l", "a": "accent", "d": "accent_d", "k": "accent_d"})
    c.r(18, 33, 4, 1, "accent_d")
    c.p(19, 33, "accent")
    c.p(20, 33, "accent_l")
    c.r(17, 35, 3, 1, "accent_l")
    c.r(21, 35, 3, 1, "accent_l")


@part("neck.headphones", "Headphones around neck", _PACK, ("accent",))
def _neck_headphones(c: Canvas, _f: str) -> None:
    # the band runs up either side of the neck
    for y in range(28, 32):
        c.p(15, y, "dk")
        c.p(24, y, "dk")
    c.p(14, 31, "dk")
    c.p(25, 31, "dk")
    c.p(15, 28, "o")
    c.p(24, 28, "o")
    # the cups resting on the collarbones
    for ox in (11, 25):
        _closet2_stamp(c, ox, 32, [
            ".dddd.",
            "dllaad",
            "dlaaad",
            "dlaaad",
            "dlaaad",
            ".dddd.",
        ], {"d": "dk", "l": "accent_l", "a": "accent"}, edge="d")
    # cushion shine
    c.p(12, 33, "wh")
    c.p(27, 33, "wh")


@part("neck.lei", "Flower lei", _PACK, ("accent",))
def _neck_lei(c: Canvas, _f: str) -> None:
    pts = [(15, 29, "pink"), (17, 31, "yl"), (14, 31, "accent"), (19, 33, "pink"), (15, 33, "wh"),
           (17, 35, "accent"), (20, 36, "yl"), (22, 34, "wh")]
    # green strand first
    for x, y in ((16, 29), (16, 30), (15, 31), (15, 32), (16, 33), (17, 34), (18, 35), (19, 36), (20, 37),
                 (21, 36), (22, 35), (23, 33), (24, 31), (24, 30), (23, 29)):
        c.p(x, y, _GREEN_D)
    # mirror-ish blossoms
    def flower(cx: int, cy: int, petal, mid) -> None:
        for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):
            c.p(cx + dx, cy + dy, petal)
        c.p(cx, cy, mid)
    flower(14, 30, "pink", "yl")
    flower(25, 30, "accent", "yl")
    flower(16, 33, "yl", "pink")
    flower(23, 33, "wh", "accent")
    flower(18, 35, "accent", "yl")
    flower(21, 36, "pink", "yl")
    flower(19, 37, "wh", "pink")
    c.p(19, 33, _GREEN)
    c.p(20, 34, _GREEN)
    c.p(17, 31, _GREEN)
    c.p(22, 31, _GREEN)
    c.p(15, 36, _GREEN)
    c.p(24, 35, _GREEN)
    for x, y in ((13, 30), (26, 30), (15, 32), (24, 32)):
        c.p(x, y, _GREEN_D)
    _ = pts


@part("neck.stethoscope", "Stethoscope", _PACK, ("accent",))
def _neck_stethoscope(c: Canvas, _f: str) -> None:
    # tubing over each shoulder meeting in a Y, down to the chest piece
    left = [(15, 28), (15, 29), (15, 30), (15, 31), (16, 32), (16, 33), (17, 34), (18, 35), (19, 36), (19, 37)]
    right = [(24, 28), (24, 29), (24, 30), (24, 31), (23, 32), (23, 33), (22, 34), (21, 35), (20, 36), (20, 37)]
    for x, y in left + right:
        c.p(x - 1 if y < 36 and x < 19 else x, y, "o") if False else None
    for x, y in left:
        c.p(x - 1, y, "o")
    for x, y in right:
        c.p(x + 1, y, "o")
    for x, y in left + right:
        c.p(x, y, "accent")
    for x, y in left[:6] + right[:6]:
        pass
    for x, y in ((15, 29), (16, 33), (18, 35)):
        c.p(x, y, "accent_l")
    for x, y in ((24, 30), (23, 32), (21, 35)):
        c.p(x, y, "accent_d")
    # chest piece
    _closet2_stamp(c, 17, 37, [
        ".dddd.",
        "dsssSd",
        "dsmmSd",
        "dSSSSd",
        ".dddd.",
    ], {"d": "dk", "s": "wh", "S": _STEEL_D, "m": _STEEL}, edge=None)
    c.p(18, 37, "dk")
    c.p(21, 37, "dk")
    c.r(19, 36, 2, 1, "dk")
    c.p(19, 36, "accent")
    c.p(20, 36, "accent")
    for x in range(16, 24):
        pass


@part("neck.ruffle", "Ruffled collar", _PACK, ("accent",))
def _neck_ruffle(c: Canvas, _f: str) -> None:
    _closet2_stamp(c, 13, 29, [
        "...wwwwwwww...",
        "..wwwwwwwwww..",
        ".wwdwwwwwwdww.",
        "wwdwwdwwdwwdww",
        ".dwdwdwwdwdwd.",
    ], {"w": "wh", "d": (176, 184, 214)})
    # a brooch at the throat
    c.r(19, 33, 2, 2, "accent")
    c.r(19, 33, 2, 1, "accent_l")
    c.p(20, 34, "accent_d")
    c.p(19, 33, "wh")


@part("neck.lanyard", "Lanyard & badge", _PACK, ("accent",))
def _neck_lanyard(c: Canvas, _f: str) -> None:
    for i in range(7):
        c.p(16 + i // 2 - 1 + (1 if i > 4 else 0), 28 + i, "o") if False else None
    left = [(15, 28), (15, 29), (16, 30), (16, 31), (17, 32), (18, 33), (18, 34)]
    right = [(24, 28), (24, 29), (23, 30), (23, 31), (22, 32), (21, 33), (21, 34)]
    for x, y in left:
        c.p(x - 1, y, "o")
        c.p(x + 1, y, "o") if y > 31 else None
    for x, y in right:
        c.p(x + 1, y, "o")
        c.p(x - 1, y, "o") if y > 31 else None
    for x, y in left + right:
        c.p(x, y, "accent")
    for x, y in ((15, 29), (16, 31), (18, 33)):
        c.p(x, y, "accent_l")
    for x, y in ((24, 29), (23, 31), (21, 33)):
        c.p(x, y, "accent_d")
    # clip
    c.r(18, 35, 4, 1, "o")
    c.r(19, 34, 2, 1, _STEEL)
    c.r(19, 35, 2, 1, "st")
    # the badge card
    _closet2_stamp(c, 16, 36, [
        "wwwwwwww",
        "aaaaaaaa",
        "wppwdddw",
        "wppwwwdw",
        "wwwwwwww",
    ], {"w": "wh", "a": "accent", "p": "pink", "d": "dk"}, edge="wa")
    c.p(17, 38, "dk")
    c.p(18, 38, "dk")
    c.p(17, 37, "bl")
    c.p(18, 37, "pink")
    c.p(17, 38, (160, 100, 70))
    c.p(18, 38, (160, 100, 70))
    c.p(17, 37, (240, 190, 160))
    c.p(18, 37, (240, 190, 160))


# ---- pack: Hats & Extras 2 (extras2) --------------------------------------

# ---------------------------------------------------------------------------
# helpers (private, prefixed _extras2_)

Pix = set[tuple[int, int]]


def _extras2_art(c: Canvas, x: int, y: int, rows: list[str], legend: dict) -> Pix:
    """Draw ASCII rows ('.' empty, other chars via legend); returns the pixels drawn."""
    drawn: Pix = set()
    for dy, row in enumerate(rows):
        for dx, ch in enumerate(row):
            if ch != ".":
                c.p(x + dx, y + dy, legend[ch])
                drawn.add((x + dx, y + dy))
    return drawn


def _extras2_mirror(rows: list[str]) -> list[str]:
    return [r[::-1] for r in rows]


def _extras2_sym(c: Canvas, x: int, y: int, rows: list[str], legend: dict) -> Pix:
    """Draw the left half at x and its mirror image about the 19|20 seam."""
    drawn = _extras2_art(c, x, y, rows, legend)
    for (px, py) in list(drawn):
        col = legend[rows[py - y][px - x]]
        c.p(39 - px, py, col)
        drawn.add((39 - px, py))
    return drawn


def _extras2_rows(c: Canvas, spec: list[tuple[int, int]], col) -> None:
    """Rows centred on the seam: (y, n) draws x = 20-n .. 19+n."""
    for y, n in spec:
        c.r(20 - n, y, 2 * n, 1, col)


def _extras2_halo(c: Canvas, drawn: Pix, col="o") -> None:
    """A dark edge round a floating piece, on pixels that are still empty."""
    edge = set()
    for (x, y) in drawn:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (x + dx, y + dy)
            if n not in drawn and 0 <= n[0] < W and 0 <= n[1] < H and c.px[n[0], n[1]][3] == 0:
                edge.add(n)
    for (x, y) in edge:
        c.p(x, y, col)


def _extras2_flower(c: Canvas, cx: int, cy: int, petal, mid) -> None:
    for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):
        c.p(cx + dx, cy + dy, petal)
    c.p(cx, cy, mid)


def _extras2_line(x0: int, y0: int, x1: int, y1: int) -> list[tuple[int, int]]:
    """Pixels along a line (Bresenham)."""
    pts = []
    dx, dy = abs(x1 - x0), -abs(y1 - y0)
    sx, sy = (1 if x0 < x1 else -1), (1 if y0 < y1 else -1)
    err = dx + dy
    while True:
        pts.append((x0, y0))
        if x0 == x1 and y0 == y1:
            return pts
        e2 = 2 * err
        if e2 >= dy:
            err += dy
            x0 += sx
        if e2 <= dx:
            err += dx
            y0 += sy


# ---------------------------------------------------------------------------
# HATS

@part("hat.flowercrown", "Flower crown", "extras", ("accent",))
def _hat_flowercrown(c: Canvas, _f: str) -> None:
    leaf, leaf_d, leaf_l = (84, 150, 90), (40, 100, 76), (130, 205, 130)
    # the vine, an arch round the head
    c.r(15, 7, 10, 1, leaf)
    c.r(13, 8, 14, 1, leaf)
    c.r(12, 9, 16, 1, leaf)
    c.r(11, 10, 18, 1, leaf)
    c.r(10, 11, 3, 2, leaf)
    c.r(27, 11, 3, 2, leaf)
    for x in range(13, 27, 2):
        c.p(x, 9, leaf_d)
    for x, y in ((11, 11), (28, 11), (10, 12), (29, 12), (14, 8), (25, 8)):
        c.p(x, y, leaf_d)
    for x, y in ((16, 7), (23, 7), (12, 10), (27, 10)):
        c.p(x, y, leaf_l)
    # a sprig of leaves at the top, and little leaves between the flowers
    c.r(18, 5, 4, 2, leaf)
    c.p(18, 5, leaf_l)
    c.p(21, 5, leaf_l)
    c.p(19, 6, leaf_d)
    c.p(20, 6, leaf_d)
    c.r(18, 4, 1, 1, leaf)
    c.r(21, 4, 1, 1, leaf)
    # round flowers, same shape everywhere: petals, a yellow heart, a shaded underside
    flower = [
        ".PP.",
        "PYYP",
        "PYYd",
        ".dd.",
    ]
    _extras2_sym(c, 10, 8, flower, {"P": "accent", "Y": "yl", "d": "accent_d"})
    _extras2_sym(c, 14, 4, flower, {"P": "accent_l", "Y": "yl", "d": "accent"})
    # two tiny white buds
    c.p(15, 9, "wh")
    c.p(24, 9, "wh")


@part("hat.bunny", "Bunny-ear band", "extras", ("accent",))
def _hat_bunny(c: Canvas, _f: str) -> None:
    ear = [
        ".XXX.",
        "XXXXd",
        "XPPPd",
        "XPPPd",
        "XPPPd",
        "XPPPd",
        "XPPPd",
        "XXPXd",
        "XXXXd",
        "XXXXd",
        ".XXd.",
    ]
    key = {"X": "accent", "d": "accent_d", "P": "pink"}
    _extras2_art(c, 12, 0, ear, key)
    # the right ear leans the other way: mirror it, with the dark edge on the outside
    _extras2_art(c, 23, 0, _extras2_mirror(ear), {"X": "accent", "d": "accent_d", "P": "pink"})
    # the band, snug over the hair and down behind the ears
    c.r(11, 10, 18, 2, "accent_d")
    c.r(10, 11, 1, 3, "accent_d")
    c.r(29, 11, 1, 3, "accent_d")
    c.r(14, 10, 3, 1, "accent_l")
    c.r(23, 10, 3, 1, "accent_l")
    c.r(12, 1, 1, 6, "accent_l")
    c.r(27, 1, 1, 6, "accent_l")


@part("hat.propeller", "Propeller beanie", "extras", ("accent",))
def _hat_propeller(c: Canvas, _f: str) -> None:
    shade = (206, 212, 232)
    spec = [(4, 3), (5, 5), (6, 7), (7, 8), (8, 9), (9, 9), (10, 10), (11, 10)]
    _extras2_rows(c, spec, "accent")
    for y, n in spec[1:6]:
        c.r(17, y, 6, 1, "wh")                   # the white middle panels
        c.p(17, y, shade)
        c.p(22, y, shade)
    c.r(10, 10, 20, 2, "accent_d")               # turned-up brim
    c.r(12, 10, 3, 1, "accent_l")
    c.r(13, 6, 2, 2, "accent_l")
    c.p(15, 5, "accent_l")
    # the button, the stalk and the little propeller
    gold_d = (190, 140, 20)
    c.r(19, 3, 2, 1, "dk")
    c.r(19, 2, 2, 1, "dk")
    c.r(12, 1, 7, 1, "yl")
    c.r(21, 1, 7, 1, "yl")
    c.r(13, 2, 5, 1, gold_d)
    c.r(22, 2, 5, 1, gold_d)
    c.r(19, 1, 2, 1, "dk")


@part("hat.gradcap", "Graduation cap", "extras", ("accent",))
def _hat_gradcap(c: Canvas, _f: str) -> None:
    # the skullcap under the board
    c.r(11, 7, 18, 5, "accent_d")
    c.r(12, 11, 16, 1, "accent_d")
    c.r(11, 7, 18, 1, "accent")
    # the mortarboard, a flat diamond
    _extras2_rows(c, [(1, 4), (2, 7), (3, 10), (4, 13)], "accent")
    _extras2_rows(c, [(5, 10), (6, 7)], "accent_d")
    c.r(10, 3, 3, 1, "accent_l")
    c.r(13, 2, 3, 1, "accent_l")
    c.r(16, 1, 2, 1, "accent_l")
    c.r(19, 3, 2, 2, "yl")                       # the button
    # the tassel: cord to the right corner, then hanging down
    c.r(21, 3, 5, 1, "yl")
    c.r(26, 4, 5, 1, "yl")
    c.r(31, 4, 2, 1, "yl")
    c.r(32, 5, 1, 6, "yl")
    c.r(32, 9, 1, 1, (190, 140, 20))
    c.r(31, 10, 3, 3, "yl")
    c.r(31, 12, 3, 1, (190, 140, 20))
    c.p(32, 11, "wh")


@part("hat.bandana", "Pirate bandana", "extras", ("accent",))
def _hat_bandana(c: Canvas, _f: str) -> None:
    spec = [(5, 5), (6, 7), (7, 8), (8, 9), (9, 9), (10, 9), (11, 9)]
    _extras2_rows(c, spec, "accent")
    c.r(11, 10, 18, 2, "accent_d")               # the tied band round the brow
    _extras2_rows(c, [(12, 4), (13, 2)], "accent_d")   # the point that drapes on the forehead
    c.r(12, 10, 4, 1, "accent")
    c.r(13, 6, 3, 1, "accent_l")
    c.r(11, 7, 2, 2, "accent_l")
    for x, y in ((14, 7), (18, 8), (22, 6), (25, 8), (16, 9), (21, 9), (27, 9), (12, 6)):
        c.p(x, y, "wh")
    # the knot at the side, and two tails flying
    c.r(29, 9, 3, 3, "accent_d")
    c.p(30, 10, "accent")
    tails = [
        "XXX..",
        ".XXXX",
        "..XXX",
        "...XX",
    ]
    _extras2_art(c, 30, 11, tails, {"X": "accent"})
    _extras2_art(c, 30, 8, [".XXX", "XXX.", "XX.."], {"X": "accent_d"})
    c.p(32, 12, "accent_d")
    c.p(33, 13, "accent_d")


@part("hat.sailor", "Sailor cap", "extras", ("accent",))
def _hat_sailor(c: Canvas, _f: str) -> None:
    shade = (206, 212, 232)
    _extras2_rows(c, [(3, 4), (4, 6), (5, 8), (6, 9), (7, 9)], "wh")
    c.r(23, 4, 4, 4, shade)                      # shaded side
    c.r(26, 5, 3, 3, shade)
    c.r(17, 4, 3, 1, "st")
    # the turned-up brim with its band
    _extras2_rows(c, [(8, 10), (9, 10), (10, 10), (11, 9)], "wh")
    c.r(10, 9, 20, 1, "accent")
    c.r(10, 10, 20, 1, "accent_d")
    c.r(11, 11, 18, 1, shade)
    c.r(12, 9, 2, 1, "accent_l")
    # a little gold anchor mark
    c.r(19, 8, 2, 1, "yl")
    c.r(19, 7, 2, 1, "yl")
    c.p(18, 8, "yl")
    c.p(21, 8, "yl")
    c.p(19, 6, "yl")
    c.p(20, 6, "yl")
    c.p(20, 6, "wh")


@part("hat.hardhat", "Hard hat", "extras", ("accent",))
def _hat_hardhat(c: Canvas, _f: str) -> None:
    spec = [(2, 3), (3, 5), (4, 7), (5, 8), (6, 9), (7, 9), (8, 10), (9, 10)]
    _extras2_rows(c, spec, "accent")
    c.r(19, 2, 2, 8, "accent_l")                 # centre ridge
    c.r(17, 3, 1, 7, "accent_d")
    c.r(22, 3, 1, 7, "accent_d")
    c.r(13, 5, 3, 2, "accent_l")
    c.p(12, 7, "accent_l")
    # the brim, longer at the front
    c.r(8, 10, 24, 1, "accent")
    c.r(9, 11, 22, 1, "accent_d")
    c.r(10, 10, 4, 1, "accent_l")
    # a headlamp
    c.r(18, 5, 4, 3, "dk")
    c.r(18, 5, 4, 2, "yl")
    c.r(19, 5, 2, 1, "wh")
    c.r(18, 7, 4, 1, (190, 140, 20))


@part("hat.mushroom", "Mushroom cap", "extras", ("accent",))
def _hat_mushroom(c: Canvas, _f: str) -> None:
    cream, cream_d = (236, 226, 206), (196, 178, 140)
    spec = [(2, 4), (3, 7), (4, 9), (5, 11), (6, 12), (7, 12), (8, 13), (9, 13)]
    _extras2_rows(c, spec, "accent")
    _extras2_rows(c, [(9, 13), (10, 13)], "accent_d")
    c.r(8, 8, 24, 1, "accent")
    # the gills underneath
    _extras2_rows(c, [(11, 11)], cream)
    for x in range(10, 30, 2):
        c.p(x, 11, cream_d)
    # highlight and spots
    c.r(14, 4, 3, 1, "accent_l")
    c.r(11, 5, 2, 2, "accent_l")
    c.r(17, 3, 2, 1, "accent_l")
    for x, y, w, h in ((19, 3, 3, 2), (11, 7, 3, 2), (25, 5, 3, 3), (17, 7, 2, 2), (23, 8, 3, 1), (29, 8, 2, 1)):
        c.r(x, y, w, h, "wh")
    c.p(29, 7, "wh")


@part("hat.jester", "Jester hat", "extras", ("accent",))
def _hat_jester(c: Canvas, _f: str) -> None:
    gold, gold_d = "yl", (190, 140, 20)
    # the cap
    c.r(12, 7, 16, 4, "accent")
    c.r(20, 7, 8, 4, "accent_d")
    c.r(11, 10, 18, 2, "accent_d")
    c.r(11, 10, 9, 2, "accent")
    for x in range(12, 28, 2):                   # a studded band
        c.p(x, 10, gold if x < 20 else gold_d)
    c.r(12, 7, 3, 1, "accent_l")
    # two horns curling up and out, then drooping, one light and one dark
    pts = [(15, 7), (14, 5), (12, 3), (10, 2), (8, 2), (6, 3), (5, 5), (5, 7)]
    for i, (x, y) in enumerate(pts):
        c.r(x - 1, y, 3, 3, "accent")
        c.r(38 - x, y, 3, 3, "accent_d")
        c.p(x - 1, y, "accent_l")
    # bells at the tips
    for bx in (3, 36):
        c.r(bx, 8, 3, 3, gold)
        c.p(bx, 8, "wh")
        c.p(bx + 2, 10, gold_d)
        c.p(bx + 1, 9, "dk")


@part("hat.straw", "Straw hat", "extras", ("accent",))
def _hat_straw(c: Canvas, _f: str) -> None:
    straw, straw_d, straw_l = (222, 176, 122), (170, 120, 90), (250, 220, 170)
    spec = [(2, 5), (3, 7), (4, 7), (5, 7), (6, 7), (7, 7), (8, 7)]
    _extras2_rows(c, spec, straw)
    # woven texture
    for y in range(3, 9):
        for x in range(13, 27):
            if (x + y) % 3 == 0:
                c.p(x, y, straw_d)
    c.r(15, 3, 3, 1, straw_l)
    c.r(14, 4, 1, 2, straw_l)
    c.r(15, 2, 10, 1, straw_l)
    # ribbon, with a bow tail
    c.r(13, 7, 14, 2, "accent")
    c.r(13, 8, 14, 1, "accent_d")
    c.r(14, 7, 4, 1, "accent_l")
    c.r(26, 7, 2, 1, "accent_l")
    c.r(27, 8, 2, 3, "accent")
    c.p(28, 10, "accent_d")
    # a wide brim
    _extras2_rows(c, [(9, 14), (10, 16)], straw)
    _extras2_rows(c, [(11, 15)], straw_d)
    c.r(5, 9, 4, 1, straw_l)
    for x in range(6, 34, 2):
        if (x // 2) % 2 == 0:
            c.p(x, 10, straw_d)
    c.r(5, 10, 1, 1, straw_d)
    c.r(34, 10, 1, 1, straw_d)


# ---------------------------------------------------------------------------
# ACCESSORIES

@part("accessory.maskdown", "Mask pulled down", "extras", ())
def _accessory_maskdown(c: Canvas, _f: str) -> None:
    blue, blue_d, blue_l = (150, 215, 255), (100, 170, 220), (214, 232, 248)
    rows = [
        ".oooooooooooo.",
        "obbbbbbbbbbbbo",
        "oLLLLLLLLLLLLo",
        "obdddddddddddo",
        "oLLLLLLLLLLLLo",
        ".oooooooooooo.",
    ]
    _extras2_art(c, 13, 28, rows, {"o": "o", "b": blue, "d": blue_d, "L": blue_l})


@part("accessory.bandage", "Cheek bandage", "extras", ())
def _accessory_bandage(c: Canvas, _f: str) -> None:
    rows = [
        "eeeeee",
        "epwwpe",
        "epwwpe",
        "eeeeee",
    ]
    _extras2_art(c, 12, 22, rows, {"e": (200, 140, 100), "p": (244, 204, 160), "w": (255, 246, 232)})
    for x, y in ((12, 22), (17, 22), (12, 25), (17, 25)):
        c.p(x, y, (170, 112, 76))
    for x, y in ((13, 23), (16, 24)):
        c.p(x, y, (232, 190, 150))


@part("accessory.facepaint", "Face paint stripes", "extras", ("accent",))
def _accessory_facepaint(c: Canvas, _f: str) -> None:
    # two bold bars on each cheek, shorter toward the mouth
    for x0, y0, n in ((12, 22, 6), (12, 25, 5)):
        for i in range(n):
            c.p(x0 + i, y0, "accent_l" if i < 2 else "accent")
            c.p(39 - (x0 + i), y0, "accent_l" if i < 2 else "accent")
            c.p(x0 + i, y0 + 1, "accent_d")
            c.p(39 - (x0 + i), y0 + 1, "accent_d")
    # a dot of paint on the nose
    c.r(19, 22, 2, 1, "accent_l")


@part("accessory.headsetmic", "Headset with mic", "extras", ("accent",))
def _accessory_headsetmic(c: Canvas, _f: str) -> None:
    drawn: set[tuple[int, int]] = set()
    # the headband: an arch over the whole head, two pixels thick
    path = [(9, 17), (9, 9), (11, 5), (15, 2), (19, 1)]
    for (xa, ya), (xb, yb) in zip(path, path[1:]):
        for x, y in _extras2_line(xa, ya, xb, yb):
            for xx, yy in ((x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)):
                c.p(xx, yy, "dk")
                c.p(39 - xx, yy, "dk")
                drawn.add((xx, yy))
                drawn.add((39 - xx, yy))
    # ear cups on both sides
    cup = [
        "XXXX",
        "XlXX",
        "XXXd",
        "XXXd",
        "XXXd",
        "XXdd",
    ]
    key = {"X": "accent", "l": "accent_l", "d": "accent_d"}
    drawn |= _extras2_art(c, 7, 15, cup, key)
    drawn |= _extras2_art(c, 29, 15, _extras2_mirror(cup), key)
    # the boom mic: down the left cheek, curling in to the corner of the mouth
    for x, y in ((8, 21), (8, 22), (9, 23), (9, 24), (10, 25), (11, 26), (12, 27), (13, 27)):
        c.p(x, y, "dk")
        drawn.add((x, y))
    for x, y in ((14, 26), (15, 26), (14, 27), (15, 27), (16, 27), (16, 26)):
        c.p(x, y, "dk")
        drawn.add((x, y))
    c.p(14, 26, "accent_l")
    c.p(15, 26, "accent_l")
    _extras2_halo(c, drawn)


@part("accessory.bubblegum", "Bubblegum bubble", "extras", ())
def _accessory_bubblegum(c: Canvas, _f: str) -> None:
    pk, pk_l, pk_d = (255, 120, 190), (255, 190, 225), (200, 50, 140)
    big = [
        "..oooo..",
        ".oLLppo.",
        "oLwppppo",
        "oLpppppo",
        "opppppdo",
        "opppppdo",
        ".opppdo.",
        "..oooo..",
    ]
    key = {"o": "o", "p": pk, "L": pk_l, "w": "wh", "d": pk_d}
    _extras2_art(c, 29, 20, big, key)
    _extras2_art(c, 31, 14, [".oo.", "oLpo", "oppo", ".oo."], key)


@part("accessory.hoops", "Hoop earrings", "extras", ())
def _accessory_hoops(c: Canvas, _f: str) -> None:
    gold, gold_d = "yl", (190, 140, 20)
    ring = [
        ".ooo.",
        "oGGGo",
        "oG.Go",
        "oG.Go",
        "oGdGo",
        ".ooo.",
    ]
    key = {"o": "o", "G": gold, "d": gold_d}
    _extras2_art(c, 7, 21, ring, key)
    _extras2_art(c, 28, 21, ring, key)
    c.p(9, 22, "wh")
    c.p(30, 22, "wh")


@part("accessory.sweatdrop", "Sweat drop", "extras", ())
def _accessory_sweatdrop(c: Canvas, _f: str) -> None:
    key = {"o": "o", "c": (100, 230, 255), "l": (34, 190, 240), "w": "wh"}
    _extras2_art(c, 29, 5, [
        "...o...",
        "..oco..",
        "..ocoo.",
        ".occco.",
        ".oclco.",
        "occllco",
        "ocwllco",
        "occllco",
        ".occco.",
        "..ooo..",
    ], key)
    # a smaller one trailing behind
    _extras2_art(c, 33, 15, [".o.", "oco", "owo", ".o."], {"o": "o", "c": (100, 230, 255), "w": "wh"})


@part("accessory.roundglasses", "Round glasses", "extras", ())
def _accessory_roundglasses(c: Canvas, _f: str) -> None:
    frame, glint = (214, 160, 30), "wh"
    ring = [
        ".FFFF.",
        "F....F",
        "F....F",
        "F....F",
        "F....F",
        ".FFFF.",
    ]
    _extras2_art(c, 13, 16, ring, {"F": frame})
    _extras2_art(c, 21, 16, ring, {"F": frame})
    # dark rim outside, so the gold reads on skin
    for (x0) in (13, 21):
        for x in range(x0 + 1, x0 + 5):
            c.p(x, 15, "o")
            c.p(x, 22, "o")
        for y in range(17, 21):
            c.p(x0 - 1, y, "o")
            c.p(x0 + 6, y, "o")
    # bridge and arms
    c.r(19, 18, 2, 1, frame)
    c.r(11, 17, 2, 1, frame)
    c.r(27, 17, 2, 1, frame)
    c.p(10, 17, "o")
    c.p(29, 17, "o")
    c.p(14, 16, glint)
    c.p(22, 16, glint)


@part("accessory.ghost", "Ghost pal", "extras", ())
def _accessory_ghost(c: Canvas, _f: str) -> None:
    sh = (206, 212, 232)
    ghost = [
        "..wwww..",
        ".wwwwws.",
        "wwwwwwws",
        "wdwwwdws",
        "wdwwwdws",
        "wbwwwbss",
        "wwwdwwws",
        "wwwwwwss",
        "wwwwwwss",
        "ww.ww.ws",
    ]
    key = {"w": "wh", "s": sh, "d": "dk", "b": "bl"}
    drawn = _extras2_art(c, 30, 10, ghost, key)
    _extras2_halo(c, drawn)
    # a tiny sparkle beside it
    d2 = _extras2_art(c, 31, 6, [".y.", "ywy", ".y."], {"y": "yl", "w": "wh"})
    _extras2_halo(c, d2)


@part("accessory.scar", "Cheek scar", "extras", ())
def _accessory_scar(c: Canvas, _f: str) -> None:
    scar, hi, stitch = (176, 64, 80), (244, 150, 150), (252, 226, 210)
    pts = [(23, 21), (24, 22), (25, 23), (26, 24), (27, 25), (27, 26)]
    for x, y in pts:
        c.p(x, y, scar)
    for x, y in pts[:5]:
        c.p(x - 1, y, hi)
    # two stitches across it
    for x, y in ((25, 23), (26, 24)):
        pass
    for x, y in ((24, 22), (26, 24)):
        c.p(x + 1, y - 1, stitch)
        c.p(x - 1, y + 1, stitch)


# ---- pack: Scenes 2 (scenes2) ---------------------------------------------

_PACK = "scenes"
_RGB = tuple[int, int, int]


# ---- helpers -----------------------------------------------------------------

def _scenes2_dith(c: Canvas, x: int, y: int, w: int, h: int, a, b, phase: int = 0) -> None:
    """A checkerboard of a and b."""
    for yy in range(y, y + h):
        for xx in range(x, x + w):
            c.p(xx, yy, a if (xx + yy + phase) % 2 == 0 else b)


def _scenes2_grad(c: Canvas, y0: int, y1: int, cols: list, x0: int = 0, x1: int = W) -> None:
    """Banded vertical gradient from y0 to y1 (exclusive) with a dithered seam between bands."""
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
                else:
                    c.p(xx, yb, col)
                if (xx + yb) % 2 == 0:
                    c.p(xx, yb, nxt)


def _scenes2_circle(c: Canvas, cx: float, cy: float, r: float, col) -> None:
    for yy in range(int(cy - r - 1), int(cy + r + 2)):
        for xx in range(int(cx - r - 1), int(cx + r + 2)):
            if (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r + 0.5:
                c.p(xx, yy, col)


def _scenes2_hash(i: int, j: int = 0) -> int:
    n = (i * 73856093) ^ (j * 19349663) ^ 0x5BD1E995
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return n ^ (n >> 16)


def _scenes2_art(c: Canvas, ox: int, oy: int, rows: list, legend: dict) -> None:
    """ASCII pixel art, '.' is empty."""
    for dy, row in enumerate(rows):
        for dx, ch in enumerate(row):
            if ch != "." and ch in legend:
                c.p(ox + dx, oy + dy, legend[ch])


def _scenes2_mix(a: _RGB, b: _RGB, t: float) -> _RGB:
    return (int(a[0] + (b[0] - a[0]) * t), int(a[1] + (b[1] - a[1]) * t), int(a[2] + (b[2] - a[2]) * t))


def _scenes2_edge(x: int, y: int) -> float:
    """0 in the middle of the canvas, 1 at the far edges (the head sits at ~x20,y18)."""
    dx = abs(x - 19.5) / 19.5
    dy = abs(y - 20) / 24.0
    return min(1.0, max(dx, dy * 0.6))


def _scenes2_tri(t: float) -> float:
    """Triangle wave 0..1 with period 1."""
    t = t % 1.0
    return 1 - abs(2 * t - 1)


# ---- 1. desert dunes -----------------------------------------------------------

@part("backdrop.desert", "Desert Dusk", "scenes", ())
def _backdrop_desert(c: Canvas, _f: str) -> None:
    _scenes2_grad(c, 0, 34, [(44, 30, 84), (96, 46, 108), (170, 70, 108), (228, 108, 96), (255, 164, 100)])
    for x, y in ((3, 2), (12, 5), (22, 1), (35, 3), (8, 10), (38, 10)):
        c.p(x, y, (230, 200, 230))
    # The big low sun, setting behind the far dune on the right.
    _scenes2_circle(c, 30, 29, 8, (255, 176, 100))
    _scenes2_circle(c, 30, 29, 6.5, (255, 214, 110))
    _scenes2_circle(c, 30, 29, 4.5, (255, 238, 170))
    # Dune layers.
    far, mid, near = (150, 62, 96), (104, 44, 84), (58, 30, 66)
    for x in range(W):
        t = 31 + int(2.2 * math.sin(x / 7.0 + 1.0))
        c.r(x, t, 1, H - t, far)
        c.p(x, t, (200, 90, 100)) if x % 2 == 0 else None
    for x in range(W):
        t = 35 + int(2.6 * math.sin(x / 9.0 + 3.0))
        c.r(x, t, 1, H - t, mid)
        c.p(x, t, (150, 66, 96))
        c.p(x, t + 1, (150, 66, 96)) if x % 2 == 0 else None
    # Cactus (left) with arms, and a small one.
    cac, hi = (24, 56, 56), (46, 104, 84)
    c.r(5, 22, 3, 16, cac)
    c.r(5, 22, 1, 16, hi)
    c.r(2, 27, 3, 2, cac)
    c.r(2, 24, 2, 4, cac)
    c.r(2, 24, 1, 4, hi)
    c.r(8, 29, 3, 2, cac)
    c.r(10, 26, 2, 4, cac)
    c.r(10, 26, 1, 4, hi)
    c.p(6, 21, cac)
    c.p(6, 20, (255, 120, 140))  # a flower on top
    c.r(14, 31, 2, 6, cac)
    c.p(14, 31, hi)
    c.p(13, 33, cac)
    c.p(13, 32, cac)
    for x in range(W):
        t = 39 + int(2.0 * math.sin(x / 5.5 + 0.5))
        c.r(x, t, 1, H - t, near)
        c.p(x, t, (104, 44, 84)) if x % 2 == 0 else None
    # Little birds and a skull-free pebble or two.
    for x, y in ((16, 8), (19, 10), (33, 14)):
        c.p(x, y, (60, 30, 70))
        c.p(x + 1, y + 1, (60, 30, 70))
        c.p(x + 2, y, (60, 30, 70))
    for x, y in ((37, 41), (2, 42)):
        c.r(x, y, 2, 1, (104, 44, 84))


# ---- 2. mountain range at dawn ---------------------------------------------------

def _scenes2_mist(c: Canvas, y: int, col, thick: int = 3) -> None:
    for k in range(thick):
        for x in range(W):
            if k == 0 and x % 2 == 0 and (x + y) % 4 == 0:
                c.p(x, y + k, col)
            elif k == thick - 1 and (x + y) % 2 == 0:
                c.p(x, y + k, col)
            elif 0 < k < thick - 1 and (x + k) % 5 != 0:
                c.p(x, y + k, col)


@part("backdrop.dawnrange", "Misty Dawn", "scenes", ())
def _backdrop_dawnrange(c: Canvas, _f: str) -> None:
    _scenes2_grad(c, 0, 34, [(96, 110, 188), (150, 138, 200), (214, 160, 200), (252, 196, 190), (255, 228, 184)])
    for x, y in ((4, 2), (14, 1), (24, 4), (36, 2), (9, 8), (33, 8)):
        c.p(x, y, (230, 230, 250))
    # A pale sun peeking between the peaks.
    _scenes2_circle(c, 27, 25, 3, (255, 244, 210))
    c.p(27, 21, (255, 214, 180))

    def ridge(base: int, amp: float, period: float, phase: float, col, rim=None, centre_drop: float = 0.55):
        for x in range(W):
            e = abs(x - 19.5) / 19.5
            h = amp * (centre_drop + (1 - centre_drop) * e ** 1.3) * (0.45 + 0.55 * _scenes2_tri(x / period + phase))
            top = int(base - h)
            c.r(x, top, 1, H - top, col)
            if rim is not None and x % 2 == 0:
                c.p(x, top, rim)

    ridge(30, 15, 17, 0.1, (170, 140, 196), (214, 176, 214))
    _scenes2_mist(c, 29, (232, 190, 210))
    ridge(34, 13, 13, 0.55, (116, 100, 164), (150, 128, 188))
    _scenes2_mist(c, 33, (200, 160, 200))
    ridge(38, 11, 10, 0.2, (66, 62, 118), (90, 84, 144), 0.35)
    _scenes2_mist(c, 37, (150, 130, 180), 2)
    c.r(0, 40, W, 4, (40, 40, 88))
    _scenes2_dith(c, 0, 39, W, 1, (66, 62, 118), (40, 40, 88))
    # A few tiny pines on the near ridge, edges only.
    for cx, base, h in ((3, 40, 7), (7, 40, 5), (35, 40, 8), (31, 40, 5)):
        for i in range(h):
            half = i // 3
            c.r(cx - half, base - h + i, half * 2 + 1, 1, (28, 36, 76))


# ---- 3. castle hall -----------------------------------------------------------------

@part("backdrop.castle", "Castle Hall", "scenes", ())
def _backdrop_castle(c: Canvas, _f: str) -> None:
    wall, mortar = (40, 38, 66), (30, 28, 52)
    c.fill(wall)
    # Stone courses with offset joints.
    for y in range(0, 38, 4):
        c.r(0, y, W, 1, mortar)
        off = (y // 4 % 2) * 4
        for x in range(off, W, 8):
            c.r(x, y + 1, 1, 3, mortar)
    # Top shadow and a soft pool of dark in the middle for the face.
    _scenes2_dith(c, 0, 0, W, 2, wall, (30, 28, 52))
    for x in range(12, 28, 2):
        for y in range(8, 30, 2):
            c.p(x, y, (36, 34, 60))
    # Pillars on both sides.
    for x0 in (0, 38):
        c.r(x0, 0, 2, 38, (62, 58, 92))
        c.r(x0 + (0 if x0 == 0 else 1), 0, 1, 38, (84, 80, 118))
    # Banners: red with a gold emblem and a swallowtail.
    red, red_d, gold = (166, 36, 52), (110, 24, 44), (240, 190, 70)
    for bx in (5, 29):
        c.r(bx - 1, 0, 7, 1, (126, 80, 54))
        c.r(bx, 1, 5, 18, red)
        c.r(bx, 1, 1, 18, red_d)
        c.p(bx + 2, 19, red)
        c.p(bx + 1, 19, red)
        c.p(bx + 3, 19, red)
        c.p(bx + 2, 20, red_d)
        c.r(bx + 2, 19, 1, 1, (0, 0, 0)) if False else None
        c.r(bx + 2, 6, 1, 5, gold)
        c.r(bx + 1, 8, 3, 1, gold)
        c.p(bx + 2, 5, gold)
        c.p(bx + 1, 12, gold)
        c.p(bx + 3, 12, gold)
        c.r(bx + 1, 3, 3, 1, gold) if False else None
    # Torches on the pillars with a dithered warm glow.
    for tx, side in ((3, 1), (36, -1)):
        _scenes2_dith(c, tx - 3, 21, 7, 7, wall, (86, 52, 66)) if False else None
        for gy in range(19, 30):
            for gx in range(tx - 4, tx + 5):
                d = (gx - tx) ** 2 + (gy - 24) ** 2
                if d <= 18 and (gx + gy) % 2 == 0:
                    c.p(gx, gy, (92, 56, 66) if d > 8 else (140, 76, 70))
        c.r(tx, 25, 1, 4, (96, 62, 48))
        c.r(tx - 1, 29, 3, 1, (70, 46, 40))
        c.r(tx - 1, 22, 3, 3, (255, 150, 60))
        c.p(tx, 21, (255, 150, 60))
        c.p(tx, 22, (255, 226, 110))
        c.p(tx, 23, (255, 226, 110))
        c.p(tx, 20, (255, 200, 90))
    # Flagstone floor with a hint of runner.
    c.r(0, 38, W, 6, (54, 48, 72))
    c.r(0, 38, W, 1, (96, 88, 124))
    for y in (41, 43):
        c.r(0, y, W, 1, (40, 36, 58))
    for x in range(0, W, 7):
        c.r(x, 39, 1, 2, (40, 36, 58))
    for x in range(3, W, 7):
        c.r(x, 42, 1, 2, (40, 36, 58))
    c.r(13, 38, 14, 6, (96, 26, 44))
    c.r(13, 38, 14, 1, (126, 40, 56))
    c.r(13, 38, 1, 6, (70, 20, 38))
    c.r(26, 38, 1, 6, (70, 20, 38))


# ---- 4. haunted house ----------------------------------------------------------------

@part("backdrop.haunted", "Haunted Hill", "scenes", ())
def _backdrop_haunted(c: Canvas, _f: str) -> None:
    _scenes2_grad(c, 0, 36, [(10, 10, 34), (20, 16, 52), (40, 26, 80), (78, 44, 104)])
    for x, y in ((3, 2), (12, 4), (21, 1), (37, 17), (24, 8), (17, 14), (1, 11)):
        c.p(x, y, (190, 190, 230))
    # Full moon, top right, with halo and craters.
    for yy in range(0, 20):
        for xx in range(21, 40):
            d = (xx - 32) ** 2 + (yy - 9) ** 2
            if 36 < d <= 64 and (xx + yy) % 2 == 0:
                c.p(xx, yy, (52, 40, 90))
    _scenes2_circle(c, 32, 9, 6, (240, 234, 196))
    c.p(30, 7, (208, 202, 166))
    c.p(31, 7, (208, 202, 166))
    c.p(34, 11, (208, 202, 166))
    c.p(33, 12, (208, 202, 166))
    c.p(29, 11, (208, 202, 166))
    # A streak of cloud across the moon.
    c.r(26, 11, 9, 1, (46, 32, 84))
    c.r(29, 12, 8, 1, (46, 32, 84))
    # Hill (left, rising to the house) and the dark ground.
    for x in range(W):
        t = 30 + int(0.28 * x) - (4 if x < 14 else 0) + (1 if x % 3 == 0 and x > 10 else 0) - (0 if x < 14 else 0)
        t = min(t, 36)
        c.r(x, t, 1, H - t, (18, 12, 36))
    # The house: body, gable roof, a tower with a pointed roof.
    hs = (12, 8, 28)
    c.r(1, 20, 10, 10, hs)
    for i in range(5):
        c.r(1 + i - 1, 19 - i, 12 - 2 * i + 0, 1, hs) if False else None
    for i in range(5):
        c.r(0 + i, 20 - i - 1, 12 - 2 * i, 1, hs)
    c.r(9, 12, 5, 18, hs)
    for i in range(5):
        c.r(9 + (i // 2), 11 - i, 5 - 2 * (i // 2), 1, hs)
    c.p(11, 5, hs)
    c.p(11, 6, hs)
    # Lit windows and a door.
    yl = (255, 208, 88)
    c.r(3, 22, 2, 3, yl)
    c.r(7, 22, 2, 3, (200, 140, 70))
    c.r(11, 16, 1, 3, yl)
    c.r(11, 21, 1, 2, (200, 140, 70))
    c.r(5, 26, 2, 4, (30, 20, 44))
    # Fence and the dead tree on the right.
    for x in range(14, 25, 2):
        c.r(x, 30 + (x - 14) // 4, 1, 3, hs)
    c.r(14, 31, 11, 1, hs)
    tree = (14, 10, 30)
    c.r(36, 22, 2, 20, tree)
    for x, y in ((35, 24), (34, 22), (33, 21), (39, 20), (38, 19), (36, 17), (35, 15), (34, 14), (37, 16)):
        c.p(x, y, tree)
    c.r(33, 27, 3, 1, tree)
    c.r(32, 26, 1, 1, tree)
    c.r(38, 29, 2, 1, tree)
    # Grave crosses and bats.
    for gx in (27, 30):
        c.r(gx, 33, 1, 4, tree)
        c.r(gx - 1, 34, 3, 1, tree)
    bat = (8, 4, 18)
    for bx, by in ((22, 4), (17, 2), (4, 6), (38, 25)):
        c.p(bx, by, bat)
        c.p(bx + 2, by, bat)
        c.p(bx - 1, by - 1, bat)
        c.p(bx + 3, by - 1, bat)
        c.r(bx, by + 1, 3, 1, bat)
        c.p(bx + 1, by, bat)
    c.r(0, 40, W, 4, (12, 8, 26))
    _scenes2_dith(c, 0, 39, W, 1, (18, 12, 36), (12, 8, 26))


# ---- 5. cherry blossom -----------------------------------------------------------------

def _scenes2_flower(c: Canvas, cx: int, cy: int, dark: bool = False) -> None:
    petal = (214, 112, 160) if dark else (250, 176, 206)
    c.p(cx, cy - 1, petal)
    c.p(cx - 1, cy, petal)
    c.p(cx + 1, cy, petal)
    c.p(cx, cy + 1, petal)
    c.p(cx, cy, (255, 236, 244) if not dark else (250, 200, 224))


@part("backdrop.blossom", "Cherry Blossom", "scenes", ())
def _backdrop_blossom(c: Canvas, _f: str) -> None:
    _scenes2_grad(c, 0, 44, [(176, 190, 238), (204, 198, 240), (232, 206, 236), (248, 214, 230), (252, 230, 232)])
    # Branches from the top corners.
    bark, bark_d = (92, 56, 68), (62, 38, 52)

    def limb(pts: list, thick: int = 2) -> None:
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            n = max(abs(x1 - x0), abs(y1 - y0), 1)
            for i in range(n + 1):
                x = x0 + (x1 - x0) * i // n
                y = y0 + (y1 - y0) * i // n
                c.r(x, y, thick, thick, bark)
                c.p(x, y + thick, bark_d)

    limb([(39, 2), (35, 3), (31, 6), (28, 7)], 2)
    limb([(35, 3), (34, 9), (36, 13)], 1)
    limb([(31, 6), (30, 11)], 1)
    limb([(0, 5), (5, 7), (9, 6)], 2)
    limb([(5, 7), (6, 12), (4, 16)], 1)
    limb([(2, 6), (1, 2)], 1)
    for x, y, d in ((38, 1, 0), (36, 5, 1), (33, 4, 0), (31, 8, 0), (28, 5, 1), (26, 8, 0), (30, 12, 1), (34, 10, 0), (37, 14, 0), (37, 9, 1),
                    (39, 5, 0), (35, 0, 1), (32, 2, 0), (30, 4, 1),
                    (1, 3, 0), (3, 4, 1), (7, 4, 0), (9, 8, 1), (10, 5, 0), (5, 10, 0), (4, 14, 1), (2, 8, 0), (7, 9, 1), (1, 0, 0), (5, 1, 1), (3, 17, 0), (7, 13, 1)):
        _scenes2_flower(c, x, y, bool(d))
    # Falling petals, mostly at the sides.
    for x, y in ((12, 4), (22, 2), (16, 9), (3, 22), (36, 21), (38, 28), (5, 30), (33, 33), (2, 37), (36, 40), (10, 40), (28, 39), (25, 4), (1, 26), (38, 18)):
        c.p(x, y, (255, 196, 220))
    for x, y in ((6, 25), (34, 25), (4, 34), (37, 36), (13, 41)):
        c.p(x, y, (255, 196, 220))
        c.p(x + 1, y + 1, (232, 140, 184))
    # A soft grassy bank of petals at the bottom.
    _scenes2_dith(c, 0, 38, W, 1, (252, 230, 232), (236, 184, 214))
    c.r(0, 39, W, 5, (236, 184, 214))
    _scenes2_dith(c, 0, 41, W, 3, (236, 184, 214), (214, 150, 192))
    for x in range(1, W, 5):
        c.p(x, 40, (255, 240, 246))


# ---- 6. fluffy clouds --------------------------------------------------------------------

def _scenes2_cloud(c: Canvas, cx: int, cy: int, puffs: list) -> None:
    for dx, dy, r in puffs:
        _scenes2_circle(c, cx + dx, cy + dy + 1.2, r, (176, 206, 240))
    for dx, dy, r in puffs:
        _scenes2_circle(c, cx + dx, cy + dy, r, (252, 254, 255))
    # Flat shaded belly.
    lo = max(dy + r for dx, dy, r in puffs)
    xs = [dx - r for dx, dy, r in puffs] + [dx + r for dx, dy, r in puffs]
    for x in range(int(cx + min(xs)), int(cx + max(xs)) + 1):
        c.p(x, int(cy + lo), (176, 206, 240))


@part("backdrop.clouds", "Fluffy Clouds", "scenes", ())
def _backdrop_clouds(c: Canvas, _f: str) -> None:
    _scenes2_grad(c, 0, 44, [(56, 116, 212), (78, 146, 230), (110, 176, 240), (150, 204, 248), (186, 224, 252)])
    _scenes2_cloud(c, 7, 8, [(-4, 1, 3), (0, -1, 4), (5, 1, 3), (-1, 2, 3)])
    _scenes2_cloud(c, 35, 5, [(-3, 1, 2), (0, 0, 3), (3, 1, 2)])
    _scenes2_cloud(c, 37, 25, [(0, 0, 4), (-3, 2, 3), (3, 2, 3)])
    _scenes2_cloud(c, 2, 28, [(0, 0, 4), (4, 2, 3), (-2, 3, 3)])
    # Cloud bank along the bottom, tops puffing up at the edges.
    for x, h, r in ((1, 3, 4), (7, 2, 4), (14, 1, 3), (24, 1, 3), (31, 2, 4), (38, 3, 4)):
        _scenes2_circle(c, x, 43 - h, r + 0.5, (176, 206, 240))
    for x, h, r in ((1, 4, 4), (7, 3, 4), (14, 2, 3), (24, 2, 3), (31, 3, 4), (38, 4, 4)):
        _scenes2_circle(c, x, 43 - h, r, (252, 254, 255))
    c.r(0, 42, W, 2, (252, 254, 255))
    _scenes2_dith(c, 0, 41, W, 1, (252, 254, 255), (176, 206, 240), 1) if False else None
    # A couple of tiny far puffs and birds.
    c.r(15, 16, 3, 1, (210, 232, 252))
    c.r(24, 33, 3, 1, (210, 232, 252))
    for x, y in ((22, 4), (28, 14)):
        c.p(x, y, (40, 70, 140))
        c.p(x + 1, y + 1, (40, 70, 140))
        c.p(x + 2, y, (40, 70, 140))


# ---- 7. checkerboard room -----------------------------------------------------------------

@part("backdrop.checkroom", "Checker Room", "scenes", ())
def _backdrop_checkroom(c: Canvas, _f: str) -> None:
    wa, wb = (36, 92, 116), (46, 110, 136)
    for y in range(0, 30):
        for x in range(W):
            c.p(x, y, wa if ((x // 5) + (y // 5)) % 2 == 0 else wb)
    # Vignette: dither a darker tone into the top and the corners; calm the centre.
    for y in range(0, 30):
        for x in range(W):
            if (x + y) % 2 == 0 and (y < 3 or _scenes2_edge(x, y) > 0.8):
                c.p(x, y, (28, 74, 98))
    # Baseboard.
    c.r(0, 30, W, 2, (230, 216, 196))
    c.r(0, 32, W, 1, (150, 130, 124))
    # Perspective floor, vanishing at x=20.
    fa, fb = (210, 160, 130), (126, 60, 82)
    row_y = 33
    for ri, (h, tw) in enumerate(((3, 4), (4, 6), (5, 8), (2, 10))):
        for y in range(row_y, row_y + h):
            for x in range(W):
                c.p(x, y, fa if (((x - 20) // tw) + ri) % 2 == 0 else fb)
        row_y += h
    # Framed picture, top right, and a plant at the bottom left.
    c.r(30, 4, 8, 9, (210, 170, 90))
    c.r(31, 5, 6, 7, (20, 30, 70))
    c.r(34, 6, 2, 2, (255, 232, 140))
    c.p(35, 6, (20, 30, 70))
    c.r(31, 10, 6, 2, (40, 70, 110))
    c.p(32, 8, (230, 230, 250))
    c.r(2, 3, 5, 1, (150, 130, 124))
    c.r(1, 24, 6, 6, (170, 90, 80))
    c.r(1, 24, 6, 1, (210, 130, 100))
    for x, y in ((2, 22), (3, 20), (4, 18), (5, 21), (6, 19), (3, 23), (5, 23)):
        c.p(x, y, (60, 150, 90))
        c.p(x, y + 1, (36, 110, 70))
    # Sparkle on the floor edge.
    for x, y in ((36, 36), (4, 40)):
        c.p(x, y, (255, 244, 220))


# ---- 8. arcade carpet ---------------------------------------------------------------------------

_SCENES2_SHAPES = {
    "plus": ["..X..", "..X..", "XXXXX", "..X..", "..X.."],
    "ring": [".XXX.", "X...X", "X...X", "X...X", ".XXX."],
    "tri": ["..X..", ".X.X.", ".X.X.", "X...X", "XXXXX"],
    "dia": ["..X..", ".X.X.", "X...X", ".X.X.", "..X.."],
    "sq": ["XXXXX", "X...X", "X...X", "X...X", "XXXXX"],
    "dots": ["X...X", ".....", "..X..", ".....", "X...X"],
    "zig": ["X...X", "XX.XX", ".X.X.", ".XXX.", "..X.."],
}


@part("backdrop.arcade", "Arcade Carpet", "scenes", ())
def _backdrop_arcade(c: Canvas, _f: str) -> None:
    base, base2 = (18, 12, 44), (24, 16, 56)
    for y in range(H):
        for x in range(W):
            c.p(x, y, base if (x + y) % 2 == 0 or (x % 4 and y % 4) else base2)
    neon = [(255, 79, 184), (34, 230, 255), (255, 230, 77), (180, 79, 255)]
    names = list(_SCENES2_SHAPES)
    for gy in range(-1, 6):
        for gx in range(-1, 6):
            ox = gx * 7 + (3 if gy % 2 else 0) + 1
            oy = gy * 7 + 1
            h = _scenes2_hash(gx + 7, gy + 11)
            shape = _SCENES2_SHAPES[names[h % len(names)]]
            col = neon[(h >> 5) % 4]
            e = _scenes2_edge(ox + 2, oy + 2)
            if e < 0.3:
                continue
            if e < 0.7:
                col = _scenes2_mix(col, base, 0.6)
            for dy, row in enumerate(shape):
                for dx, ch in enumerate(row):
                    if ch == "X":
                        c.p(ox + dx, oy + dy, col)
    # Border stripes: a dim pink line around the edge and a cyan one inside.
    for x in range(W):
        c.p(x, 0, (150, 50, 120))
        c.p(x, H - 1, (150, 50, 120))
        c.p(x, 2, (20, 120, 150)) if x % 2 == 0 else None
        c.p(x, H - 3, (20, 120, 150)) if x % 2 == 0 else None
    for y in range(H):
        c.p(0, y, (150, 50, 120))
        c.p(W - 1, y, (150, 50, 120))


# ---- 9. rainy window ----------------------------------------------------------------------------------

@part("backdrop.rainwindow", "Rainy Window", "scenes", ())
def _backdrop_rainwindow(c: Canvas, _f: str) -> None:
    _scenes2_grad(c, 0, 38, [(14, 18, 42), (22, 26, 58), (34, 34, 76), (50, 46, 92)])
    # City skyline in soft silhouette at the bottom.
    for x in range(W):
        e = abs(x - 19.5) / 19.5
        h = 4 + int(7 * e) + (_scenes2_hash(x // 4, 3) % 4)
        c.r(x, 36 - h, 1, h + 4, (22, 22, 52))
    # Bokeh: dither discs, bright at the sides and low, dim in the centre.
    cols = [(255, 200, 100), (255, 110, 150), (110, 200, 255), (150, 255, 200), (255, 232, 140)]
    spots = ((3, 25, 3), (8, 31, 2), (2, 34, 2), (36, 24, 3), (32, 31, 3), (37, 34, 2), (13, 33, 2), (27, 34, 2),
             (5, 17, 2), (35, 15, 2), (38, 6, 2), (2, 9, 2), (23, 36, 2), (18, 35, 1))
    for i, (bx, by, r) in enumerate(spots):
        col = cols[i % len(cols)]
        e = _scenes2_edge(bx, by)
        if e < 0.5:
            col = _scenes2_mix(col, (30, 30, 70), 0.6)
        elif e < 0.8:
            col = _scenes2_mix(col, (30, 30, 70), 0.25)
        for yy in range(by - r, by + r + 1):
            for xx in range(bx - r, bx + r + 1):
                d = (xx - bx) ** 2 + (yy - by) ** 2
                if d <= r * r + 0.5 and (d <= 1 or (xx + yy) % 2 == 0):
                    c.p(xx, yy, col)
    # Rain streaks on the glass.
    for i in range(34):
        x = (_scenes2_hash(i, 5) % 38) + 1
        y = _scenes2_hash(i, 9) % 34
        ln = 3 + _scenes2_hash(i, 13) % 4
        col = (118, 148, 204) if i % 3 else (176, 200, 236)
        if abs(x - 20) < 8 and 6 < y < 30:
            col = (68, 80, 136)
        for k in range(ln):
            c.p(x - k // 3, y + k, col)
    # Drops running down the glass.
    for x, y in ((6, 20), (33, 20), (3, 28), (37, 29), (10, 8), (30, 10)):
        c.p(x, y, (190, 214, 244))
        c.p(x, y + 1, (96, 124, 180))
    # Window frame and a wooden sill with a little cup.
    wood, wood_h = (50, 36, 44), (84, 58, 62)
    c.r(0, 0, 3, 40, wood)
    c.r(37, 0, 3, 40, wood)
    c.r(0, 0, W, 2, wood)
    c.r(2, 2, 1, 38, wood_h)
    c.r(37, 2, 1, 38, wood_h)
    c.r(0, 38, W, 6, (92, 64, 58))
    c.r(0, 38, W, 1, (150, 106, 82))
    c.r(0, 39, W, 1, (126, 88, 70))
    _scenes2_dith(c, 0, 41, W, 3, (92, 64, 58), (74, 50, 50))
    c.r(32, 34, 4, 4, (236, 226, 206))
    c.p(36, 35, (236, 226, 206))
    c.r(33, 34, 2, 1, (110, 60, 44))
    c.p(33, 32, (150, 150, 190))
    c.p(34, 30, (120, 120, 170))
    c.r(4, 35, 3, 3, (170, 90, 80))
    for x, y in ((4, 33), (5, 32), (6, 34), (5, 30), (4, 31), (6, 31)):
        c.p(x, y, (60, 150, 90))


# ---- 10. rooftop sunset ---------------------------------------------------------------------------------

@part("backdrop.rooftop", "Rooftop Sunset", "scenes", ())
def _backdrop_rooftop(c: Canvas, _f: str) -> None:
    _scenes2_grad(c, 0, 34, [(66, 48, 122), (140, 66, 134), (220, 96, 118), (255, 150, 100), (255, 204, 120)])
    # Sun setting on the left horizon.
    _scenes2_circle(c, 7, 29, 6, (255, 190, 110))
    _scenes2_circle(c, 7, 29, 4.5, (255, 226, 140))
    # A few stars and a plane trail.
    for x, y in ((14, 2), (26, 1), (35, 4), (4, 4), (20, 6)):
        c.p(x, y, (230, 210, 240))
    # Skyline: far row hazy, near row dark; edge towers taller, the middle low.
    far, near = (150, 70, 122), (70, 40, 94)
    for x in range(W):
        e = abs(x - 19.5) / 19.5
        h = 5 + int(6 * e) + (_scenes2_hash(x // 3, 21) % 5)
        c.r(x, 34 - h, 1, h + 4, far)
        if x % 3 == 0 and h > 8:
            c.p(x, 34 - h, (190, 90, 126))
    for x in range(W):
        e = abs(x - 19.5) / 19.5
        h = 3 + int(5 * e) + (_scenes2_hash(x // 4, 33) % 4)
        c.r(x, 36 - h, 1, h + 4, near)
    # Little lit windows on the near row, edges only.
    for x in list(range(1, 9, 2)) + list(range(31, 39, 2)):
        for y in range(25, 35, 3):
            if _scenes2_hash(x, y) % 3 == 0:
                c.p(x, y, (255, 200, 110))
    # Antenna with a red light.
    c.r(2, 10, 1, 14, (46, 28, 68))
    c.r(1, 13, 3, 1, (46, 28, 68))
    c.r(1, 16, 3, 1, (46, 28, 68))
    c.p(2, 9, (255, 70, 70))
    # Water tower on the right: tank, conical roof, legs with a cross-brace.
    ink, rim = (44, 28, 62), (150, 80, 100)
    c.r(29, 15, 9, 9, ink)
    c.r(29, 15, 1, 9, rim)
    for y in range(15, 24, 3):
        c.r(29, y, 9, 1, (60, 36, 78))
    for i in range(5):
        c.r(30 + i, 14 - i, 7 - 2 * i, 1, ink)
    c.p(33, 9, ink)
    c.p(33, 8, ink)
    c.p(29, 15, rim)
    for lx in (30, 36):
        c.r(lx, 24, 1, 11, ink)
    c.r(31, 28, 5, 1, ink)
    c.p(31, 26, ink)
    c.p(35, 26, ink)
    for k in range(5):
        c.p(31 + k, 28 + (k if k < 3 else 4 - k) * 0, ink)
    c.p(32, 29, ink)
    c.p(34, 29, ink)
    # Roof deck with a parapet and an air-conditioner box.
    c.r(0, 36, W, 8, (44, 28, 62))
    c.r(0, 34, W, 2, (96, 56, 100))
    c.r(0, 34, W, 1, (170, 96, 118))
    _scenes2_dith(c, 0, 36, W, 1, (96, 56, 100), (44, 28, 62))
    for x in range(0, W, 6):
        c.r(x, 34, 1, 2, (70, 40, 84))
    c.r(1, 37, 7, 4, (88, 66, 96))
    c.r(1, 37, 7, 1, (140, 110, 130))
    for x in (2, 4, 6):
        c.r(x, 39, 1, 2, (56, 40, 76))
    _scenes2_dith(c, 0, 41, W, 3, (44, 28, 62), (36, 22, 54))
    c.r(34, 38, 4, 3, (70, 50, 80))
    c.r(34, 38, 4, 1, (120, 90, 110))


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
