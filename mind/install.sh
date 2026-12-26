#!/usr/bin/env sh
# Caelza Mind — install xanima-server, the brain service, from a Caelza release.
# Termux on a phone, or a Linux hub (x86_64 or aarch64).
#
#   curl -fsSL https://raw.githubusercontent.com/Enlightened-Republic/caelza/main/mind/install.sh | sh
#
# What it does, in order:
#   1. finds the release (latest, or $CAELZA_VERSION) and its caelza-mind-<ver>.tgz
#      asset through the GitHub API, downloads it, checks the .sha256 beside it
#   2. installs it under ~/.local/share/caelza/mind with `npm install --omit=dev`
#      (the service's two native sqlite modules come prebuilt for Linux x86_64
#      and aarch64; Termux builds better-sqlite3, which is what clang and make
#      are for), then opens a database with the module to prove it was built:
#      npm 12 skips install scripts it was not told to allow and still exits 0
#   3. writes the `caelza-mind` launcher ($PREFIX/bin on Termux, ~/.local/bin
#      elsewhere) and, with CAELZA_SERVICE=1, what starts it after a reboot
#      (a Termux:Boot script, or a systemd user unit on a hub)
#   4. prints the next steps: serve, mint the tokens, point the Runtime at it
#
# Flags / env:
#   CAELZA_VERSION=v0.2.0        a specific release tag (default: the latest release)
#   CAELZA_ARCHIVE=~/x.tgz       install from a tarball you already have; no network
#   CAELZA_MIND_DIR=...          where it lands (default ~/.local/share/caelza/mind)
#   CAELZA_BIN_DIR=...           where the launcher goes
#   CAELZA_SERVICE=1             also install the boot script / systemd user unit
#   CAELZA_SKIP_CHECKSUM=1       install a release asset that has no .sha256 beside it (refused otherwise)
#   GITHUB_TOKEN=ghp_...         required while the repo is private (API + asset download)
#
# The Runtime is a separate install (runtime/termux-install.sh, or the release
# tarball for your hub); the Body is ../install.sh. Re-running is safe: a newer
# release replaces the install in place, the brains under ~/.xanima are never touched.
set -eu

REPO="${CAELZA_GH_REPO:-Enlightened-Republic/caelza}"
API="https://api.github.com/repos/$REPO/releases"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/caelza"
MIND_DIR="${CAELZA_MIND_DIR:-$DATA_DIR/mind}"

say() { printf '\033[1;36m[caelza-mind]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[caelza-mind] error:\033[0m %s\n' "$*" >&2; exit 1; }

node_new_enough() {
  command -v node >/dev/null 2>&1 \
    && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' >/dev/null 2>&1
}

