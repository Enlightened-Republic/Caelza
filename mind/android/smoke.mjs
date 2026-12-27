#!/usr/bin/env node
// Caelza Mind: a smoke test of an unpacked Mind, run by the Node that will serve it.
//
//   node mind/android/smoke.mjs --cli <.../node_modules/xanima-server/dist/cli.js> [--port N] [--require-vec]
//
// On Android start it with the bundle's environment (android/README.md has the line): at least
// LD_LIBRARY_PATH=<root>/lib and OPENSSL_CONF=<root>/etc/openssl.cnf.
//
// It makes a fresh home in a temp dir, mints a token the way the installers do,
// starts `serve`, waits for /health and then makes the calls the Runtime's
// `xanima` memory backend makes (runtime/overlay/crates/caelza-memory/src/xanima.rs):
// brain_write, brain_episode_append, brain_query, brain_stats, brain_turn_context.
// Then it stops the service, starts it again on the same files and recalls what
// it wrote, so the test covers a restart. Exit 0 when every step held.
//
// The phone bundle's CI job runs this under Android's linker; it also runs on a
// PC against the same files (tests/test_mind_android.py), which is how the
// node:sqlite shim is checked before a phone ever sees it.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const cli = arg("--cli");
/** A port nothing holds right now (the real service's 18790 may be in use on this machine). */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const port = Number(arg("--port", "0")) || (await freePort());
const requireVec = process.argv.includes("--require-vec");
if (!cli) {
  console.error("usage: smoke.mjs --cli <dist/cli.js> [--port N] [--require-vec]");
  process.exit(2);
}

const home = mkdtempSync(join(tmpdir(), "caelza-mind-smoke-"));
// The service finds its files under the home it is given; nothing of the caller's is touched.
const env = { ...process.env, XANIMA_HOME_OVERRIDE: home, HOME: home, USERPROFILE: home };
// An Android bundle (mind/android/pack.py): its Node has Termux's paths compiled in, so every child
// is told where the bundle keeps each thing, as the app does (MindRuntime.environment). The
// caller has to do the same for this process: an unreadable Termux openssl.cnf stops node at startup.
const bundle = resolve(cli, "../../../../..");
if (existsSync(join(bundle, "etc", "openssl.cnf")) && existsSync(join(bundle, "bin", "node"))) {
  env.OPENSSL_CONF = join(bundle, "etc", "openssl.cnf");
  env.SSL_CERT_FILE = join(bundle, "etc", "cert.pem");
  env.SSL_CERT_DIR = join(bundle, "etc", "certs");
  env.OPENSSL_MODULES = join(bundle, "lib", "ossl-modules");
  env.TMPDIR = home;
}
delete env.XANIMA_SERVICE_ROOT;
delete env.SHARPWAVE_SERVICE_ROOT;
const base = `http://127.0.0.1:${port}`;
const steps = [];
let service = null;
let serviceLog = "";

function step(name, detail = "") {
  steps.push(name);
  console.log(`ok   ${name}${detail ? `: ${detail}` : ""}`);
}

function fail(message) {
  console.error(`FAIL ${message}`);
  if (serviceLog) console.error(`--- service output ---\n${serviceLog.slice(-4000)}`);
  stop().finally(() => {
    rmSync(home, { recursive: true, force: true });
    process.exit(1);
  });
}

