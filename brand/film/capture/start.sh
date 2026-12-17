#!/usr/bin/env bash
# Start the app for filming: a scripted local model on :8080, the Caelza daemon on :42617
# with a throwaway config, and the phone-shots mock proxy on :42700 (canned Mind and Body).
#   CAELZA_DIR=/path/to/unpacked/caelza-<ver>-x86_64-unknown-linux-gnu ./start.sh [fresh]
# "fresh" wipes the throwaway config first (the first-run scene needs that).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${CAELZA_DIR:?point CAELZA_DIR at an unpacked Linux Runtime release (it holds caelza and web/dist)}"
CFG="${CAELZA_FILM_CFG:-${TMPDIR:-/tmp}/caelza-film-cfg}"
pkill -f 'caelza daemon' 2>/dev/null || true; sleep 1
if [ "${1:-}" = fresh ] || [ ! -f "$CFG/config.toml" ]; then
  rm -rf "$CFG"; mkdir -p "$CFG"
  cat > "$CFG/config.toml" <<'EOT'
schema_version = 3

[tools]
optional = ["*"]

[gateway]
host = "127.0.0.1"
port = 42617
require_pairing = false

[providers.models.llamacpp.local]
model = "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M"

[providers.models.llamacpp.guide]
model = "DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M"

[agents.main]
model_provider = "llamacpp.local"
risk_profile = "home"

[agents.cael]
model_provider = "llamacpp.guide"
risk_profile = "guide"

[risk_profiles.home]
level = "supervised"

[risk_profiles.guide]
level = "readonly"
deny_all_tools = true
EOT
fi
pgrep -f mock-llm.js >/dev/null || (nohup node "$HERE/mock-llm.js" >/dev/null 2>&1 &)
pgrep -f mock-proxy.js >/dev/null || (nohup node "$HERE/../../../runtime/tools/phone-shots/mock-proxy.js" 42700 42617 >/dev/null 2>&1 &)
(cd "$CAELZA_DIR" && nohup ./caelza daemon --config-dir "$CFG" >/dev/null 2>&1 &)
for _ in $(seq 1 40); do curl -sf http://127.0.0.1:42617/health >/dev/null && break; sleep 0.5; done
echo "dashboard: http://127.0.0.1:42700"