termux=0
case "${PREFIX:-}" in */com.termux/*) termux=1 ;; esac
if [ "$termux" = 1 ]; then
  BIN_DIR="${CAELZA_BIN_DIR:-$PREFIX/bin}"
  # Termux's own sh for the scripts this writes: /usr/bin/env is only there through termux-exec's preload.
  SHEBANG="$PREFIX/bin/sh"
  # A node that is there and new enough stays (nodejs and nodejs-lts replace each other); else Termux's LTS.
  node_pkg=""
  node_new_enough || node_pkg="nodejs-lts"
  say "installing packages (node${node_pkg:+: $node_pkg}, the libraries it links to, jq for the token lines below, and what the native sqlite module builds with)"
  # The libraries are named so pkg brings them up to the node it installs: node's package asks for
  # them without a version, and a new node beside an old openssl does not start (libcrypto.so.4 not found).
  # shellcheck disable=SC2086
  pkg install -y $node_pkg openssl libicu c-ares libsqlite zlib libc++ python make clang pkg-config jq >/dev/null \
    || die "pkg install failed. Run it yourself to see why: pkg install ${node_pkg:-nodejs-lts} openssl python make clang pkg-config jq"
  # Termux's node packages no longer carry npm.
  command -v npm >/dev/null 2>&1 || pkg install -y npm >/dev/null || die "npm is not installed and pkg install npm failed"
  if ! node -e 0 >/dev/null 2>&1; then
    say "node does not start ($(node --version 2>&1 | head -1)); upgrading Termux's packages (pkg upgrade)"
    pkg upgrade -y >/dev/null || true
    node -e 0 >/dev/null 2>&1 \
      || die "node is installed but does not start: $(node --version 2>&1 | head -1). Run pkg upgrade, then this installer again."
  fi
else
  BIN_DIR="${CAELZA_BIN_DIR:-$HOME/.local/bin}"
  SHEBANG="/usr/bin/env sh"
  [ "$(uname -s)" = "Linux" ] || die "this installer is for Linux and Termux; elsewhere: npm install --omit=dev <caelza-mind-*.tgz> and run node_modules/xanima-server/dist/cli.js"
  command -v node >/dev/null 2>&1 || die "node >= 22 is required: https://nodejs.org or your package manager"
  command -v npm >/dev/null 2>&1 || die "npm is required (it comes with node)"
  command -v jq >/dev/null 2>&1 || say "jq is not installed; the token lines in the next steps use it (apt install jq), or read the token field of the --json output yourself"
fi
command -v curl >/dev/null 2>&1 || die "curl is required"
command -v tar >/dev/null 2>&1 || die "tar is required"
command -v sha256sum >/dev/null 2>&1 || die "sha256sum is required (coreutils)"
node -e 'const [m] = process.versions.node.split(".").map(Number); process.exit(m >= 22 ? 0 : 1)' \
  || die "node $(node --version) is too old; xanima-server needs node >= 22"
NODE="$(command -v node)"

auth() { [ -n "${GITHUB_TOKEN:-}" ] && printf 'Authorization: token %s' "$GITHUB_TOKEN" || printf 'X-Caelza: anonymous'; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -n "${CAELZA_ARCHIVE:-}" ]; then
  archive="$CAELZA_ARCHIVE"
  [ -f "$archive" ] || die "no such file: $archive"
  say "installing from $archive"
else
  if [ -n "${CAELZA_VERSION:-}" ]; then url="$API/tags/$CAELZA_VERSION"; else url="$API/latest"; fi
  say "looking up the release ($url)"
  curl -fsSL -H "$(auth)" -H 'Accept: application/vnd.github+json' "$url" > "$work/release.json" \
    || die "could not read the release. Private repo? export GITHUB_TOKEN=<token with repo read>. No release yet? ask for a v* tag to be pushed, or pack one yourself: mind/pack.sh"
  # The Mind's tarball sits beside the Runtime's -<target>.tar.gz archives and the APK;
  # it is the one named caelza-mind-<version>.tgz, with its .sha256 beside it.
  cat > "$work/pick.js" <<'EOF'
const fs = require("node:fs");
const rel = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const assets = rel.assets || [];
const tgz = assets.find((a) => /^caelza-mind-.+\.tgz$/.test(a.name));
if (!tgz) {
  console.error(`release ${rel.tag_name} has no caelza-mind-<version>.tgz asset (the Mind's pack may have been skipped; see the release's workflow log)`);
  process.exit(1);
}
const sum = assets.find((a) => a.name === tgz.name + ".sha256");
console.log(rel.tag_name || "");
console.log(tgz.name);
console.log(tgz.url);
console.log(sum ? sum.url : "");
EOF
  "$NODE" "$work/pick.js" "$work/release.json" > "$work/asset" || exit 1
  tag="$(sed -n 1p "$work/asset")"; name="$(sed -n 2p "$work/asset")"
  asset_url="$(sed -n 3p "$work/asset")"; sha_url="$(sed -n 4p "$work/asset")"
  say "downloading $name ($tag)"
  curl -fsSL -H "$(auth)" -H 'Accept: application/octet-stream' -o "$work/$name" "$asset_url"
  if [ -n "$sha_url" ]; then
    curl -fsSL -H "$(auth)" -H 'Accept: application/octet-stream' -o "$work/$name.sha256" "$sha_url"
    (cd "$work" && sha256sum -c "$name.sha256" >/dev/null) || die "checksum mismatch for $name"
    say "checksum ok"
  elif [ "${CAELZA_SKIP_CHECKSUM:-0}" = "1" ]; then
    say "no .sha256 published for $name; CAELZA_SKIP_CHECKSUM=1, installing it unverified"
  else
    # pack.sh always writes the sum and release.yml uploads both, so a missing one is a broken or tampered release, not a normal one.
    die "no .sha256 published beside $name; refusing to install it unverified (CAELZA_SKIP_CHECKSUM=1 to override)"
  fi
  archive="$work/$name"
fi

tar -tzf "$archive" | grep -x 'package/dist/cli.js' >/dev/null || die "$archive is not a caelza-mind tarball (no package/dist/cli.js inside)"

mkdir -p "$MIND_DIR"
# A minimal project around the install, so npm has somewhere to put node_modules
# and the tarball stays beside it as the record of what is installed.
[ -f "$MIND_DIR/package.json" ] || printf '{\n  "name": "caelza-mind",\n  "private": true,\n  "description": "the Caelza Mind: xanima-server, installed by mind/install.sh"\n}\n' > "$MIND_DIR/package.json"
cp -f "$archive" "$MIND_DIR/caelza-mind.tgz"
# npm 12 runs a dependency's install script only when the project's package.json allows it by name
# (allowScripts; the command-line flag is refused for a project install). better-sqlite3's install
# script is what fetches or builds its native addon: without this line npm 12 says "added N
# packages", exits 0 and leaves a Mind that cannot open a database. Older npm ignores the field.
cat > "$work/allow-scripts.cjs" <<'JS'
const fs = require("fs");
const file = process.argv[2];
const pkg = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
const allow = pkg.allowScripts && typeof pkg.allowScripts === "object" ? pkg.allowScripts : {};
if (allow["better-sqlite3"] !== true) {
  pkg.allowScripts = { ...allow, "better-sqlite3": true };
  fs.writeFileSync(file + ".tmp", JSON.stringify(pkg, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
}
JS
"$NODE" "$work/allow-scripts.cjs" "$MIND_DIR/package.json" || die "could not write allowScripts into $MIND_DIR/package.json"
if [ "$termux" = 1 ]; then
  # node-gyp's common.gypi asks for android_ndk_path on Android; Termux builds with its own clang and has no NDK.
  GYP_DEFINES="${GYP_DEFINES:+$GYP_DEFINES }android_ndk_path=''"
  export GYP_DEFINES
fi
say "installing into $MIND_DIR (npm install --omit=dev; the native sqlite module can take a few minutes to build on a phone)"
(cd "$MIND_DIR" && npm install --omit=dev --no-save --no-audit --no-fund --loglevel=error ./caelza-mind.tgz) \
  || die "npm install failed. On Termux the native modules need: pkg install clang make python pkg-config; on a hub, node >= 22 and a network path to registry.npmjs.org"
cli="$MIND_DIR/node_modules/xanima-server/dist/cli.js"
[ -f "$cli" ] || die "the install left no $cli"

# Proof, not npm's word: the service cannot start without better-sqlite3's native addon, so open a
# database with it here. npm exits 0 whether or not the addon was built.
addon_loads() {
  (cd "$MIND_DIR" && "$NODE" -e 'const Database = require("better-sqlite3"); new Database(":memory:").close()') >"$work/addon.log" 2>&1
}
if ! addon_loads && [ "$termux" = 1 ]; then
  say "the native sqlite module was not built by npm; building it with node-gyp (a few minutes)"
  gyp=""
  for candidate in \
    "$(npm root -g 2>/dev/null)/npm/node_modules/node-gyp/bin/node-gyp.js" \
    "$PREFIX/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js" \
    "$(npm root -g 2>/dev/null)/node-gyp/bin/node-gyp.js"; do
    if [ -f "$candidate" ]; then gyp="$candidate"; break; fi
  done
  if [ -n "$gyp" ]; then
    (cd "$MIND_DIR/node_modules/better-sqlite3" && "$NODE" "$gyp" rebuild --release) >"$work/gyp.log" 2>&1 \
      || { tail -n 15 "$work/gyp.log" >&2; say "node-gyp could not build it (the lines above)"; }
  else
    say "no node-gyp found beside npm"
  fi
fi
if ! addon_loads; then
  grep -v '^[[:space:]]*$' "$work/addon.log" | grep -i -m 3 -E 'error|bindings|not found|cannot' >&2 || tail -n 3 "$work/addon.log" >&2
  if [ "$termux" = 1 ]; then
    die "the Mind is unpacked in $MIND_DIR but its database module (better-sqlite3) does not load, so the Mind cannot start. Nothing was changed under ~/.xanima. Run: pkg upgrade && pkg install clang make python pkg-config, then this installer again."
  fi
  die "the Mind is unpacked in $MIND_DIR but its database module (better-sqlite3) does not load, so the Mind cannot start. Nothing was changed under ~/.xanima. It needs node >= 22 and a network path to registry.npmjs.org and github.com (its prebuilt addon), or a C++ compiler, make and python to build it."
fi
say "the native sqlite module loads"

# The inner life (xanima 0.8.0: needs, moods, wants, bonds) on for the owner's
# agents, Cael left out: brain.innerLife in the service's config.json, read
# when the service starts (a running one needs one restart).
cat > "$work/inner-life.cjs" <<'JS'
// caelza-inner-life: the same lines in mind/install.sh and mind/windows-install.ps1
// (tests/test_mind_release.py keeps them so), what api_mind_install.rs does in Rust.
// The service root is the service's own rule (XANIMA_SERVICE_ROOT, else
// <~/.xanima, or an un-migrated ~/.sharpwave>/service); an innerLife already in
// its config.json is the owner's and is kept.
const fs = require("fs"), path = require("path"), os = require("os");
const e = process.env, env = (s) => e["XANIMA_" + s] || e["SHARPWAVE_" + s] || "";
let root = env("SERVICE_ROOT");
if (!root) {
  const home = e.XANIMA_HOME_OVERRIDE || os.homedir();
  const neu = path.join(home, ".xanima"), old = path.join(home, ".sharpwave");
  root = path.join(fs.existsSync(neu) ? neu : fs.existsSync(old) ? old : neu, "service");
}
const file = path.join(root, "config.json");
const cfg = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : {};
if (!cfg.brain || typeof cfg.brain !== "object") cfg.brain = {};
if ("innerLife" in cfg.brain) {
  console.log("inner life: " + file + " already says, kept");
} else {
  cfg.brain.innerLife = { excludeAgents: ["cael"] };
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(cfg, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
  console.log("inner life on (brain.innerLife, Cael left out) -> " + file);
}
JS
if inner_out="$("$NODE" "$work/inner-life.cjs")"; then
  say "$inner_out"
else
  say "could not turn on the inner life; add \"brain\": {\"innerLife\": {\"excludeAgents\": [\"cael\"]}} to the Mind's config.json yourself"
fi

mkdir -p "$BIN_DIR"
# node from PATH at run time first (a version manager moves it between versions), else the one this install saw.
cat > "$BIN_DIR/caelza-mind" <<EOF
#!$SHEBANG
# Caelza Mind: xanima-server, installed by mind/install.sh into $MIND_DIR
node=\$(command -v node 2>/dev/null || printf '%s' "$NODE")
exec "\$node" "$cli" "\$@"
EOF
chmod 755 "$BIN_DIR/caelza-mind"
say "launcher → $BIN_DIR/caelza-mind"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) say "$BIN_DIR is not on your PATH yet (add it, or call the launcher by its path)" ;;
esac

if [ "${CAELZA_SERVICE:-0}" = "1" ]; then
  mkdir -p "$MIND_DIR/logs"
  if [ "$termux" = 1 ]; then
    mkdir -p "$HOME/.termux/boot"
    cat > "$HOME/.termux/boot/caelza-mind" <<EOF
#!$SHEBANG
# Termux:Boot — start the Caelza Mind (xanima-server, the brain service) after a reboot.
termux-wake-lock
exec "$BIN_DIR/caelza-mind" serve >> "$MIND_DIR/logs/service.log" 2>&1
EOF
    chmod +x "$HOME/.termux/boot/caelza-mind"
    say "boot script → ~/.termux/boot/caelza-mind (needs Termux:Boot from F-Droid)"
  else
    unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
    mkdir -p "$unit_dir"
    cat > "$unit_dir/caelza-mind.service" <<EOF
[Unit]
Description=Caelza Mind (xanima-server, the brain service on 127.0.0.1:18790)
After=network.target

[Service]
ExecStart="$BIN_DIR/caelza-mind" serve
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
    say "systemd user unit → $unit_dir/caelza-mind.service"
    if command -v systemctl >/dev/null 2>&1 && systemctl --user daemon-reload 2>/dev/null; then
      systemctl --user enable --now caelza-mind.service >/dev/null 2>&1 \
        && say "service enabled and started (systemctl --user status caelza-mind; loginctl enable-linger $(id -un) keeps it up after you log out)" \
        || say "could not enable the unit (systemctl --user enable --now caelza-mind.service once a user session is up)"
    else
      say "no user systemd here; start it yourself: caelza-mind serve"
    fi
  fi
fi

say "$("$BIN_DIR/caelza-mind" --help 2>/dev/null | head -1 || echo 'installed (version check failed; try: caelza-mind --help)')"
cat <<EOF

Next:
  caelza-mind serve                               # the brain service on http://127.0.0.1:18790 (or CAELZA_SERVICE=1 above)
  mkdir -p ~/.xanima/tokens
  caelza-mind token mint --agent main --scopes read,write --json | jq -r .token > ~/.xanima/tokens/main.token
  caelza-mind token mint --agent provisioner --scopes provision --json | jq -r .token > ~/.xanima/tokens/provision.token
  caelza config set memory.backend xanima         # the Runtime's own memory is the brain service (mind/caelza-mind.example.toml has the full block)
  caelza memory stats                             # the smoke test
EOF