async function healthy() {
  try {
    const r = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

async function start() {
  service = spawn(process.execPath, [cli, "serve", "--port", String(port), "--tailnet-ip", "none", "--no-backup"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  service.stdout.on("data", (d) => (serviceLog += d));
  service.stderr.on("data", (d) => (serviceLog += d));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (service.exitCode !== null) throw new Error(`serve exited ${service.exitCode} before it answered`);
    if (await healthy()) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("serve did not answer on /health within 60 s");
}

async function stop() {
  const proc = service;
  service = null;
  if (!proc || proc.exitCode !== null) return;
  await new Promise((resolve) => {
    proc.once("exit", resolve);
    proc.kill();
    setTimeout(() => proc.kill("SIGKILL"), 5000).unref();
  });
}

function rpcBody(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  // Streamable HTTP may answer as an event stream: the reply is the last data line.
  const data = trimmed.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
  return JSON.parse(data[data.length - 1]);
}

let nextId = 1;
async function call(token, tool, args) {
  const r = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name: tool, arguments: args } }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${tool}: HTTP ${r.status}: ${text.slice(0, 300)}`);
  const payload = rpcBody(text);
  if (payload.error) throw new Error(`${tool}: ${payload.error.message}`);
  const out = (payload.result?.content || []).map((c) => c.text || "").join("\n");
  if (payload.result?.isError) throw new Error(`${tool}: ${out.slice(0, 300)}`);
  return out;
}

function mint(agent, scopes) {
  const r = spawnSync(process.execPath, [cli, "token", "mint", "--agent", agent, "--scopes", scopes, "--json"], {
    env,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`token mint exited ${r.status}: ${(r.stderr || r.stdout).slice(0, 400)}`);
  const token = JSON.parse(r.stdout.slice(r.stdout.indexOf("{"))).token;
  if (!token) throw new Error("token mint answered no token");
  return token;
}

const FACT = "The owner keeps a blue kettle named Marlow on the kitchen shelf";

try {
  const versions = process.versions;
  step("node", `${versions.node} on ${process.platform}/${process.arch}, sqlite ${versions.sqlite || "?"}`);

  const token = mint("main", "read,write");
  step("token mint");

  await start();
  step("serve answers /health");

  await call(token, "brain_write", { type: "semantic", label: "smoke_kettle", content: FACT, importance: 0.9 });
  step("brain_write");

  await call(token, "brain_episode_append", {
    session_id: "caelza:smoke",
    role: "user",
    content: "Remember that my kettle is called Marlow.",
    meta: { key: "user_msg_smoke", source: "caelza" },
  });
  step("brain_episode_append");

  const found = await call(token, "brain_query", { query: "kettle Marlow", format: "json", limit: 5 });
  if (!found.includes("Marlow")) throw new Error(`brain_query did not recall the fact: ${found.slice(0, 300)}`);
  step("brain_query recalls the fact");

  const stats = await call(token, "brain_stats", { format: "json" });
  step("brain_stats", stats.replace(/\s+/g, " ").slice(0, 160));

  const context = await call(token, "brain_turn_context", { query: "hello", session_key: "caelza:smoke", owner_turn: true });
  step("brain_turn_context", `${context.length} chars`);

  // The memory mover's writes (the gateway's api_mind_move.rs, XanimaMemory::import_entry): what an agent
  // kept in the Runtime's own store, written with its source and its own time. The canned Mind in the
  // Rust tests takes anything; this is the real service accepting those tags and that meta.
  await call(token, "brain_write", {
    type: "semantic",
    label: "moved_owner_name",
    content: "The owner's cat is called Biscuit",
    importance: 0.7,
    tags: ["moved:device-memory", "category:core", "at:2026-11-03T14:22:05"],
  });
  const movedFact = await call(token, "brain_query", { query: "cat Biscuit", format: "json", limit: 5 });
  if (!movedFact.includes("Biscuit")) throw new Error("a moved memory was not recalled");
  step("a moved memory is written with its tags and recalled");
  const movedTurn = await call(token, "brain_episode_append", {
    session_id: "caelza:main",
    role: "user",
    content: "My cat Biscuit hides under the stairs when it rains.",
    importance: 0.6,
    meta: { key: "user_msg_1700000000", source: "moved:device-memory", moved: true, original_timestamp: "2026-11-03T14:22:05+00:00" },
  });
  if (!movedTurn.startsWith("Appended")) throw new Error(`a moved turn was not appended: ${movedTurn.slice(0, 200)}`);
  step("a moved conversation turn is appended with its meta");
  // A read-only brain (Cael's token carries read alone): the mover reads this refusal and leaves it be.
  const reader = mint("cael", "read");
  let refusal = "";
  try {
    await call(reader, "brain_write", { type: "semantic", label: "docs/faq#1", content: "the manual", tags: ["moved:device-memory"] });
  } catch (err) {
    refusal = err instanceof Error ? err.message : String(err);
  }
  if (!/forbidden/i.test(refusal)) throw new Error(`a read-only token was not refused as the mover expects: ${refusal || "it was accepted"}`);
  step("a read-only brain refuses the mover's write");
  // Whether a key may write, asked without writing (the gateway's can_write): an episode with no
  // content. A reader is refused as forbidden; a writer is told the content is empty.
  const emptyTurn = { session_id: "caelza:probe", role: "user", content: "" };
  const asked = async (key) => {
    try {
      return await call(key, "brain_episode_append", emptyTurn);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };
  const readerSaid = await asked(reader);
  const writerSaid = await asked(token);
  if (!/forbidden/i.test(readerSaid)) throw new Error(`the write probe was not refused for a reader: ${readerSaid}`);
  if (/forbidden/i.test(writerSaid) || !/Invalid arguments|non-empty/i.test(writerSaid)) throw new Error(`the write probe did not tell a writer apart: ${writerSaid}`);
  step("a key that may write is told from one that only reads, without writing");

  // Whose Mind this is. Another Mind on the same device (one in Termux, another app's) has its own
  // keys: a key minted in another home is refused here with 401, which is how the app and the
  // gateway tell a foreign listener on the port from their own before switching anything to it.
  const elsewhere = mkdtempSync(join(tmpdir(), "caelza-mind-other-"));
  const minted = spawnSync(process.execPath, [cli, "token", "mint", "--agent", "main", "--scopes", "read,write", "--json"], {
    env: { ...env, XANIMA_HOME_OVERRIDE: elsewhere, HOME: elsewhere, USERPROFILE: elsewhere },
    encoding: "utf8",
  });
  const foreignKey = JSON.parse(minted.stdout.slice(minted.stdout.indexOf("{"))).token;
  rmSync(elsewhere, { recursive: true, force: true });
  const statsBody = JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "brain_stats", arguments: { format: "json" } } });
  const knock = (key) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: statsBody,
      signal: AbortSignal.timeout(15_000),
    });
  const stranger = await knock(foreignKey);
  const own = await knock(token);
  if (stranger.status !== 401) throw new Error(`a key from another Mind was answered ${stranger.status}, not 401`);
  if (own.status !== 200) throw new Error(`this Mind's own key was answered ${own.status}`);
  step("a key from another Mind is refused (401) and this Mind's own is accepted");

  // Whether the vector index loaded: the service logs when vec0 is missing; ask SQLite itself through a second handle.
  const probe = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { createRequire } from "node:module";
       import { pathToFileURL } from "node:url";
       const require = createRequire(pathToFileURL(process.argv[1]));
       const vec = await import(pathToFileURL(require.resolve("sqlite-vec")));
       const { default: Database } = await import(pathToFileURL(require.resolve("better-sqlite3")));
       const db = new Database(":memory:");
       vec.load(db);
       console.log(db.prepare("select vec_version() as v").get().v);`,
      cli,
    ],
    { env, encoding: "utf8" },
  );
  if (probe.status === 0) step("vec0 loads", probe.stdout.trim());
  else if (requireVec) throw new Error(`vec0 did not load: ${(probe.stderr || probe.stdout).trim().split("\n").pop()}`);
  else console.log(`note vec0 did not load (full-text recall only): ${(probe.stderr || "").trim().split("\n").pop()}`);

  await stop();
  await start();
  const again = await call(token, "brain_query", { query: "kettle Marlow", format: "json", limit: 5 });
  if (!again.includes("Marlow")) throw new Error("the fact did not survive a restart");
  step("the fact survives a restart");

  await stop();
  if (/ExperimentalWarning: SQLite/.test(serviceLog)) console.log("note node:sqlite is still marked experimental in this Node");
  rmSync(home, { recursive: true, force: true });
  console.log(`\n${steps.length} steps held`);
  process.exit(0);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
