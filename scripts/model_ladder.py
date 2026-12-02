"""The free local model ladder (vision doc §3.4): which model a device gets,
by where the Runtime runs and how much RAM it has.

Two tiers come out of a pick: the **agent** model (what the owner's agent
runs on when no provider key is configured) and the **guide** model (Cael).
`scripts/model-setup.sh` calls this and acts on the JSON;
`bundle/manifest.toml` mirrors the names.

    python scripts/model_ladder.py --detect            # this machine, as JSON
    python scripts/model_ladder.py --ram-mb 7600 --platform termux
    python scripts/model_ladder.py --ram-mb 7600 --platform termux --thinker
    python scripts/model_ladder.py --shell            # KEY=value lines for sh
    python scripts/model_ladder.py --check-online     # the pins against Hugging Face's headers

A phone gets a quick chat model by default: Qwen3 1.7B with its thinking
switched off, one 1.2 GB file that the agent and Cael share (one
llama-server serves them both). On a phone's CPU the slow part is reading
the prompt, not writing the answer, so a small model that answers straight
away beats a reasoning model that writes a long hidden think block first:
DeepSeek R1 7B took about ten minutes over a hello on an 8 GB phone. R1 is
the opt-in thinker (`--thinker`), sized by RAM as before, its thinking
capped by the server (`--reasoning-budget`). Honest sizing: the notes say
what each is for.

The pins are a sha256 and a byte count per GGUF. The Termux installer
(`model-setup.sh`) checks the hash alone; the Android app checks both, so a
byte count that is off by one makes the app download a gigabyte, throw it
away and try again. `--check-online` asks Hugging Face for each file's
`x-linked-size` and `x-linked-etag` (the LFS oid, i.e. the sha256) and
compares; run it whenever a pin changes.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from dataclasses import asdict, dataclass, field

HF = "https://huggingface.co"

#: llama.cpp builds (phones). bartowski's GGUF conversions: Qwen3 1.7B
#: (Apache-2.0), the phone's chat model, in Q4_0, which llama.cpp repacks for
#: ARM's dot-product kernels at load (the fastest 4-bit on a phone CPU); and
#: the official DeepSeek-R1-Distill-Qwen weights (MIT), the opt-in thinker.
#: sha256 is the Hugging Face LFS oid and bytes the LFS size, both read from
#: the files' resolve headers (`--check-online`): R1 on 2026-11-05, Qwen3 on
#: 2026-12-01.
GGUF = {
    "chat": {
        "name": "Qwen3-1.7B-Q4_0",
        "file": "Qwen_Qwen3-1.7B-Q4_0.gguf",
        "repo": "bartowski/Qwen_Qwen3-1.7B-GGUF",
        "sha256": "c470091d31c4ada174ee5c2547daa020e930593cbca5ca8ca385ce8ff59a2fdf",
        "bytes": 1_231_813_024,
    },
    "1.5b": {
        "name": "DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M",
        "file": "DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf",
        "repo": "bartowski/DeepSeek-R1-Distill-Qwen-1.5B-GGUF",
        "sha256": "1741e5b2d062b07acf048bf0d2c514dadf2a48f94e2b4aa0cfe069af3838ee2f",
        "bytes": 1_117_320_800,
    },
    "7b": {
        "name": "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M",
        "file": "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf",
        "repo": "bartowski/DeepSeek-R1-Distill-Qwen-7B-GGUF",
        "sha256": "731ece8d06dc7eda6f6572997feb9ee1258db0784827e642909d9b565641937b",
        "bytes": 4_683_073_504,
    },
}

#: Ollama tags (hubs). The library's deepseek-r1 distills.
OLLAMA = {
    "1.5b": "deepseek-r1:1.5b",
    "7b": "deepseek-r1:7b",
    "8b": "deepseek-r1:8b",
    "14b": "deepseek-r1:14b",
}

#: Cael's model on a hub (Ollama). On a phone Cael shares the one server's model.
GUIDE_TIER = "1.5b"

#: The phone's default: the chat model for the agent and for Cael.
PHONE_TIER = "chat"

#: Context the phone's llama-server keeps (`-c`); the provider's
#: `context_window` says the same so the Runtime trims history before it
#: overflows. The thinker needs room for its think block.
PHONE_CTX = {"chat": 6144, "thinker": 8192}

#: Most tokens R1 may think on a phone before it has to answer.
REASONING_BUDGET = 512

#: Prompt states llama-server keeps in RAM between turns (MiB): the agent's
#: prompt survives Cael's or the memory step's request in between.
CACHE_RAM_MB = 512


@dataclass(frozen=True)
class Model:
    tier: str
    runner: str            # "llamacpp" | "ollama"
    name: str              # the Runtime's `model = …` value
    file: str = ""         # GGUF file name (llamacpp)
    url: str = ""          # download URL (llamacpp)
    sha256: str = ""       # expected digest (llamacpp)
    bytes: int = 0         # expected size (llamacpp)
    pull: str = ""         # `ollama pull` tag (ollama)


@dataclass(frozen=True)
class Pick:
    platform: str          # "termux" | "linux"
    ram_mb: int
    runner: str
    agent: Model
    guide: Model
    provider_alias_agent: str   # e.g. "llamacpp.local"
    provider_alias_guide: str   # e.g. "llamacpp.guide"
    notes: list[str]
    thinker: bool = False       # R1, a reasoning model, instead of the chat model
    ctx: int = 0                # llama-server's -c (llamacpp)
    serve_args: list[str] = field(default_factory=list)  # llama-server's flags after -m/--host/--port/--threads


def gguf(tier: str) -> Model:
    g = GGUF[tier]
    return Model(tier=tier, runner="llamacpp", name=g["name"], file=g["file"],
                 url=f"{HF}/{g['repo']}/resolve/main/{g['file']}",
                 sha256=g["sha256"], bytes=g["bytes"])


def ollama(tier: str) -> Model:
    return Model(tier=tier, runner="ollama", name=OLLAMA[tier], pull=OLLAMA[tier])


def serve_args(ctx: int, thinker: bool) -> list[str]:
    """llama-server's flags for a phone after `-m`, `--host`, `--port` and the
    thread counts: the context, the chat template's own tool and reasoning
    handling (`--jinja`), the thinking off for the chat model or capped for
    the thinker (its thoughts go to `reasoning_content`, which the dashboard
    shows as "Thinking"), one request at a time, and the prompt cache kept
    in RAM between turns. Prompt caching itself is the server's default
    (`--cache-prompt`). One slot: on a phone's CPU two requests at once (the
    Runtime's memory step runs beside the next turn) only halve each other's
    speed, and the agent's cached prompt comes back from RAM after the other
    request instead of being read again."""
    args = ["-c", str(ctx), "--jinja"]
    if thinker:
        args += ["--reasoning-format", "deepseek", "--reasoning-budget", str(REASONING_BUDGET)]
    else:
        args += ["--reasoning", "off"]
    return args + ["-np", "1", "--cache-ram", str(CACHE_RAM_MB)]


def pick(ram_mb: int, platform: str, thinker: bool = False) -> Pick:
    """The ladder. `platform` is "termux" (a phone: llama.cpp from the Termux
    package) or "linux" (a hub, laptop or VPS: Ollama). `thinker` asks a
    phone for DeepSeek R1 instead of the chat model."""
    if platform not in ("termux", "linux"):
        raise ValueError(f"platform must be termux or linux, not {platform!r}")
    notes: list[str] = []
    ctx = 0
    args: list[str] = []
    if platform == "termux":
        runner = "llamacpp"
        if not thinker:
            agent = gguf(PHONE_TIER)
            notes.append("Qwen3 1.7B with its thinking off: quick answers on a phone's CPU once its "
                         "prompt is cached; good at chat, so-so at long tool-using jobs. Bring a "
                         "provider key for those")
        elif ram_mb >= 6 * 1024:
            agent = gguf("7b")
            notes.append(f"the thinker: DeepSeek R1 7B thinks before it answers, which takes minutes "
                         f"on a phone; the server caps its thinking at {REASONING_BUDGET} tokens")
        else:
            agent = gguf("1.5b")
            notes.append(f"the thinker: DeepSeek R1 1.5B thinks before it answers; the server caps its "
                         f"thinking at {REASONING_BUDGET} tokens. <= 5 GB RAM: not reliable for "
                         "multi-step tool calls")
        # One llama-server on :8080 serves the agent and Cael alike.
        guide = agent
        ctx = PHONE_CTX["thinker" if thinker else "chat"]
        args = serve_args(ctx, thinker)
    else:
        runner = "ollama"
        guide = ollama(GUIDE_TIER)
        if ram_mb >= 16 * 1024:
            agent = ollama("14b")
        elif ram_mb >= 8 * 1024:
            agent = ollama("8b")
            notes.append("8-12 GB: 8b. 14b needs 16 GB")
        else:
            agent = ollama("7b") if ram_mb >= 6 * 1024 else ollama(GUIDE_TIER)
            notes.append("under 8 GB on a hub: expect slow turns; a provider key is the better agent brain")
    return Pick(platform=platform, ram_mb=ram_mb, runner=runner, agent=agent, guide=guide,
                provider_alias_agent=f"{runner}.local",
                provider_alias_guide=f"{runner}.guide",
                notes=notes, thinker=thinker and platform == "termux", ctx=ctx, serve_args=args)


def detect_platform() -> str:
    prefix = os.environ.get("PREFIX", "")
    return "termux" if "/com.termux/" in prefix else "linux"


def detect_ram_mb() -> int:
    try:
        with open("/proc/meminfo", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("MemTotal:"):
                    return int(line.split()[1]) // 1024
    except OSError:
        pass
    try:
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") // (1024 * 1024)
    except (ValueError, OSError, AttributeError):
        return 0


def as_shell(p: Pick) -> str:
    """KEY=value lines a POSIX sh can `eval`."""
    rows = {
        "PLATFORM": p.platform, "RAM_MB": p.ram_mb, "RUNNER": p.runner,
        "AGENT_TIER": p.agent.tier, "AGENT_NAME": p.agent.name, "AGENT_FILE": p.agent.file,
        "AGENT_URL": p.agent.url, "AGENT_SHA256": p.agent.sha256, "AGENT_BYTES": p.agent.bytes,
        "AGENT_PULL": p.agent.pull,
        "GUIDE_TIER": p.guide.tier, "GUIDE_NAME": p.guide.name, "GUIDE_FILE": p.guide.file,
        "GUIDE_URL": p.guide.url, "GUIDE_SHA256": p.guide.sha256, "GUIDE_BYTES": p.guide.bytes,
        "GUIDE_PULL": p.guide.pull,
        "PROVIDER_AGENT": p.provider_alias_agent, "PROVIDER_GUIDE": p.provider_alias_guide,
        "NOTES": " | ".join(p.notes),
        "THINKER": int(p.thinker), "CTX": p.ctx, "SERVE_ARGS": " ".join(p.serve_args),
    }
    return "\n".join(f"{k}='{str(v).replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'"
                     for k, v in rows.items())


def check_pins(headers: dict[str, dict[str, str]]) -> list[str]:
    """Compare the pins with what Hugging Face says about each file: `headers`
    maps a tier to the resolve endpoint's response headers (lowercase names),
    where `x-linked-size` is the LFS size and `x-linked-etag` the quoted LFS
    oid. One problem line each; empty when every pin is right."""
    problems: list[str] = []
    for tier, g in GGUF.items():
        h = headers.get(tier)
        if h is None:
            problems.append(f"{tier}: no answer from Hugging Face")
            continue
        size = h.get("x-linked-size")
        etag = (h.get("x-linked-etag") or "").strip('"')
        if size is None or etag == "":
            problems.append(f"{tier}: the resolve headers carry no x-linked-size / x-linked-etag "
                            f"(not an LFS file at {g['repo']}/{g['file']}?)")
            continue
        if int(size) != g["bytes"]:
            problems.append(f"{tier}: bytes pinned {g['bytes']}, Hugging Face says {size} "
                            f"(off by {int(size) - g['bytes']:+d})")
        if etag != g["sha256"]:
            problems.append(f"{tier}: sha256 pinned {g['sha256'][:12]}…, Hugging Face says {etag[:12]}…")
    return problems


def _head_without_redirect(url: str, timeout: float = 30.0) -> dict[str, str]:
    """The resolve endpoint's own headers: a 302 to the CDN that already names the LFS size and oid."""
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D102
            return None

    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "caelza model ladder"})
    try:
        with opener.open(req, timeout=timeout) as resp:
            return {k.lower(): v for k, v in resp.headers.items()}
    except urllib.error.HTTPError as e:
        if e.code in (301, 302, 303, 307, 308):
            return {k.lower(): v for k, v in e.headers.items()}
        raise


