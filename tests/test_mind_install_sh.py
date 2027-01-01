"""`mind/install.sh` proves the Mind it installed can start.

On a phone (Termux, nodejs-lts 24.24.0, npm 12.2.3) the installer printed its
next steps and exited 0, and `caelza-mind serve` then died with "Could not
locate the bindings file": npm 12 runs a dependency's install script only when
the project's package.json allows it by name (`allowScripts`), better-sqlite3's
install script is what builds its native addon, and npm still says "added N
packages" and exits 0 when it skips one. The same phone had a new node beside
an old openssl ("libcrypto.so.4 not found") until Termux's packages were
upgraded.

So the installer now names better-sqlite3 in `allowScripts`, brings node's
libraries up with node on Termux, builds the addon with node-gyp itself when
npm did not, opens a database with it, and exits non-zero in plain words when
that fails. These tests run the real script on Linux against a made-up Termux
(a prefix with `pkg`, an `npm` that behaves like npm 12, a `node-gyp`) and a
made-up Mind tarball; nothing is downloaded.
"""
from __future__ import annotations

import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
INSTALL = REPO_ROOT / "mind" / "install.sh"
TEXT = INSTALL.read_text(encoding="utf-8")
CI = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")


def _node_major() -> int:
    node = shutil.which("node")
    if not node:
        return 0
    out = subprocess.run([node, "-p", "process.versions.node.split('.')[0]"], capture_output=True, text=True).stdout.strip()
    return int(out or 0)


runs_the_script = pytest.mark.skipif(
    not sys.platform.startswith("linux") or _node_major() < 22 or not all(shutil.which(t) for t in ("sh", "tar", "curl", "sha256sum")),
    reason="runs install.sh itself: Linux with node >= 22, tar, curl and sha256sum (ci.yml's body job has them)",
)

# npm as the installer meets it. FAKE_NPM says what happens to better-sqlite3's install script:
#   12     run only when ./package.json's allowScripts names the package (npm 12's rule)
#   never  not run, or run and failed quietly: the addon is not there afterwards
# Either way npm says "added" and exits 0, which is what the real one did on the phone.
FAKE_NPM = r"""#!/bin/sh
echo "npm $*" >> "$FAKE_LOG"
case "$1" in
  root) echo "$FAKE_NPM_ROOT"; exit 0 ;;
  install)
    mkdir -p node_modules/xanima-server node_modules/better-sqlite3
    tar -xzf caelza-mind.tgz -C node_modules/xanima-server --strip-components=1
    cat > node_modules/better-sqlite3/index.js <<'JS'
const fs = require("fs"), path = require("path");
module.exports = function Database() {
  if (!fs.existsSync(path.join(__dirname, "build", "Release", "better_sqlite3.node"))) {
    throw new Error("Could not locate the bindings file. Tried:\n → " + path.join(__dirname, "build", "better_sqlite3.node"));
  }
  return { close() {} };
};
JS
    allowed=no
    node -e 'const a = require("./package.json").allowScripts || {}; process.exit(a["better-sqlite3"] === true ? 0 : 1)' && allowed=yes
    echo "gyp-defines-at-install: ${GYP_DEFINES:-}" >> "$FAKE_LOG"
    if [ "$FAKE_NPM" = 12 ] && [ "$allowed" = yes ]; then
      mkdir -p node_modules/better-sqlite3/build/Release
      : > node_modules/better-sqlite3/build/Release/better_sqlite3.node
    fi
    echo "added 132 packages in 10s"
    exit 0 ;;
esac
exit 0
"""

FAKE_GYP = r"""
const fs = require("fs"), path = require("path");
fs.appendFileSync(process.env.FAKE_LOG, `node-gyp ${process.argv.slice(2).join(" ")} in ${path.basename(process.cwd())} GYP_DEFINES=${process.env.GYP_DEFINES || ""}\n`);
if (process.env.FAKE_GYP !== "works") { console.error("gyp ERR! build error"); process.exit(1); }
fs.mkdirSync("build/Release", { recursive: true });
fs.writeFileSync("build/Release/better_sqlite3.node", "");
"""

FAKE_PKG = '#!/bin/sh\necho "pkg $*" >> "$FAKE_LOG"\nexit 0\n'


