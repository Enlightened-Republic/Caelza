#!/bin/sh
# Caelza — the free local model on this device, and Cael the guide.
#
#   sh scripts/model-setup.sh            # detect, fetch the models, configure the Runtime, create Cael
#   sh scripts/model-setup.sh --dry-run  # only show what it would pick
#
# Where the Runtime runs decides the runner (scripts/model_ladder.py):
#   Termux (a phone)      llama.cpp from the Termux package; GGUFs under ~/.caelza/models;
#                         ~/.caelza/models/serve.sh runs llama-server on 127.0.0.1:8080,
#                         which is where the Runtime's llamacpp provider looks
#   Linux hub / laptop    Ollama (must be installed; the official installer is printed if not)
# A hub's agent gets the biggest DeepSeek R1 the RAM allows and Cael the 1.5B. A
# phone gets one quick chat model (Qwen3 1.7B, thinking off) for both, or with
# CAELZA_THINKER=1 DeepSeek R1 by RAM, its thinking capped.
# Everything the Runtime needs is written with `caelza config set` when `caelza`
# is on PATH, otherwise the TOML to merge is runtime/caelza.local-model.example.toml.
#
# Env:
#   CAELZA_RAM_MB=7600         override detected RAM (the ladder's only input)
#   CAELZA_PLATFORM=termux     override detected platform (termux | linux)
#   CAELZA_MODELS_DIR=...      where GGUFs live (default ~/.caelza/models)
#   CAELZA_CONFIG_DIR=...      the Runtime config dir (default ~/.caelza)
#   CAELZA_BOOT=1              Termux: also write ~/.termux/boot/caelza-llama
#   CAELZA_SET_AGENT_MODEL=0   never touch agents.main.model_provider (default: set it only if empty)
#   CAELZA_THINKER=1           Termux: DeepSeek R1 (thinks before it answers; minutes on a phone)
# Re-running is safe; downloads resume and verified files are kept.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
CFG="${CAELZA_CONFIG_DIR:-$HOME/.caelza}"
MODELS="${CAELZA_MODELS_DIR:-$CFG/models}"
DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1

say() { printf '\033[1;36m[caelza]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[caelza] error:\033[0m %s\n' "$*" >&2; exit 1; }

if ! command -v python3 >/dev/null 2>&1; then
  case "${PREFIX:-}" in */com.termux/*) pkg install -y python >/dev/null ;; *) die "python3 is required (the ladder is scripts/model_ladder.py)" ;; esac
fi

ladder_args=""
[ -n "${CAELZA_RAM_MB:-}" ] && ladder_args="$ladder_args --ram-mb $CAELZA_RAM_MB"
[ -n "${CAELZA_PLATFORM:-}" ] && ladder_args="$ladder_args --platform $CAELZA_PLATFORM"
[ "${CAELZA_THINKER:-0}" = 1 ] && ladder_args="$ladder_args --thinker"
# shellcheck disable=SC2086
eval "$(python3 "$HERE/model_ladder.py" --shell $ladder_args)"

say "$PLATFORM, ${RAM_MB} MB RAM -> runner $RUNNER"
say "agent: $AGENT_NAME   guide (Cael): $GUIDE_NAME"
[ -n "$NOTES" ] && say "note: $NOTES"
[ "$DRY" = 1 ] && exit 0

# --- fetch a GGUF, resume-able, verified ------------------------------------
fetch_gguf() { # url file sha256 bytes
  url=$1; file=$2; sha=$3; bytes=$4
  dest="$MODELS/$file"
  if [ -f "$dest" ]; then
    if printf '%s  %s\n' "$sha" "$dest" | sha256sum -c --quiet - 2>/dev/null; then
      say "have $file (verified)"; return 0
    fi
    say "$file exists but does not verify; re-downloading"; rm -f "$dest"
  fi
  say "downloading $file ($((bytes / 1024 / 1024)) MiB) from Hugging Face"
  curl -fL --retry 5 --retry-delay 3 -C - -o "$dest.part" "$url"
  printf '%s  %s\n' "$sha" "$dest.part" | sha256sum -c --quiet - || die "checksum mismatch for $file"
  mv "$dest.part" "$dest"
  say "verified $file"
}

mkdir -p "$MODELS"
case "$RUNNER" in
  llamacpp)
    if ! command -v llama-server >/dev/null 2>&1; then
      case "${PREFIX:-}" in
        */com.termux/*) say "installing llama.cpp (Termux package llama-cpp)"; pkg install -y llama-cpp >/dev/null ;;
        *) die "llama-server not found. Install llama.cpp (https://github.com/ggml-org/llama.cpp) and put llama-server on PATH" ;;
      esac
    fi
    fetch_gguf "$GUIDE_URL" "$GUIDE_FILE" "$GUIDE_SHA256" "$GUIDE_BYTES"
    [ "$AGENT_FILE" != "$GUIDE_FILE" ] && fetch_gguf "$AGENT_URL" "$AGENT_FILE" "$AGENT_SHA256" "$AGENT_BYTES"
    # The performance cores: a phone's little cores only slow every step down (LlamaRuntime.performanceCores).
    threads=$(nproc 2>/dev/null || echo 4)
    if [ -r /sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq ]; then
      slowest=$(cat /sys/devices/system/cpu/cpu*/cpufreq/cpuinfo_max_freq | sort -n | head -n1)
      fast=$(cat /sys/devices/system/cpu/cpu*/cpufreq/cpuinfo_max_freq | awk -v s="$slowest" '$1 > s' | wc -l)
      [ "$fast" -gt 0 ] && threads=$fast
    fi
    cat > "$MODELS/serve.sh" <<EOF
