// Caelza: Telegram in Connections (the pure part; lib/telegram.ts does the
// reads and writes, pages/connections/TelegramCard.tsx shows the card).
//
// Talking to your agent from Telegram takes three things in the Runtime's
// config, and the card writes all three so nobody needs a terminal or a
// numeric id:
//   [channels.telegram.<alias>]      the bot (its token, kept encrypted; on/off)
//   [peer_groups.telegram_<alias>]   who may talk to it: exactly one person,
//                                    the owner, by numeric Telegram id
//   agents.<agent>.channels          the agent that answers
// The steps: paste the token BotFather gave you, send your bot any message,
// and tap "that's me" on the name the app shows. Only that account can talk
// to the agent through the bot; anyone else gets no answer from it.
//
// `node --experimental-strip-types --test telegram.logic.test.ts` runs the
// tests, so this file stays plain TypeScript with no imports.

export const TG_TYPE = "telegram";
/** The alias a first bot gets (the phone example's name for it). */
export const TG_DEFAULT_ALIAS = "home";
export const BOTFATHER_URL = "https://t.me/BotFather";

export interface TgListedProp {
  path: string;
  value?: unknown;
  populated?: boolean;
}

export interface TgPatchOp {
  op: "replace";
  path: string;
  value: unknown;
}

/** `telegram.<alias>`: how an agent and a peer group name the bot. */
export function channelRef(alias: string): string {
  return `${TG_TYPE}.${alias}`;
}

/** The peer group the Runtime itself would make for this bot. */
export function groupKey(alias: string): string {
  return `${TG_TYPE}_${alias}`;
}

/** A pasted bot token, tidied, or null: the bot's numeric id, a colon, 30 or more letters, digits, `_`, `-`. */
export function tokenOk(raw: string): string | null {
  const t = raw.trim();
  return /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(t) ? t : null;
}

/** What the paste box says while something sits in it: that it went in, never what. */
export function tokenPasteWords(raw: string): string | null {
  if (raw.trim() === "") return null;
  return tokenOk(raw) ? "Token pasted. Tap Save to keep it." : "That doesn't look like a whole bot token. Copy the whole line from BotFather.";
}

