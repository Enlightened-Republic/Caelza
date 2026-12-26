// Telegram in Connections: the reads and writes behind the card (rules in
// telegram.logic.ts). The bot token goes where every other secret goes, the
// Runtime's own config (channels.telegram.<alias>.bot_token, encrypted at
// rest), and never comes back: the Runtime only says that one is set. Asking
// Telegram anything (is this token real, who wrote to the bot, send a test
// line) is done by the Runtime itself (api_caelza_telegram.rs), server to
// server.
//
// A write that changes a channel makes the Runtime start its channels again,
// and its gateway with them: for a second or two it doesn't answer. So every
// such write is followed by settle(), and every call here is tried again when
// the gateway is briefly away (steady()).
import { apiFetch, createMapKey, deleteMapKey, getProp, listProps, patchConfig } from "@/lib/api";
import { stringArray, type ListedProp } from "@/pages/connect/connect.logic";
import { statusOf } from "@/lib/connections.logic";
import {
  TG_TYPE,
  bindOps,
  channelRef,
  disconnectOps,
  groupKey,
  parseBot,
  parsePerson,
  parseSenders,
  pauseOps,
  pickAlias,
  scrubToken,
  tgAliases,
  tgConfig,
  tgGroups,
  tokenOk,
  tokenOps,
  type TgBot,
  type TgConfig,
  type TgGroup,
  type TgPatchOp,
  type TgPerson,
} from "@/lib/telegram.logic";

const CHANNELS = `channels.${TG_TYPE}`;
const ROUTE = "/api/caelza/telegram";

export interface TelegramState {
  cfg: TgConfig;
  groups: TgGroup[];
  /** The owner's agent's channels (kept when the bot is added or taken away). */
  agentChannels: string[];
  /** The saved token's bot, by name (null when there is none, or Telegram couldn't say). */
  bot: TgBot | null;
  /** The bound owner, by name. */
  owner: TgPerson | null;
  /** Plain words when Telegram refuses the saved token or can't be reached. */
  problem: string | null;
}

interface Answer {
  ok?: boolean;
  message?: string;
  bot?: unknown;
  owner?: unknown;
  senders?: unknown;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Try again while the gateway is restarting (no HTTP status at all, or its proxy's 502/503). */
async function steady<T>(call: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await call();
    } catch (e) {
      const status = statusOf(e);
      const away = status === null || status === 502 || status === 503;
      if (!away || i >= 30) throw e;
      await sleep(500);
    }
  }
}

/** After a write that restarts the channels: wait until the gateway answers again. */
async function settle(): Promise<void> {
  await sleep(700);
  await steady(() => apiFetch("/health")).catch(() => undefined);
}

function ask(body: Record<string, string>): Promise<Answer> {
  return steady(() => apiFetch<Answer>(ROUTE, { method: "POST", body: JSON.stringify(body) }));
}

function words(e: unknown, token?: string): string {
  return scrubToken(e instanceof Error ? e.message.replace(/^API \d+: /, "") : String(e), token);
}

export async function readTelegram(agent: string): Promise<TelegramState> {
  const [channels, peers, agentChannels] = await Promise.all([
    steady(() => listProps(CHANNELS)).then((r) => r.entries as ListedProp[]).catch(() => [] as ListedProp[]),
    steady(() => listProps("peer_groups")).then((r) => r.entries as ListedProp[]).catch(() => [] as ListedProp[]),
    steady(() => getProp(`agents.${agent}.channels`)).then((r) => stringArray(r.value)).catch(() => [] as string[]),
  ]);
  const alias = pickAlias(tgAliases(channels), agentChannels);
  const groups = tgGroups(peers);
  const cfg = tgConfig(alias, channels, groups, agentChannels);
  let bot: TgBot | null = null;
  let owner: TgPerson | null = null;
  let problem: string | null = null;
  if (cfg.token) {
    const a = await steady(() => apiFetch<Answer>(`${ROUTE}?alias=${encodeURIComponent(alias)}`)).catch(() => null);
    if (a) {
      bot = parseBot(a.bot);
      owner = parsePerson(a.owner);
      if (a.ok === false) problem = a.message ?? "Telegram didn't answer. Try again in a moment.";
    }
  }
  return { cfg, groups, agentChannels, bot, owner, problem };
}