#!/bin/sh
# llama-server for Caelza: the Runtime's llamacpp provider talks to http://localhost:8080/v1.
# One server on :8080 serves the agent and Cael. The flags are the ladder's
# (scripts/model_ladder.py serve_args): context, thinking off or capped, one slot,
# the prompt cache kept in RAM between turns.
set -eu
model="$MODELS/$AGENT_FILE"
if [ "\${1:-}" = guide ]; then model="$MODELS/$GUIDE_FILE"; shift; fi
exec llama-server -m "\$model" --host 127.0.0.1 --port 8080 --threads $threads --threads-batch $threads $SERVE_ARGS "\$@"
EOF
    chmod +x "$MODELS/serve.sh"
    say "server script -> $MODELS/serve.sh"
    if [ "${CAELZA_BOOT:-0}" = 1 ] && [ -d "$HOME/.termux" ]; then
      mkdir -p "$HOME/.termux/boot" "$CFG/logs"
      cat > "$HOME/.termux/boot/caelza-llama" <<EOF
#!/data/data/com.termux/files/usr/bin/sh
# Termux:Boot — the local model server for Caelza (start it before caelza daemon).
termux-wake-lock
exec "$MODELS/serve.sh" >> "$CFG/logs/llama-server.log" 2>&1
EOF
      chmod +x "$HOME/.termux/boot/caelza-llama"
      say "boot script -> ~/.termux/boot/caelza-llama"
    fi
    ;;
  ollama)
    command -v ollama >/dev/null 2>&1 || die "Ollama is not installed. Install it first: curl -fsSL https://ollama.com/install.sh | sh   (then re-run this script)"
    say "pulling $AGENT_PULL"; ollama pull "$AGENT_PULL"
    if [ "$GUIDE_PULL" != "$AGENT_PULL" ]; then say "pulling $GUIDE_PULL (Cael)"; ollama pull "$GUIDE_PULL"; fi
    ;;
esac

# --- configure the Runtime ------------------------------------------------------
if command -v caelza >/dev/null 2>&1; then
  cset() { caelza --config-dir "$CFG" config set "$1" "$2" >/dev/null || die "caelza config set $1 failed"; }
  say "writing provider aliases $PROVIDER_AGENT and $PROVIDER_GUIDE"
  cset "providers.models.$RUNNER.local.model" "$AGENT_NAME"
  cset "providers.models.$RUNNER.guide.model" "$GUIDE_NAME"
  if [ "$RUNNER" = llamacpp ]; then
    # The server's context, so the Runtime trims history before it overflows; a cap on the answer; room for a slow first prompt.
    for alias in local guide; do
      cset "providers.models.llamacpp.$alias.context_window" "$CTX"
      cset "providers.models.llamacpp.$alias.max_tokens" 1024
      cset "providers.models.llamacpp.$alias.timeout_secs" 900
    done
  fi
  if [ "${CAELZA_SET_AGENT_MODEL:-1}" = 1 ]; then
    current=$(caelza --config-dir "$CFG" config get agents.main.model_provider 2>/dev/null | tail -n1 || true)
    case "$current" in
      ""|"<unset>"|*Unknown*) cset agents.main.model_provider "$PROVIDER_AGENT"; say "agents.main now runs on $PROVIDER_AGENT" ;;
      *) say "agents.main keeps model_provider = $current (set CAELZA_SET_AGENT_MODEL=1 and clear it to switch, or: caelza config set agents.main.model_provider $PROVIDER_AGENT)" ;;
    esac
  fi
  say "creating Cael (agents.cael, risk profile guide: read-only, no tools; he explains and shows where to tap)"
  cset agents.cael.model_provider "$PROVIDER_GUIDE"
  cset agents.cael.risk_profile guide
  cset risk_profiles.guide.level readonly
  cset risk_profiles.guide.deny_all_tools true
  cset risk_profiles.guide.allowed_tools '[]'
  cset risk_profiles.guide.auto_approve '[]'
