// Caelza: Connections, every key in one spot (the pure part; lib/connections.ts
// does the reads and writes, pages/Connections.tsx shows the cards).
//
// One card per service: what it does for your agent in plain words, where to
// get a key, a paste box, Save, Test ("✓ working" or a plain error) and
// Remove. A key goes into the Runtime's own secret store (encrypted at rest,
// the same config the Connect page and Set up write) and never comes back:
// the Runtime only says that a secret is set, and so does this page. No
// characters of a saved key are ever shown, not even the last four.
//
// Adding a service later is one entry in CONNECTIONS plus its save / test /
// remove in lib/connections.ts.
//
// `node --experimental-strip-types --test connections.logic.test.ts` runs the
// tests, so this file stays plain TypeScript with no imports.

export type ConnectionId = "brain" | "maton" | "elevenlabs";

export interface Connection {
  id: ConnectionId;
  title: string;
  /** What it does for your agent, in plain words. */
  what: string;
  /** Where a key comes from (the brain card's link follows the chosen company). */
  keyUrl: string;
  keyLink: string;
  /** Cael's instant help for this card: no model call, words written here. */
  cael: string;
}

export const CONNECTIONS: ReadonlyArray<Connection> = [
  {
    id: "brain",
    title: "Your agent's brain",
    what: "A key from an AI company gives your agent a bigger, faster brain in the cloud. Without one it thinks right here on your device, for free.",
    keyUrl: "https://openrouter.ai/settings/keys",
    keyLink: "Get a key",
    cael:
      "This is the brain your agent thinks with. Pick the company you have a key for, paste the key and tap **Save**, then **Test** to be sure it works. " +
      "Your agent keeps its name, memory and diary; only how it thinks changes. Tap **Remove** and it goes back to thinking on your device.",
  },
  {
    id: "maton",
    title: "Your apps (Maton)",
    what: "Lets your agent use your apps: Gmail, Calendar, Drive, Notion, Slack and about a hundred more, through one free Maton account.",
    keyUrl: "https://maton.ai",
    keyLink: "Get a Maton key",
    cael:
      "Maton is a go-between for your apps. Make a free account at maton.ai, connect the apps you want there, then copy your Maton key and paste it here. " +
      "Your agent asks you first before it sends or changes anything.",
  },
  {
    id: "elevenlabs",
    title: "Voice (ElevenLabs)",
    what: "Gives your agent a voice that sounds like a person, on every device. Turn on the speaker in a chat to hear it.",
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
    keyLink: "Get an ElevenLabs key",
    cael:
      "ElevenLabs makes lifelike voices. Paste your ElevenLabs key here and your agent can pick a voice of its own; you can choose one yourself on the **Looks** page.",
  },
];

export function connectionById(id: string): Connection | null {
  return CONNECTIONS.find((c) => c.id === id) ?? null;
}

/** A pasted key is one long word: whitespace inside it or a short paste is a mispaste. */
export function pasteOk(key: string): boolean {
  const k = key.trim().replace(/^bearer\s+/i, "");
  return k.length >= 8 && !/\s/.test(k);
}

/** What the card says about the saved key: only whether one is set, never any of it. */
export function keyStatus(isSet: boolean | null): string {
  if (isSet === null) return "Checking…";
  return isSet ? "A key is saved." : "No key yet.";
}

/** What the paste box says while a key sits in it: that something went in, never what. */
export function pastedLine(key: string): string | null {
  return key.trim() === "" ? null : "Key pasted. Tap Save to keep it.";
}

export type TestState =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "ok" }
  | { kind: "error"; message: string };

/** The line under Test. */
export function testLine(state: TestState): string | null {
  switch (state.kind) {
    case "idle":
      return null;
    case "testing":
      return "Testing…";
    case "ok":
      return "✓ working";
    case "error":
      return state.message;
  }
}

/** Test is there once a key is saved, and not while one is running. */
export function canTest(isSet: boolean | null, state: TestState): boolean {
  return isSet === true && state.kind !== "testing";
}

/**
 * Anything that looks like a secret taken out of a message before it is shown:
 * the key itself (if a caller still has it) and long key-like words.
 */
export function scrub(message: string, key?: string): string {
  let m = message;
  const k = (key ?? "").trim();
  if (k.length >= 4) m = m.split(k).join("[key]");
  m = m.replace(/\b(?:sk|pk|rk|key|xai|gsk|nvapi|AIza)[-_A-Za-z0-9]{12,}\b/g, "[key]");
  m = m.replace(/\bBearer\s+\S+/gi, "Bearer [key]");
  m = m.replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[key]");
  return m;
}

/** A failed test in plain words, from the HTTP status (null: no answer at all) and whatever came back. */
export function plainError(status: number | null, message: string, key?: string): string {
  if (status === null) return "Couldn't reach it. Check your internet and try again.";
  if (status === 401 || status === 403) return "That key was turned down. Check you copied all of it, or make a new one.";
  if (status === 402) return "That account is out of credit. Add some on the company's site, then test again.";
  if (status === 404) return "Nothing is saved here yet. Paste a key and tap Save first.";
  if (status === 429) return "It's busy or out of credit right now. Try again in a minute.";
  if (status >= 500) return "Their side had a problem. Try again in a minute.";
  // The Runtime wraps a provider's refusal in its own 4xx: read the provider's words.
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|invalid[^.]{0,30}key|incorrect[^.]{0,30}key|authentication/i.test(message)) return plainError(401, "");
  if (/\b402\b|insufficient|credit|quota|billing/i.test(message)) return plainError(402, "");
  if (/\b429\b|rate.?limit|too many requests/i.test(message)) return plainError(429, "");
  const said = scrub(message, key).trim().slice(0, 160);
  return said ? `It didn't work: ${said}` : "It didn't work. Try again, or make a new key.";
}