function strings(value: unknown): string[] {
  let v = value;
  if (typeof v === "string") {
    const s = v.trim();
    if (!s.startsWith("[")) return [];
    try {
      v = JSON.parse(s) as unknown;
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" && v !== "<unset>" ? v.trim() : null);

/** Every Telegram bot in the config, from a `channels.telegram` listing. */
export function tgAliases(entries: ReadonlyArray<TgListedProp>): string[] {
  const out = new Set<string>();
  for (const e of entries) {
    const m = /^channels\.telegram\.([a-z0-9_]+)\./.exec(e.path);
    if (m?.[1]) out.add(m[1]);
  }
  return [...out].sort();
}

/**
 * The bot the card manages: the one the owner's agent already answers on,
 * else the first one there is, else a new one called `home`.
 */
export function pickAlias(aliases: ReadonlyArray<string>, agentChannels: ReadonlyArray<string>): string {
  const mine = aliases.find((a) => agentChannels.includes(channelRef(a)));
  return mine ?? aliases[0] ?? TG_DEFAULT_ALIAS;
}

/** One peer group as the card reads it. */
export interface TgGroup {
  key: string;
  channel: string;
  peers: string[];
}

/** The peer groups, from a `peer_groups` listing. */
export function tgGroups(entries: ReadonlyArray<TgListedProp>): TgGroup[] {
  const byKey = new Map<string, TgGroup>();
  for (const e of entries) {
    const m = /^peer_groups\.([^.]+)\.(channel|external_peers)$/.exec(e.path);
    if (!m?.[1]) continue;
    const g = byKey.get(m[1]) ?? { key: m[1], channel: "", peers: [] };
    if (m[2] === "channel") g.channel = text(e.value) ?? "";
    else g.peers = strings(e.value);
    byKey.set(m[1], g);
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** The groups that let someone talk to this bot: scoped to it, or to every Telegram bot. */
export function groupsFor(groups: ReadonlyArray<TgGroup>, alias: string): TgGroup[] {
  return groups.filter((g) => g.channel === channelRef(alias) || g.channel === TG_TYPE);
}

/** A numeric Telegram user id (what the card binds; a name can change, an id can't). */
export function isUserId(s: string): boolean {
  return /^\d{5,15}$/.test(s.trim());
}

export type TgStage =
  /** No bot yet: step 1, paste the token. */
  | "none"
  /** A bot is saved, nobody is bound: step 2, say hello, then "that's me". */
  | "token"
  /** The owner is bound but the bot is switched off, or no agent answers on it. */
  | "off"
  /** The owner is bound, the bot is on and the agent answers. */
  | "connected";

export interface TgConfig {
  alias: string;
  /** A token is saved (only "populated" is ever read, never the token). */
  token: boolean;
  enabled: boolean;
  /** The owner's agent answers on this bot. */
  attached: boolean;
  /** Everyone allowed to talk to the bot, as written. */
  peers: string[];
  /** The bound owner's numeric id, when there is exactly that. */
  ownerId: string | null;
  /** Somebody besides one numeric owner is allowed (a name, `*`, a second id). */
  others: boolean;
  stage: TgStage;
}

/** What the config says about the bot, from the three listings the card reads. */
export function tgConfig(
  alias: string,
  channelEntries: ReadonlyArray<TgListedProp>,
  groups: ReadonlyArray<TgGroup>,
  agentChannels: ReadonlyArray<string>,
): TgConfig {
  const prefix = `channels.telegram.${alias}.`;
  const token = channelEntries.some((e) => e.path === `${prefix}bot_token` && e.populated === true);
  const on = channelEntries.find((e) => e.path === `${prefix}enabled`)?.value;
  const enabled = on === true || on === "true";
  const attached = agentChannels.includes(channelRef(alias));
  const peers = [...new Set(groupsFor(groups, alias).flatMap((g) => g.peers.map((p) => p.trim()).filter((p) => p !== "")))];
  const ids = peers.filter(isUserId);
  const ownerId = ids[0] ?? null;
  const others = peers.length > (ownerId ? 1 : 0);
  const stage: TgStage = !token ? "none" : !ownerId ? "token" : enabled && attached ? "connected" : "off";
  return { alias, token, enabled, attached, peers, ownerId, others, stage };
}

/** The badge: connected or not, nothing in between. */
export function stageBadge(stage: TgStage | null): { tone: "ok" | "neutral"; text: string } {
  if (stage === null) return { tone: "neutral", text: "Checking…" };
  return stage === "connected" ? { tone: "ok", text: "Connected" } : { tone: "neutral", text: "Not connected" };
}

/** Saving a token: the bot is kept switched off until its owner is bound, so nobody can pair with it meanwhile. */
export function tokenOps(alias: string, token: string): TgPatchOp[] {
  const t = tokenOk(token);
  if (!t) throw new Error("not a token");
  return [
    { op: "replace", path: `channels.telegram.${alias}.bot_token`, value: t },
    { op: "replace", path: `channels.telegram.${alias}.enabled`, value: false },
  ];
}

/** Switching the bot off (before the app itself reads who wrote to it). */
export function pauseOps(alias: string): TgPatchOp[] {
  return [{ op: "replace", path: `channels.telegram.${alias}.enabled`, value: false }];
}

/** The agent's channels with this bot among them, once. */
export function withChannel(channels: ReadonlyArray<string>, alias: string): string[] {
  const ref = channelRef(alias);
  return channels.includes(ref) ? [...channels] : [...channels, ref];
}

/** The agent's channels without this bot. */
export function withoutChannel(channels: ReadonlyArray<string>, alias: string): string[] {
  return channels.filter((c) => c !== channelRef(alias));
}

/**
 * Binding the owner: that one numeric id becomes the only allowed sender
 * (every other group that let someone onto this bot is emptied), the bot is
 * switched on, and the agent answers on it. The group's `channel` is written
 * as its own line: a group without it lets nobody in after a restart.
 */
export function bindOps(alias: string, userId: string, agent: string, agentChannels: ReadonlyArray<string>, groups: ReadonlyArray<TgGroup>): TgPatchOp[] {
  const id = userId.trim();
  if (!isUserId(id)) throw new Error("not a Telegram id");
  const key = groupKey(alias);
  const ops: TgPatchOp[] = [];
  for (const g of groupsFor(groups, alias)) {
    if (g.key !== key && g.peers.length > 0) ops.push({ op: "replace", path: `peer_groups.${g.key}.external_peers`, value: [] });
  }
  ops.push(
    { op: "replace", path: `peer_groups.${key}.channel`, value: channelRef(alias) },
    { op: "replace", path: `peer_groups.${key}.external_peers`, value: [id] },
    { op: "replace", path: `channels.telegram.${alias}.enabled`, value: true },
    { op: "replace", path: `agents.${agent}.channels`, value: withChannel(agentChannels, alias) },
  );
  return ops;
}

/**
 * Disconnecting, first half: the bot goes off and every agent stops answering
 * on it. lib/telegram.ts then takes the peer group and the bot (token and
 * all) out of the config.
 */
export function disconnectOps(alias: string, agents: ReadonlyArray<{ name: string; channels: ReadonlyArray<string> }>): TgPatchOp[] {
  const ops: TgPatchOp[] = [{ op: "replace", path: `channels.telegram.${alias}.enabled`, value: false }];
  for (const a of agents) {
    if (a.channels.includes(channelRef(alias))) ops.push({ op: "replace", path: `agents.${a.name}.channels`, value: withoutChannel(a.channels, alias) });
  }
  return ops;
}

/** Someone who wrote to the bot, or the bound owner, as the gateway names them. */
export interface TgPerson {
  id?: string;
  name: string | null;
  username: string | null;
}

export interface TgBot {
  username: string;
  name: string | null;
}

const clean = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** The gateway's `bot`, checked. */
export function parseBot(v: unknown): TgBot | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const username = clean(o.username);
  return username ? { username, name: clean(o.name) } : null;
}

/** The gateway's `owner`, or one of its `senders`, checked. */
export function parsePerson(v: unknown): TgPerson | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const p: TgPerson = { name: clean(o.name), username: clean(o.username) };
  const id = clean(o.id);
  if (id && isUserId(id)) p.id = id;
  return p.name || p.username || p.id ? p : null;
}

/** The people who wrote, each with an id the card can bind. */
export function parseSenders(v: unknown): TgPerson[] {
  if (!Array.isArray(v)) return [];
  return v.map(parsePerson).filter((p): p is TgPerson => p !== null && typeof p.id === "string");
}

/** "Sam (@sam_example)", "Sam", "@sam_example", or "someone with no name set". */
export function personWords(p: TgPerson | null): string {
  if (!p) return "your Telegram account";
  if (p.name && p.username) return `${p.name} (@${p.username})`;
  if (p.name) return p.name;
  if (p.username) return `@${p.username}`;
  return "someone with no name set";
}

/** `https://t.me/<bot>`: the bot's chat, one tap from the card. */
export function botLink(bot: TgBot | null): string | null {
  return bot && /^[A-Za-z0-9_]{3,64}$/.test(bot.username) ? `https://t.me/${bot.username}` : null;
}

/** What the card says once connected. */
export function connectedWords(owner: TgPerson | null, bot: TgBot | null): string {
  const through = bot ? ` through @${bot.username}` : "";
  return `Your agent answers ${personWords(owner)} on Telegram${through}. Nobody else can use this bot.`;
}

/** A message with the token (if the caller still has it) and anything token-shaped taken out. */
export function scrubToken(message: string, token?: string): string {
  let m = message;
  const t = (token ?? "").trim();
  if (t.length >= 8) m = m.split(t).join("[token]");
  return m.replace(/\b\d{5,15}:[A-Za-z0-9_-]{30,}\b/g, "[token]");
}