def _exe(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def _mind_tgz(path: Path) -> Path:
    with tarfile.open(path, "w:gz") as tar:
        for rel, content in {
            "package/package.json": json.dumps({"name": "xanima-server", "version": "0.8.0"}).encode(),
            "package/dist/cli.js": b'console.log("xanima-server 0.8.0 (a stand-in)");\n',
        }.items():
            info = tarfile.TarInfo(rel)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
    return path


def _run(tmp_path: Path, *, termux: bool, npm: str, gyp: str = "fails", gyp_installed: bool = True):
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    fakes = tmp_path / "fakes"
    log = tmp_path / "calls.log"
    prefix = tmp_path / "data" / "com.termux" / "files" / "usr"
    npm_root = prefix / "lib" / "node_modules"
    _exe(fakes / "npm", FAKE_NPM)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("XANIMA_", "SHARPWAVE_", "CAELZA_", "XDG_", "GYP_")) and k != "PREFIX"}
    env.update(
        HOME=str(home), PATH=f"{fakes}{os.pathsep}{env['PATH']}", FAKE_LOG=str(log), FAKE_NPM=npm, FAKE_GYP=gyp,
        FAKE_NPM_ROOT=str(npm_root), CAELZA_ARCHIVE=str(_mind_tgz(tmp_path / "caelza-mind-0.9.0.tgz")),
    )
    if termux:
        _exe(fakes / "pkg", FAKE_PKG)
        (prefix / "bin").mkdir(parents=True, exist_ok=True)
        if not (prefix / "bin" / "sh").exists():
            (prefix / "bin" / "sh").symlink_to(shutil.which("sh"))
        if gyp_installed:
            gyp_js = npm_root / "npm" / "node_modules" / "node-gyp" / "bin" / "node-gyp.js"
            gyp_js.parent.mkdir(parents=True, exist_ok=True)
            gyp_js.write_text(FAKE_GYP, encoding="utf-8")
        env["PREFIX"] = str(prefix)
    r = subprocess.run(["sh", str(INSTALL)], capture_output=True, text=True, env=env, cwd=tmp_path, timeout=180)
    calls = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
    mind = home / ".local" / "share" / "caelza" / "mind"
    launcher = (prefix / "bin" if termux else home / ".local" / "bin") / "caelza-mind"
    return r, calls, mind, launcher


@runs_the_script
def test_on_termux_with_npm_12_the_addon_is_allowed_built_and_proved(tmp_path):
    r, calls, mind, launcher = _run(tmp_path, termux=True, npm="12")
    assert r.returncode == 0, r.stdout + r.stderr
    assert json.loads((mind / "package.json").read_text())["allowScripts"] == {"better-sqlite3": True}
    assert (mind / "node_modules" / "better-sqlite3" / "build" / "Release" / "better_sqlite3.node").is_file()
    assert "the native sqlite module loads" in r.stdout and "Next:" in r.stdout
    assert launcher.is_file() and os.access(launcher, os.X_OK)
    # node was there and new enough, so no node package is asked for (nodejs and nodejs-lts replace each other);
    # the libraries node links to are named, so pkg brings an old openssl up to the node that is installed.
    pkg = [c for c in calls if c.startswith("pkg ")]
    assert pkg == ["pkg install -y openssl libicu c-ares libsqlite zlib libc++ python make clang pkg-config jq"], pkg
    assert "gyp-defines-at-install: android_ndk_path=''" in calls, "Termux has no NDK: node-gyp is told so before npm builds"
    assert not any(c.startswith("node-gyp") for c in calls), "npm built it; nothing is built twice"


@runs_the_script
def test_on_termux_when_npm_leaves_no_addon_node_gyp_builds_it(tmp_path):
    r, calls, mind, launcher = _run(tmp_path, termux=True, npm="never", gyp="works")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "was not built by npm; building it with node-gyp" in r.stdout
    assert "node-gyp rebuild --release in better-sqlite3 GYP_DEFINES=android_ndk_path=''" in calls
    assert "the native sqlite module loads" in r.stdout and launcher.is_file()


