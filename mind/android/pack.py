#!/usr/bin/env python3
"""Caelza Mind for the Android app: pack a Mind that runs with nothing installed.

    python3 mind/android/pack.py --mind dist/mind/caelza-mind-0.8.15.tgz --version 0.8.15 --out dist/mind
    python3 mind/android/pack.py ... --vec0 build/vec0.so      # with the vector index (mind/android/build_vec0.sh)
    python3 mind/android/pack.py ... --debs ~/debs             # from .deb files you already have; no network

Writes <out>/caelza-mind-android-arm64-<version>.tar.gz and its .sha256. The name
ends in the version on purpose: the app and the guard find the Runtime as the
asset ending in -aarch64-linux-android.tar.gz, and this one must never be taken
for it. Inside:

    bin/node                                   Node.js for Android arm64 (Termux's nodejs-lts build)
    lib/*.so                                   the shared libraries that node needs and Android does not have
    etc/cert.pem                               the certificate authorities, for the Mind's outbound https
    etc/openssl.cnf                            an OpenSSL configuration that sets nothing (OPENSSL_CONF names it)
    mind/node_modules/xanima-server/           the Mind, from caelza-mind-<version>.tgz (mind/pack.sh)
    mind/node_modules/better-sqlite3/          mind/android/shim: the same API over node:sqlite, no native addon
    mind/node_modules/sqlite-vec/              mind/android/shim, with vec0.so beside it when --vec0 is given
    licenses/<package>/                        what each Termux package ships as its copyright
    MANIFEST.json                              what is inside: versions, sums, page alignment

The app unpacks it under its files dir and runs
`<root>/bin/node <root>/mind/node_modules/xanima-server/dist/cli.js serve` with the
environment in BUNDLE_ENV below (LD_LIBRARY_PATH, OPENSSL_CONF and the rest)
(android/.../mind/MindRuntime.kt). Nothing is compiled or downloaded on the phone
after that: no npm, no Termux.

Where Node comes from: nodejs.org builds none for Android. Termux builds and
tests one for every LTS release (packages/nodejs-lts in termux-packages, about
thirty patches). Its binary looks for its libraries in Termux's prefix, but only
after LD_LIBRARY_PATH, so the same file runs from any directory when the
libraries travel with it. This script takes the packages from Termux's apt
repository, checks each .deb against the sha256 the repository's index gives
for it, and copies out the binary and the closure of its shared libraries.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import lzma
import os
import re
import shutil
import struct
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = "https://packages.termux.dev/apt/termux-main"
ARCH = "aarch64"
TARGET = "aarch64-linux-android"
ASSET_PREFIX = "caelza-mind-android-arm64-"
PREFIX = "data/data/com.termux/files/usr"
# nodejs-lts and what it depends on (TERMUX_PKG_DEPENDS in its build.sh); the walk below adds what those need.
ROOT_PACKAGE = "nodejs-lts"
# Libraries every Android has; a needed name outside this set must come from a package.
SYSTEM_LIBS = {"libc.so", "libm.so", "libdl.so", "liblog.so", "libandroid.so"}
# Names a library opens at run time instead of linking: OpenSSL is built with zlib-dynamic and asks
# for "libz.so". Without it here the lookup falls through to Termux's prefix (there on a phone that
# has Termux, absent on one that has not), so the copy travels with the rest.
RUNTIME_NAMES = {"libz.so.1": ["libz.so"]}
# What every launcher sets so nothing is looked up in Termux's prefix, which is compiled into this
# Node and its libraries (the app's MindRuntime.environment, smoke.mjs and the workflow set the same;
# tests/test_mind_android.py keeps them so). HOME and TMPDIR are the caller's: node's defaults for
# both are Termux's too. Left alone because nothing in the service reaches them: c-ares' resolv.conf
# and hosts (it falls back when they cannot be read; name lookups go through Android's libc), and
# child_process's default shell (the service spawns without one).
BUNDLE_ENV = {
    "LD_LIBRARY_PATH": "{root}/lib",
    "OPENSSL_CONF": "{root}/etc/openssl.cnf",
    "SSL_CERT_FILE": "{root}/etc/cert.pem",
    "SSL_CERT_DIR": "{root}/etc/certs",
    "OPENSSL_MODULES": "{root}/lib/ossl-modules",
}
OPENSSL_CNF = "# Caelza Mind: an OpenSSL configuration that sets nothing. OPENSSL_CONF names it so the\n# openssl.cnf path compiled into this build (Termux's) is never opened.\n"
# Android 15 and later may run a 16 KB page kernel: every loadable segment has to be aligned to it.
PAGE_16K = 0x4000
USER_AGENT = "caelza-mind-pack"


def say(msg: str) -> None:
    print(f"[caelza-mind-android] {msg}", flush=True)


def die(msg: str) -> "None":
    print(f"[caelza-mind-android] error: {msg}", file=sys.stderr)
    raise SystemExit(1)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=300) as r:  # noqa: S310 (https only, fixed host)
        return r.read()


# --- the apt index -----------------------------------------------------------------------


def parse_packages(text: str) -> dict[str, dict[str, str]]:
    """The apt `Packages` index as {name: fields}."""
    out: dict[str, dict[str, str]] = {}
    for stanza in re.split(r"\n\s*\n", text.strip()):
        fields: dict[str, str] = {}
        key = None
        for line in stanza.splitlines():
            if line[:1] in (" ", "\t") and key:
                fields[key] += "\n" + line.strip()
            elif ":" in line:
                key, _, value = line.partition(":")
                fields[key] = value.strip()
        if "Package" in fields:
            out[fields["Package"]] = fields
    return out


def depends(fields: dict[str, str]) -> list[str]:
    """The package names in a Depends line: the first alternative, the version constraint dropped."""
    names = []
    for part in (fields.get("Depends") or "").split(","):
        name = part.split("|")[0].strip().split(" ")[0].split(":")[0]
        if name:
            names.append(name)
    return names


def closure(index: dict[str, dict[str, str]], root: str) -> list[str]:
    seen: list[str] = []
    todo = [root]
    while todo:
        name = todo.pop(0)
        if name in seen:
            continue
        if name not in index:
            die(f"Termux's index has no package {name!r} (needed by {root})")
        seen.append(name)
        todo.extend(depends(index[name]))
    return seen


# --- .deb files ----------------------------------------------------------------------------


def deb_data(deb: bytes) -> tarfile.TarFile:
    """The data archive inside a .deb (an `ar` file: debian-binary, control.tar.*, data.tar.*)."""
    if deb[:8] != b"!<arch>\n":
        die("not a .deb (no ar header)")
    pos = 8
    while pos + 60 <= len(deb):
        header = deb[pos : pos + 60]
        name = header[:16].decode().strip().rstrip("/")
        size = int(header[48:58].decode().strip())
        body = deb[pos + 60 : pos + 60 + size]
        if name.startswith("data.tar"):
            if name.endswith(".xz"):
                body = lzma.decompress(body)
                return tarfile.open(fileobj=io.BytesIO(body), mode="r:")
            if name.endswith(".gz"):
                return tarfile.open(fileobj=io.BytesIO(body), mode="r:gz")
            if name.endswith(".zst"):
                die(f"{name}: zstd .deb members are not handled; Termux packs xz")
            return tarfile.open(fileobj=io.BytesIO(body), mode="r:")
        pos += 60 + size + (size & 1)
    die("the .deb has no data.tar member")
    raise AssertionError


def unpack_deb(deb: bytes, into: Path) -> None:
    """Regular files and symlinks under Termux's prefix, laid out under `into` without the prefix."""
    with deb_data(deb) as tar:
        for member in tar:
            name = member.name.lstrip("./")
            if not name.startswith(PREFIX + "/"):
                continue
            rel = name[len(PREFIX) + 1 :]
            if ".." in Path(rel).parts:
                die(f"unsafe path in a package: {member.name}")
            dest = into / rel
            if member.isdir():
                dest.mkdir(parents=True, exist_ok=True)
            elif member.issym():
                dest.parent.mkdir(parents=True, exist_ok=True)
                # Kept as a note: Windows hosts cannot always make symlinks, and only the target matters here.
                (dest.parent / (dest.name + ".symlink")).write_text(member.linkname, encoding="utf-8")
            elif member.isfile():
                dest.parent.mkdir(parents=True, exist_ok=True)
                src = tar.extractfile(member)
                assert src is not None
                with dest.open("wb") as f:
                    shutil.copyfileobj(src, f)