/** A status from an error the api helper threw (`API 401: …`), null when there is none. */
export function statusOf(error: unknown): number | null {
  const text = error instanceof Error ? error.message : String(error ?? "");
  const m = /\b(?:API|HTTP)\s*(\d{3})\b/.exec(text);
  return m ? Number(m[1]) : null;
}

/** Every provider in the config as `<kind>.<alias>`, from `providers.models` list paths. */
export function providerRefs(paths: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  for (const p of paths) {
    const m = /^providers\.models\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\./.exec(p);
    if (!m) continue;
    const ref = `${m[1]}.${m[2]}`;
    if (!out.includes(ref)) out.push(ref);
  }
  return out;
}

const LOCAL_KIND = /^(llamacpp|ollama|lmstudio|local|hailo_ollama)\./i;

/** The local brain to go back to when the key is removed: the first local provider in the config, or null. */
export function localRef(refs: ReadonlyArray<string>): string | null {
  return refs.find((r) => LOCAL_KIND.test(r) && !isCopyRef(r)) ?? null;
}

/** An agent's own copy of a brain (`<kind>.<alias>__<agent>`, ownBrain.logic), not a brain of its own. */
export function isCopyRef(ref: string | null | undefined): boolean {
  return /^[^.]+\.[^.]+?__.+$/.test((ref ?? "").trim()) && !/^[^.]+\.__/.test((ref ?? "").trim());
}

/** Caelza Plus / Pro's provider (plus.logic PLUS_REF; a string here so this file has no imports). Its key is the person's plan, not one of their own keys. */
export const PLUS_PROVIDER = "custom.caelza_plus";

/** Whether a provider is a key brain (not local, not Caelza Free, not Caelza Plus). */
export function isKeyRef(ref: string | null | undefined, freeRef: string): boolean {
  const r = (ref ?? "").trim();
  const base = r.split("__")[0] ?? r;
  return r !== "" && base !== freeRef && base !== PLUS_PROVIDER && !LOCAL_KIND.test(r);
}

/** Every agent in the config, from an `agents` listing (`agents.<name>.…` paths), in the order found. */
export function agentNames(paths: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  for (const p of paths) {
    const m = /^agents\.([A-Za-z0-9_-]+)\./.exec(p);
    if (m && !out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
}

/**
 * Every key brain with a key saved, as `<kind>.<alias>`, from a `providers.models`
 * listing (`populated` is all the Runtime says about a secret). Whichever brain
 * the agent is on right now, these stay saved: switching never removes one.
 */
export function savedKeyRefs(entries: ReadonlyArray<{ path: string; populated?: boolean }>, freeRef: string): string[] {
  const out: string[] = [];
  for (const e of entries) {
    const m = /^providers\.models\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.api_key$/.exec(e.path);
    if (!m || e.populated !== true) continue;
    const ref = `${m[1]}.${m[2]}`;
    // An agent's own copy holds the same key; it isn't another key of the owner's.
    if (isKeyRef(ref, freeRef) && !isCopyRef(ref) && !out.includes(ref)) out.push(ref);
  }
  return out;
}

/** The saved key the brain card's Test and Remove act on: the chosen company's, else the one the agent is on, else the first. */
export function keyRefFor(company: string | null | undefined, saved: ReadonlyArray<string>, current: string | null | undefined): string | null {
  const kind = (company ?? "").trim();
  if (kind !== "") {
    const cur = (current ?? "").trim();
    if (cur.startsWith(`${kind}.`) && saved.includes(cur)) return cur;
    const hit = saved.find((r) => r.startsWith(`${kind}.`));
    if (hit) return hit;
    return null;
  }
  const cur = (current ?? "").trim();
  if (saved.includes(cur)) return cur;
  return saved[0] ?? null;
}

/** The key's own path in the secret store for a provider ref. */
export function keyPath(ref: string): string {
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(ref)) throw new Error(`not a provider: ${JSON.stringify(ref)}`);
  return `providers.models.${ref}.api_key`;
}

/** Maton off for the agent: its bundle out of the agent's list and the bundle gone (the server row goes by name after). */
export function matonRemoveOps(agent: string, bundles: ReadonlyArray<string>): { op: "add" | "remove"; path: string; value?: unknown }[] {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(agent)) throw new Error("not an agent name");
  return [
    { op: "add", path: `/agents/${agent}/mcp_bundles`, value: bundles.filter((b) => b !== "maton") },
    { op: "remove", path: "/mcp_bundles/maton" },
  ];
}

/** Maton works when the agent has at least one of its tools (`maton__…`). */
export function matonTools(names: ReadonlyArray<string>): number {
  return names.filter((n) => n.startsWith("maton__")).length;
}