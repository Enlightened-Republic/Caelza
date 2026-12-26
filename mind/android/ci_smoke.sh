#!/system/bin/sh
# Caelza Mind for the Android app: run an unpacked bundle the way the app does, on a system
# that has Termux installed but where Termux's files cannot be read.
#
#   sh ci_smoke.sh <bundle root> <a writable dir>
#
# mind-android.yml runs this inside Termux's Android image as a user that is not root, after
# root made <Termux prefix>/etc/tls (and the openssl.cnf in it) unreadable. That is a phone
# with Termux installed, seen from the Caelza app's own uid: Termux's openssl.cnf path is
# compiled into this Node, the file is there, and it cannot be opened. On a REVVL (Android 16)
# that stopped node at startup with "OpenSSL configuration error ... Permission denied".
#
# The environment below is BUNDLE_ENV in pack.py and MindRuntime.environment in the app
# (tests/test_mind_android.py keeps the three the same).
set -eu
R="${1:?the bundle root}"
W="${2:?a writable dir}"
mkdir -p "$W/home"
unset LD_PRELOAD NODE_OPTIONS OPENSSL_CONF 2>/dev/null || true
export HOME="$W/home" TMPDIR="$W/home" NODE_NO_WARNINGS=1
export LD_LIBRARY_PATH="$R/lib"
export SSL_CERT_FILE="$R/etc/cert.pem"
export SSL_CERT_DIR="$R/etc/certs"
export OPENSSL_MODULES="$R/lib/ossl-modules"

echo "== as uid $(id -u); Termux's openssl.cnf: $(ls -ld /data/data/com.termux/files/usr/etc/tls 2>&1)"

# The control: without OPENSSL_CONF this Node must fail the way it did on the phone. If it
# starts, the condition was not reproduced and the rest of this script proves nothing.
if out="$("$R/bin/node" -e 1 2>&1)"; then
  echo "error: node started without OPENSSL_CONF; Termux's openssl.cnf was readable or absent, so the phone's condition is not reproduced"
  exit 1
fi
case "$out" in
  *openssl.cnf*) echo "== control ok: without OPENSSL_CONF node stops on Termux's openssl.cnf:"; echo "$out" | head -3 ;;
  *) echo "error: node failed without OPENSSL_CONF, but not on openssl.cnf:"; echo "$out"; exit 1 ;;
esac

export OPENSSL_CONF="$R/etc/openssl.cnf"

"$R/bin/node" -e '
  const maps = require("fs").readFileSync("/proc/self/maps", "utf8");
  const files = [...new Set(maps.split("\n").map((l) => l.trim().split(/\s+/)[5]).filter((f) => f && f.startsWith("/")))];
  console.log(files.join("\n"));
  // Termux keeps the image s Android system (linker64, libc) under <prefix>/opt/aosp; nothing else may come from Termux.
  const termux = files.filter((f) => f.includes("com.termux") && !f.includes("/opt/aosp/"));
  if (termux.length) { console.error("loaded from Termux: " + termux.join(", ")); process.exit(1); }
  console.log("node " + process.version + " " + process.platform + "/" + process.arch + ", nothing loaded from Termux");
  // An https request needs the certificate store and OpenSSL to initialise fully; no network is used.
  require("tls").createSecureContext();
  require("crypto").createHash("sha256").update("x").digest("hex");
  console.log("os.tmpdir " + require("os").tmpdir() + ", homedir " + require("os").homedir());
  for (const p of [require("os").tmpdir(), require("os").homedir()]) if (p.includes("com.termux")) { console.error("a default points into Termux: " + p); process.exit(1); }
'

"$R/bin/node" "$R/smoke.mjs" --cli "$R/mind/node_modules/xanima-server/dist/cli.js" --require-vec