def resolve(root: Path, rel: str, depth: int = 0) -> Path | None:
    """The file `rel` names under `root`, following the symlink notes unpack_deb left."""
    if depth > 8:
        return None
    path = root / rel
    if path.is_file():
        return path
    note = path.parent / (path.name + ".symlink")
    if note.is_file():
        target = note.read_text(encoding="utf-8").strip()
        if target.startswith("/"):
            marker = "/" + PREFIX + "/"
            if not target.startswith(marker):
                return None
            return resolve(root, target[len(marker) :], depth + 1)
        return resolve(root, os.path.normpath(os.path.join(os.path.dirname(rel), target)).replace("\\", "/"), depth + 1)
    return None


# --- ELF -----------------------------------------------------------------------------------


def elf_info(path: Path) -> dict:
    """What the packer needs from an ELF64 little-endian file: machine, DT_NEEDED, DT_RUNPATH, the smallest PT_LOAD alignment."""
    data = path.read_bytes()
    if data[:4] != b"\x7fELF" or data[4] != 2 or data[5] != 1:
        die(f"{path.name} is not a 64-bit little-endian ELF")
    e_type, e_machine = struct.unpack_from("<HH", data, 16)
    e_phoff = struct.unpack_from("<Q", data, 32)[0]
    e_phentsize, e_phnum = struct.unpack_from("<HH", data, 54)
    loads = []
    dynamic = None
    for i in range(e_phnum):
        off = e_phoff + i * e_phentsize
        p_type, _flags, p_offset, p_vaddr, _paddr, p_filesz, _memsz, p_align = struct.unpack_from("<IIQQQQQQ", data, off)
        if p_type == 1:
            loads.append((p_offset, p_vaddr, p_filesz, p_align))
        elif p_type == 2:
            dynamic = (p_offset, p_filesz)

    def vaddr_to_off(vaddr: int) -> int:
        for p_offset, p_vaddr, p_filesz, _ in loads:
            if p_vaddr <= vaddr < p_vaddr + p_filesz:
                return p_offset + (vaddr - p_vaddr)
        die(f"{path.name}: an address outside every loadable segment")
        raise AssertionError

    needed, runpath, strtab = [], [], None
    entries = []
    if dynamic:
        off, size = dynamic
        for i in range(0, size, 16):
            tag, val = struct.unpack_from("<qQ", data, off + i)
            if tag == 0:
                break
            entries.append((tag, val))
            if tag == 5:
                strtab = vaddr_to_off(val)

    def string(index: int) -> str:
        assert strtab is not None
        end = data.index(b"\0", strtab + index)
        return data[strtab + index : end].decode()

    for tag, val in entries:
        if tag == 1:
            needed.append(string(val))
        elif tag in (15, 29):
            runpath.append(string(val))
    return {
        "type": e_type,
        "machine": e_machine,
        "needed": needed,
        "runpath": runpath,
        "align": min((a for *_rest, a in loads), default=0),
    }


