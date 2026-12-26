// Caelza Mind on Android: `sqlite-vec` without its per-platform npm packages.
//
// The real package finds `vec0` in an optional dependency named for the platform
// (sqlite-vec-linux-arm64 and so on); there is none for Android. The phone bundle
// (mind/android/pack.sh) builds vec0.so with the NDK and puts it beside this file.
// CAELZA_VEC0 names another copy (the tests use the desktop one). With no file
// this throws, which xanima-server treats as "no vector index": it keeps working
// on full-text recall.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

function suffix() {
  if (process.platform === "win32") return "dll";
  if (process.platform === "darwin") return "dylib";
  return "so";
}

export function getLoadablePath() {
  const given = process.env.CAELZA_VEC0;
  if (given) {
    if (!existsSync(given)) throw new Error(`CAELZA_VEC0 names no file: ${given}`);
    return given;
  }
  const beside = join(HERE, `vec0.${suffix()}`);
  if (!existsSync(beside)) throw new Error(`no vec0.${suffix()} beside the sqlite-vec shim (${HERE})`);
  return beside;
}

export function load(db) {
  db.loadExtension(getLoadablePath());
}

export default { getLoadablePath, load };