/** A patch whose map key was made a moment ago: when the patch fails, the empty row goes again (it would break every later write). */
async function patchInto(mapPath: string, key: string, ops: TgPatchOp[]): Promise<void> {
  let created = false;
  try {
    created = (await steady(() => createMapKey(mapPath, key))).created;
  } catch {
    /* the row is there already */
  }
  try {
    await steady(() => patchConfig(ops));
  } catch (e) {
    if (created) await deleteMapKey(mapPath, key).catch(() => undefined);
    throw e;
  }
}

/**
 * Save a pasted token. Telegram is asked first, so a token it doesn't know is
 * never saved. The caller clears its box whatever happens. A new bot stays
 * switched off until its owner is bound; replacing the token of a bot whose
 * owner is bound keeps that owner and switches it back on.
 */
export async function saveToken(agent: string, st: TelegramState, raw: string): Promise<TgBot | null> {
  const token = tokenOk(raw);
  if (!token) throw new Error("That doesn't look like a whole bot token. Copy the whole line from BotFather.");
  const alias = st.cfg.alias;
  try {
    const check = await ask({ op: "check", alias, token });
    if (!check.ok) throw new Error(check.message ?? "Telegram didn't accept that token.");
    await patchInto(CHANNELS, alias, tokenOps(alias, token));
    await settle();
    if (st.cfg.ownerId) await bindOwner(agent, st, st.cfg.ownerId);
    return parseBot(check.bot);
  } catch (e) {
    throw new Error(words(e, token));
  }
}

/**
 * Who wrote to the bot, newest first. A bot that is switched on reads its own
 * messages, so it is switched off first (it has no owner yet, so nobody was
 * being answered).
 */
export async function findSenders(st: TelegramState): Promise<TgPerson[]> {
  const alias = st.cfg.alias;
  try {
    if (st.cfg.enabled) {
      await steady(() => patchConfig(pauseOps(alias)));
      await settle();
    }
    const a = await ask({ op: "who", alias });
    if (!a.ok) throw new Error(a.message ?? "Telegram didn't answer. Try again in a moment.");
    return parseSenders(a.senders);
  } catch (e) {
    throw new Error(words(e));
  }
}

/** Bind that account as the only allowed sender, switch the bot on, and have the agent answer on it. */
export async function bindOwner(agent: string, st: TelegramState, userId: string): Promise<void> {
  const alias = st.cfg.alias;
  try {
    await patchInto("peer_groups", groupKey(alias), bindOps(alias, userId, agent, st.agentChannels, st.groups));
    await settle();
  } catch (e) {
    throw new Error(words(e));
  }
}

/** One fixed line from the bot to the bound owner. */
export async function sendTest(st: TelegramState): Promise<void> {
  let a: Answer;
  try {
    a = await ask({ op: "test", alias: st.cfg.alias });
  } catch (e) {
    throw new Error(words(e));
  }
  if (!a.ok) throw new Error(a.message ?? "It wasn't sent. Try again in a moment.");
}

/**
 * Disconnect: the bot goes off, every agent stops answering on it, and its
 * peer groups and the bot itself (token and all) leave the config.
 */
export async function disconnect(st: TelegramState, agents: ReadonlyArray<string>): Promise<void> {
  const alias = st.cfg.alias;
  try {
    const lists = await Promise.all(
      agents.map(async (name) => ({
        name,
        channels: await steady(() => getProp(`agents.${name}.channels`)).then((r) => stringArray(r.value)).catch(() => [] as string[]),
      })),
    );
    await steady(() => patchConfig(disconnectOps(alias, lists)));
    await settle();
    for (const g of st.groups.filter((x) => x.channel === channelRef(alias))) {
      await steady(() => deleteMapKey("peer_groups", g.key)).catch(() => undefined);
    }
    await steady(() => deleteMapKey(CHANNELS, alias));
    await settle();
  } catch (e) {
    throw new Error(words(e));
  }
}