# --- the pack --------------------------------------------------------------------------------


def copy_shims(node_modules: Path, vec0: Path | None) -> None:
    for name in ("better-sqlite3", "sqlite-vec"):
        dest = node_modules / name
        shutil.copytree(HERE / "shim" / name, dest)
    if vec0:
        shutil.copyfile(vec0, node_modules / "sqlite-vec" / "vec0.so")


def unpack_mind(tgz: Path, node_modules: Path) -> str:
    """The Mind's npm tarball (`package/…`) as node_modules/xanima-server; its version."""
    dest = node_modules / "xanima-server"
    dest.mkdir(parents=True)
    with tarfile.open(tgz, "r:gz") as tar:
        names = tar.getnames()
        if "package/dist/cli.js" not in names:
            die(f"{tgz.name} is not a caelza-mind tarball (no package/dist/cli.js inside)")
        for member in tar:
            if not member.name.startswith("package/") or not (member.isfile() or member.isdir()):
                continue
            rel = member.name[len("package/") :]
            if not rel or ".." in Path(rel).parts:
                continue
            target = dest / rel
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            src = tar.extractfile(member)
            assert src is not None
            with target.open("wb") as f:
                shutil.copyfileobj(src, f)
    return json.loads((dest / "package.json").read_text(encoding="utf-8"))["version"]


