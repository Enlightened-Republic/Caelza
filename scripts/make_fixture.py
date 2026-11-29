"""Write looks/made_fixture.json: the one made item every implementation of er-wearable/1 is tested on.

A neon visor (head_top, worn on the Looks `hat` layer): a band across the
forehead and a bill on the Looks grid, and the same visor in ER Studio v2's
three views. Drawn here as rectangles, like looks/parts.py draws its pieces.

    python3 scripts/make_fixture.py          # write it
    python3 scripts/make_fixture.py --check  # fail when the file is not what this draws
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "looks"))

import made  # noqa: E402

OUT = ROOT / "looks" / "made_fixture.json"


def grid(size: tuple[int, int], rects: list[tuple[int, int, int, int, str]]) -> list[str]:
    w, h = size
    px = [[made.CLEAR] * w for _ in range(h)]
    for x, y, rw, rh, ink in rects:
        for yy in range(y, y + rh):
            for xx in range(x, x + rw):
                if 0 <= xx < w and 0 <= yy < h:
                    px[yy][xx] = ink
    return ["".join(r) for r in px]


def fixture() -> dict:
    # Looks grid: head box x 11..28, y 10..27 (looks/parts.py); the band sits on the brow.
    bust = grid(made.BUST, [
        (10, 11, 20, 3, "1"),   # band
        (10, 13, 20, 1, "2"),   # its lower edge, darker
        (12, 11, 16, 1, "3"),   # the glow line
        (8, 14, 8, 2, "1"),     # bill, to the side
    ])
    # v2 frame: drawn at the top-left, the anchor is the art pixel on the head-top anchor.
    down = grid(made.TOWN, [(0, 2, 14, 3, "1"), (0, 4, 14, 1, "2"), (2, 2, 10, 1, "3")])
    left = grid(made.TOWN, [(0, 2, 12, 3, "1"), (0, 4, 12, 1, "2"), (0, 5, 5, 1, "1"), (2, 2, 8, 1, "3")])
    up = grid(made.TOWN, [(0, 2, 14, 3, "2"), (0, 2, 14, 1, "1")])
    return {
        "format": made.FORMAT,
        "id": "neon-visor",
        "name": "Neon Visor",
        "blurb": "A band of light across the brow, for late nights in town.",
        "slot": "head_top",
        "layer": "hat",
        "palette": ["#22e6ff", "#147a99", "#eafcff"],
        "bust": bust,
        "town": {"down": down, "left": left, "up": up, "anchor": {"down": [7, 4], "left": [6, 4], "up": [7, 4]}},
        "maker": {"agent": "main", "name": "Nova"},
        "made_by": "agent",
        "price_rc": 150,
        "tags": ["hat", "visor", "neon"],
        "source": {"kind": "made"},
        "created": "2026-11-29T12:00:00Z",
    }


def text() -> str:
    return json.dumps(fixture(), indent=1) + "\n"


if __name__ == "__main__":
    problems = made.validate(fixture())
    if problems:
        sys.exit("the fixture is not a good item: " + "; ".join(problems))
    if "--check" in sys.argv:
        if OUT.read_text(encoding="utf-8") != text():
            sys.exit(f"{OUT} is out of date: python3 scripts/make_fixture.py")
        print("fixture ok")
    else:
        OUT.write_bytes(text().encode("utf-8"))
        print(f"wrote {OUT}")