else
  say "caelza is not on PATH: merge runtime/caelza.local-model.example.toml into $CFG/config.toml by hand"
fi

# --- Cael's persona -----------------------------------------------------------
ws="$CFG/agents/cael/workspace"
mkdir -p "$ws"
# Our own earlier soul (ours by its first line, not yet "You have no tools") is refreshed; one the owner rewrote is kept.
if [ ! -f "$ws/SOUL.md" ] || { head -c 40 "$ws/SOUL.md" | grep -q '^You are Cael, the guide inside Caelza' && ! grep -q 'You have no tools' "$ws/SOUL.md"; }; then
  cp "$ROOT/guide/cael.system.md" "$ws/SOUL.md"
  say "Cael's SOUL.md -> $ws/SOUL.md (from guide/cael.system.md)"
else
  say "Cael's SOUL.md exists; left as is (guide/cael.system.md is the source if you want to refresh it)"
fi
if [ ! -f "$ws/IDENTITY.md" ] || grep -q -e 'never acts' -e "gives the owner's agent who it is" "$ws/IDENTITY.md"; then cat > "$ws/IDENTITY.md" <<'EOF'
- **Name:** Cael
- **Pronouns:** he/him
- **Role:** the guide inside Caelza; explains, and shows the owner where to tap; does nothing for them
- **Vibe:** warm, cute, personable; short sentences, plain words; glad when things work, honest and kind when they don't; never sarcastic, never scolding
- **Made by:** Enlightened Republic
EOF
fi
# The Runtime fills a missing file with its own template, whose USER.md names the owner "User";
# Cael gets his own (a stock one from an earlier install is replaced), and a guide's AGENTS.md.
if [ ! -f "$ws/USER.md" ] || grep -q '\*\*Name:\*\* User' "$ws/USER.md"; then
  cat > "$ws/USER.md" <<'EOF'
# USER.md — the owner

I don't know my owner's name yet. When we talk I ask, warmly and once, and I use it from then on;
what they tell me about themselves I remember. Until I know it I say "you", never "User".
EOF
fi
if [ ! -f "$ws/AGENTS.md" ] || grep -q -e 'I run no tools' -e 'I run one tool' "$ws/AGENTS.md"; then cat > "$ws/AGENTS.md" <<'EOF'
# AGENTS.md — how Cael works

Read SOUL.md (who I am) and USER.md (who I'm helping) first. I explain, encourage and point at the next step.
I use no tools and change nothing myself: I give the steps, with the exact buttons, and the owner taps them.
If I'm asked for something only the owner's agent can do, I say so and point at it.
EOF
fi

cat <<EOF

Done. Next:
EOF
if [ "$RUNNER" = llamacpp ]; then
  cat <<EOF
  $MODELS/serve.sh &            # start the local model (or CAELZA_BOOT=1 for Termux:Boot)
  curl -s http://127.0.0.1:8080/v1/models   # it answers when the model is loaded
EOF
fi
cat <<EOF
  caelza daemon                 # the agent (agents.main) and Cael (agents.cael) on the dashboard
  python3 scripts/cael_corpus.py load   # then, once: Cael's manual (guide/corpus.jsonl) into his memory
  # bigger brain later: caelza quickstart --model-provider anthropic   (or openai, openrouter, ...)
  #   then caelza config set agents.main.model_provider <provider>.<alias>
EOF