def write_tar(root: Path, out: Path) -> None:
    """A reproducible tar.gz of `root`: sorted, no owner, fixed time, the binaries executable."""
    executable = {"bin/node"}
    with tarfile.open(out, "w:gz", format=tarfile.GNU_FORMAT, compresslevel=9) as tar:
        for path in sorted(root.rglob("*")):
            rel = path.relative_to(root).as_posix()
            info = tar.gettarinfo(str(path), arcname=rel)
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            info.mtime = 0
            if info.isdir():
                info.mode = 0o755
                tar.addfile(info)
            elif info.isfile():
                info.mode = 0o755 if rel in executable or rel.endswith(".so") or ".so." in rel else 0o644
                with path.open("rb") as f:
                    tar.addfile(info, f)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--mind", required=True, type=Path, help="caelza-mind-<version>.tgz from mind/pack.sh or a release")
    ap.add_argument("--version", required=True, help="the Caelza version the asset is named for")
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--vec0", type=Path, help="vec0.so built for android-arm64 (mind/android/build_vec0.sh)")
    ap.add_argument("--debs", type=Path, help="a directory of .deb files to use (and fill) instead of downloading every time")
    ap.add_argument("--repo", default=REPO, help="the Termux apt repository")
    ap.add_argument("--allow-4k", action="store_true", help="do not fail when a binary is aligned to 4 KB pages only")
    args = ap.parse_args(argv)
    if not re.fullmatch(r"[0-9A-Za-z.+_-]+", args.version):
        die("--version must be one word")
    if not args.mind.is_file():
        die(f"no such file: {args.mind}")
    if args.vec0 and not args.vec0.is_file():
        die(f"no such file: {args.vec0}")
    args.out.mkdir(parents=True, exist_ok=True)

    say(f"reading Termux's index ({args.repo})")
    index = parse_packages(fetch(f"{args.repo}/dists/stable/main/binary-{ARCH}/Packages").decode("utf-8", "replace"))
    packages = closure(index, ROOT_PACKAGE)
    say("packages: " + ", ".join(f"{p} {index[p]['Version']}" for p in packages))

    with tempfile.TemporaryDirectory(prefix="caelza-mind-android-") as tmp:
        work = Path(tmp)
        usr = work / "usr"
        sources = []
        for name in packages:
            fields = index[name]
            filename, want = fields["Filename"], fields["SHA256"]
            # (a version with an epoch has a colon in its file name, which Windows cannot keep)
            cached = args.debs / Path(filename).name.replace(":", "_") if args.debs else None
            if cached and cached.is_file() and sha256_file(cached) == want:
                deb = cached.read_bytes()
            else:
                say(f"downloading {Path(filename).name}")
                deb = fetch(f"{args.repo}/{filename}")
                if cached:
                    cached.parent.mkdir(parents=True, exist_ok=True)
                    cached.write_bytes(deb)
            got = hashlib.sha256(deb).hexdigest()
            if got != want:
                die(f"checksum mismatch for {filename}: the index says {want}, got {got}")
            unpack_deb(deb, usr)
            sources.append({"package": name, "version": fields["Version"], "deb": Path(filename).name, "sha256": want})

        root = work / "root"
        (root / "bin").mkdir(parents=True)
        (root / "lib").mkdir()
        node = resolve(usr, "bin/node")
        if node is None:
            die("nodejs-lts unpacked no bin/node")
        shutil.copyfile(node, root / "bin" / "node")

        # The closure of node's shared libraries: each needed name is a system library or a file a package brought.
        elf = {"bin/node": elf_info(root / "bin" / "node")}
        if elf["bin/node"]["machine"] != 183:
            die("bin/node is not an aarch64 binary")
        todo = list(elf["bin/node"]["needed"])
        while todo:
            soname = todo.pop(0)
            if soname in SYSTEM_LIBS or f"lib/{soname}" in elf:
                continue
            found = resolve(usr, f"lib/{soname}")
            if found is None:
                die(f"{soname} is needed and no package brought it; add its package or list it as a system library")
            shutil.copyfile(found, root / "lib" / soname)
            elf[f"lib/{soname}"] = elf_info(root / "lib" / soname)
            todo.extend(elf[f"lib/{soname}"]["needed"])
        for soname, aliases in RUNTIME_NAMES.items():
            for alias in aliases:
                found = resolve(usr, f"lib/{alias}")
                if f"lib/{soname}" in elf and f"lib/{alias}" not in elf and found is not None:
                    shutil.copyfile(found, root / "lib" / alias)
                    elf[f"lib/{alias}"] = elf_info(root / "lib" / alias)
        if args.vec0:
            info = elf_info(args.vec0)
            if info["machine"] != 183:
                die(f"{args.vec0} is not an aarch64 library")
            unknown = [n for n in info["needed"] if n not in SYSTEM_LIBS]
            if unknown:
                die(f"vec0.so needs {', '.join(unknown)}; build it against the system libraries only")
            elf["mind/node_modules/sqlite-vec/vec0.so"] = info
        small = sorted(rel for rel, info in elf.items() if info["align"] < PAGE_16K)
        if small:
            msg = "aligned to less than 16 KB pages (will not load on a 16 KB Android 15+ device): " + ", ".join(small)
            if not args.allow_4k:
                die(msg + " (--allow-4k packs it anyway)")
            say("warning: " + msg)

        for name in packages:
            doc = usr / "share" / "doc" / name
            if doc.is_dir():
                dest = root / "licenses" / name
                dest.mkdir(parents=True)
                for f in doc.iterdir():
                    if f.is_file() and not f.name.endswith(".symlink"):
                        shutil.copyfile(f, dest / f.name)

        # The certificate authorities Termux ships (Mozilla's list): node's OpenSSL looks for them in
        # Termux's prefix, so the app names this file in SSL_CERT_FILE for the Mind's outbound https.
        cert = resolve(usr, "etc/tls/cert.pem")
        (root / "etc" / "certs").mkdir(parents=True)
        if cert is not None:
            shutil.copyfile(cert, root / "etc" / "cert.pem")
        # Termux's OpenSSL has Termux's own openssl.cnf path compiled in. On a phone that has Termux
        # installed that file exists but belongs to another app, and node stops at startup with
        # "OpenSSL configuration error ... Permission denied" (seen on a REVVL, Android 16). Every
        # launcher names this file in OPENSSL_CONF instead; it sets nothing.
        (root / "etc" / "openssl.cnf").write_text(OPENSSL_CNF, encoding="utf-8", newline="\n")

        node_modules = root / "mind" / "node_modules"
        node_modules.mkdir(parents=True)
        service_version = unpack_mind(args.mind, node_modules)
        copy_shims(node_modules, args.vec0)
        (root / "mind" / "package.json").write_text(
            '{\n  "name": "caelza-mind",\n  "private": true,\n  "description": "the Caelza Mind for the Android app: xanima-server, packed by mind/android/pack.py"\n}\n',
            encoding="utf-8",
        )

        node_version = next(s["version"] for s in sources if s["package"] == ROOT_PACKAGE)
        manifest = {
            "caelza": args.version,
            "target": TARGET,
            "service": "xanima-server",
            "service_version": service_version,
            "mind_tgz_sha256": sha256_file(args.mind),
            "node": node_version,
            "node_from": f"{args.repo} ({ROOT_PACKAGE})",
            "sqlite": "node:sqlite through mind/android/shim/better-sqlite3",
            "vec0": bool(args.vec0),
            "packages": sources,
            "libraries": sorted(rel for rel in elf if rel.startswith("lib/")),
            "min_page_align": min(info["align"] for info in elf.values()),
            "ca_bundle": cert is not None,
            "env": {name: value.replace("{root}", "<root>") for name, value in BUNDLE_ENV.items()},
            "run": "<env> HOME=<a dir> TMPDIR=<a dir> <root>/bin/node <root>/mind/node_modules/xanima-server/dist/cli.js serve",
        }
        (root / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

        name = f"{ASSET_PREFIX}{args.version}.tar.gz"
        out = args.out / name
        write_tar(root, out)
        digest = sha256_file(out)
        (args.out / f"{name}.sha256").write_text(f"{digest}  {name}\n", encoding="utf-8", newline="\n")
        unpacked = sum(p.stat().st_size for p in root.rglob("*") if p.is_file())
        say(
            f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB, {unpacked / 1e6:.1f} MB unpacked): "
            f"node {node_version}, xanima-server {service_version}, {len(manifest['libraries'])} libraries, "
            f"vec0 {'yes' if args.vec0 else 'no'}, page alignment {manifest['min_page_align']:#x}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
