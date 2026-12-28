#!/usr/bin/env python3
"""The town's own characters, for the dashboard: copy the drawing from Ether Hollow.

    python3 scripts/town_body.py sync <EtherHollowTown/just-there>
    python3 scripts/town_body.py check <EtherHollowTown/just-there>

An agent looks here as it does in town because both draw it with the same code. The town keeps that
code in `just-there/`: six drawing modules, copied as they are, and the list of everything a look can
be made of, which is a part of `hands.js` (2 MB, the whole town's rules), so only that part is taken.
The list is also written as JSON for the Runtime (caelza-tools look.rs). Run `sync` when the town's art changes; `check` says whether it has. Nothing here is edited by hand.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "runtime/overlay/web/src/looks/town"
RUST = ROOT / "runtime/overlay/crates/caelza-tools/src/town_features.json"
DRAWING = ("crew", "wear", "looks", "residents", "savage", "legends")
FIRST = "const SKINS=[["
LAST = "const LSTART="
EXPORTS = "FEATURES,PRICES,LEGENDS,readlook,writelook,colorof,anylook,wildlook,askind,shaven,lookwords"
NOTE = "// Copied from Ether Hollow by scripts/town_body.py. Do not edit: run `sync` again.\n"


def features_js(hands: str) -> str:
    start = hands.index(FIRST)
    part = hands[start : hands.index(LAST, start)]
    return f"{NOTE}{part.rstrip()}\nexport{{{EXPORTS}}};\n"


def build(town: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for name in DRAWING:
        text = (town / f"{name}.js").read_text(encoding="utf-8")
        out[f"{name}.js"] = NOTE + text.replace("'./hands.js'", "'./features.js'")
    out["features.js"] = features_js((town / "hands.js").read_text(encoding="utf-8"))
    return out


def features_json(folder: Path) -> str:
    """What `features.js` lists, as data: key -> name, group, options, colours, many, prices."""
    code = (
        "const F=await import(process.argv[1]);const o={};"
        "for(const[k,[name,group,opts,,kind]]of Object.entries(F.FEATURES))o[k]={name,group,"
        "options:opts.map(x=>Array.isArray(x)?x[0]:x),...(kind==='c'?{colors:opts.map(x=>x[1])}:{}),"
        "...(kind==='m'?{many:true}:{}),...(F.PRICES[k]?{prices:F.PRICES[k]}:{})};"
        "process.stdout.write(JSON.stringify(o))"
    )
    run = subprocess.run(
        ["node", "--input-type=module", "-e", code, (folder / "features.js").resolve().as_uri()],
        check=True, capture_output=True, text=True,
    )
    return json.dumps(json.loads(run.stdout), ensure_ascii=False, indent=1) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="The town's characters for the dashboard.")
    ap.add_argument("command", choices=("sync", "check"))
    ap.add_argument("town", type=Path, help="the town's just-there folder")
    a = ap.parse_args(argv)
    want = build(a.town)
    if a.command == "check":
        old = [n for n, text in want.items() if not (OUT / n).is_file() or (OUT / n).read_text(encoding="utf-8") != text]
        print("the town's characters are current" if not old else f"changed in town: {', '.join(old)}; run sync")
        return 1 if old else 0
    if not shutil.which("node"):
        print("sync needs Node.js", file=sys.stderr)
        return 2
    OUT.mkdir(parents=True, exist_ok=True)
    for name, text in want.items():
        (OUT / name).write_text(text, encoding="utf-8", newline="\n")
    text = features_json(OUT)
    RUST.write_text(text, encoding="utf-8", newline="\n")
    digest = hashlib.sha256("".join(want[n] for n in sorted(want)).encode()).hexdigest()[:12]
    print(f"{len(want)} files, {len(json.loads(text))} features, {digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
