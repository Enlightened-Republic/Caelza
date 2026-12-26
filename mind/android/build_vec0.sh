#!/usr/bin/env bash
# Caelza Mind for the Android app: build sqlite-vec's vec0.so for Android arm64.
#
#   ./mind/android/build_vec0.sh <out/vec0.so>
#
# sqlite-vec publishes a loadable build for Android, but it is linked for 4 KB
# pages and will not load on an Android 15+ device that runs 16 KB pages. This
# builds the same source (the release's amalgamation, checked against the
# sha256 below) with the NDK and 16 KB alignment. The headers come from
# SQLite's own amalgamation; an extension built against an older header loads
# into a newer SQLite, which is the case with the one Node carries.
#
# Needs the Android NDK: ANDROID_NDK_HOME, or ANDROID_NDK_LATEST_HOME as GitHub's
# runners set it. mind/android/pack.py takes the result with --vec0.
set -euo pipefail

SQLITE_VEC_VERSION="0.1.9"
SQLITE_VEC_SHA256="3acd67cb4aff080c7050926fd3cf8227905fe5b7ee3829d8ee5024ab1283cf61"   # sqlite-vec-0.1.9-amalgamation.tar.gz
SQLITE_ZIP="sqlite-amalgamation-3500400"
SQLITE_ZIP_URL="https://www.sqlite.org/2025/$SQLITE_ZIP.zip"
SQLITE_ZIP_SHA256="1d3049dd0f830a025a53105fc79fd2ab9431aea99e137809d064d8ee8356b032"
# The app's minSdk (android/app/build.gradle.kts).
API=28

say() { printf '\033[1;36m[caelza-mind-android]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[caelza-mind-android] error:\033[0m %s\n' "$*" >&2; exit 1; }

out="${1:-}"
[ -n "$out" ] || die "usage: build_vec0.sh <out/vec0.so>"
ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK:-}}}"
[ -n "$ndk" ] && [ -d "$ndk" ] || die "the Android NDK is required: set ANDROID_NDK_HOME"
host="$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64"
cc="$ndk/toolchains/llvm/prebuilt/$host/bin/aarch64-linux-android$API-clang"
[ -x "$cc" ] || die "no compiler at $cc"
for tool in curl tar unzip sha256sum; do command -v "$tool" >/dev/null 2>&1 || die "$tool is required"; done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
say "fetching sqlite-vec $SQLITE_VEC_VERSION and SQLite's headers"
curl -fsSL -o "$work/vec.tar.gz" "https://github.com/asg017/sqlite-vec/releases/download/v$SQLITE_VEC_VERSION/sqlite-vec-$SQLITE_VEC_VERSION-amalgamation.tar.gz"
echo "$SQLITE_VEC_SHA256  $work/vec.tar.gz" | sha256sum -c - >/dev/null || die "checksum mismatch for the sqlite-vec amalgamation"
curl -fsSL -o "$work/sqlite.zip" "$SQLITE_ZIP_URL"
echo "$SQLITE_ZIP_SHA256  $work/sqlite.zip" | sha256sum -c - >/dev/null || die "checksum mismatch for $SQLITE_ZIP.zip"
tar -xzf "$work/vec.tar.gz" -C "$work"
unzip -q "$work/sqlite.zip" "$SQLITE_ZIP/sqlite3.h" "$SQLITE_ZIP/sqlite3ext.h" -d "$work"

mkdir -p "$(dirname "$out")"
say "compiling vec0.so (android-arm64, API $API, 16 KB pages)"
"$cc" -O3 -fPIC -shared -DSQLITE_VEC_ENABLE_NEON \
  -Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384 \
  -I"$work/$SQLITE_ZIP" "$work/sqlite-vec.c" -lm -o "$out"
say "wrote $out ($(wc -c < "$out") bytes)"