def fetch_headers(timeout: float = 30.0) -> dict[str, dict[str, str]]:
    return {tier: _head_without_redirect(gguf(tier).url, timeout) for tier in GGUF}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="model_ladder", description=__doc__.split("\n\n")[0])
    ap.add_argument("--ram-mb", type=int, default=None, help="override detected RAM")
    ap.add_argument("--platform", choices=("termux", "linux"), default=None,
                    help="override detected platform")
    ap.add_argument("--detect", action="store_true", help="(default) detect this machine")
    ap.add_argument("--shell", action="store_true", help="print KEY=value lines instead of JSON")
    ap.add_argument("--thinker", action="store_true",
                    help="a phone gets DeepSeek R1 (slow: it thinks before it answers) instead of the chat model")
    ap.add_argument("--check-online", action="store_true",
                    help="compare every GGUF pin (bytes, sha256) with Hugging Face's headers; exit 1 on a mismatch")
    a = ap.parse_args(argv)
    if a.check_online:
        try:
            headers = fetch_headers()
        except (OSError, ValueError) as e:
            print(f"could not reach Hugging Face: {e}", file=sys.stderr)
            return 1
        problems = check_pins(headers)
        for line in problems:
            print(line, file=sys.stderr)
        if not problems:
            print(f"ok: {len(GGUF)} GGUF pins match Hugging Face (bytes and sha256)")
        return 1 if problems else 0
    ram = a.ram_mb if a.ram_mb is not None else detect_ram_mb()
    platform = a.platform or detect_platform()
    thinker = a.thinker or os.environ.get("CAELZA_THINKER", "") == "1"
    p = pick(ram, platform, thinker)
    print(as_shell(p) if a.shell else json.dumps(asdict(p), indent=2))
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