@runs_the_script
@pytest.mark.parametrize("gyp_installed", [True, False])
def test_an_addon_that_does_not_load_is_an_error_in_plain_words_not_a_success(tmp_path, gyp_installed):
    r, calls, mind, launcher = _run(tmp_path, termux=True, npm="never", gyp="fails", gyp_installed=gyp_installed)
    assert r.returncode != 0, "the phone's case: npm said added 132 packages and the Mind could not start"
    assert "its database module (better-sqlite3) does not load, so the Mind cannot start" in r.stderr
    assert "Could not locate the bindings file" in r.stderr, "the module's own words are shown"
    assert "pkg upgrade && pkg install clang make python pkg-config" in r.stderr
    assert "Next:" not in r.stdout and "the native sqlite module loads" not in r.stdout
    assert not launcher.exists(), "no launcher for a Mind that cannot start"
    assert not (tmp_path / "home" / ".xanima").exists(), "and nothing under ~/.xanima"
    if gyp_installed:
        assert "gyp ERR! build error" in r.stderr and any(c.startswith("node-gyp rebuild --release") for c in calls)
    else:
        assert "no node-gyp found beside npm" in r.stdout


@runs_the_script
def test_on_a_hub_an_install_made_before_npm_12_gets_the_line_and_keeps_its_own(tmp_path):
    mind = tmp_path / "home" / ".local" / "share" / "caelza" / "mind"
    mind.mkdir(parents=True)
    (mind / "package.json").write_text(json.dumps({"name": "caelza-mind", "private": True, "allowScripts": {"esbuild": False}, "note": "mine"}))
    r, calls, mind, launcher = _run(tmp_path, termux=False, npm="12")
    assert r.returncode == 0, r.stdout + r.stderr
    pkg = json.loads((mind / "package.json").read_text())
    assert pkg["allowScripts"] == {"esbuild": False, "better-sqlite3": True} and pkg["note"] == "mine"
    assert "the native sqlite module loads" in r.stdout and launcher.is_file()
    assert not any(c.startswith(("pkg ", "node-gyp")) for c in calls), "a hub has no pkg and is not built by hand"
    assert "gyp-defines-at-install: " in calls, "and GYP_DEFINES is Termux's business only"
    # Without the line, the same npm leaves no addon and the hub hears about it too.
    again = tmp_path / "again"
    again.mkdir()
    r, _, _, launcher = _run(again, termux=False, npm="never")
    assert r.returncode != 0 and "does not load, so the Mind cannot start" in r.stderr and not launcher.exists()
    assert "a C++ compiler, make and python" in r.stderr


def test_the_script_says_why_in_its_own_lines():
    for needle in (
        # npm 12's rule, in the one place it is honoured for a project install.
        'pkg.allowScripts = { ...allow, "better-sqlite3": true };',
        '"$NODE" "$work/allow-scripts.cjs" "$MIND_DIR/package.json"',
        # The proof opens a database: requiring the module alone does not load the addon.
        """"$NODE" -e 'const Database = require("better-sqlite3"); new Database(":memory:").close()'""",
        '"$NODE" "$gyp" rebuild --release',
        "GYP_DEFINES=\"${GYP_DEFINES:+$GYP_DEFINES }android_ndk_path=''\"",
        'node_new_enough || node_pkg="nodejs-lts"',
        "pkg install -y $node_pkg openssl libicu c-ares libsqlite zlib libc++ python make clang pkg-config jq",
        "command -v npm >/dev/null 2>&1 || pkg install -y npm",
        "pkg upgrade -y",
    ):
        assert needle in TEXT, needle
    assert "--build-from-source" not in TEXT, "npm 12 refuses flags it does not know"
    assert "--allow-scripts" not in TEXT, "npm 12 refuses the flag for a project install; package.json is the place"
    proof = TEXT.index("addon_loads() {")
    assert TEXT.index("npm install --omit=dev") < proof < TEXT.index('cat > "$BIN_DIR/caelza-mind" <<EOF'), "proved after npm, before the launcher"
    assert proof < TEXT.index('cat > "$work/inner-life.cjs"'), "and before anything is written under ~/.xanima"
    # The suite that runs the script needs node >= 22 on the runner.
    body = CI[CI.index("\n  body:\n"):CI.index("\n  brand:\n")]
    assert "actions/setup-node@v4" in body and 'node-version: "24"' in body
