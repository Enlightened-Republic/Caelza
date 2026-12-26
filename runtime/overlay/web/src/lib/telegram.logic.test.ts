import { test } from "node:test";
import assert from "node:assert/strict";

import {
  bindOps,
  botLink,
  channelRef,
  connectedWords,
  disconnectOps,
  groupKey,
  groupsFor,
  isUserId,
  parseBot,
  parsePerson,
  parseSenders,
  pauseOps,
  personWords,
  pickAlias,
  scrubToken,
  stageBadge,
  tgAliases,
  tgConfig,
  tgGroups,
  tokenOk,
  tokenOps,
  tokenPasteWords,
  withChannel,
  withoutChannel,
  type TgListedProp,
} from "./telegram.logic.ts";

// A made-up token in BotFather's shape; not a token to anything.
const FAKE = "123456789:AAFakeFakeFakeFakeFakeFakeFakeFake_-0";
// Placeholder Telegram ids.
const OWNER = "111111111";
const STRANGER = "222222222";

const channel = (alias: string, opts: { token?: boolean; enabled?: boolean } = {}): TgListedProp[] => [
  { path: `channels.telegram.${alias}.enabled`, value: opts.enabled ? "true" : "false", populated: true },
  { path: `channels.telegram.${alias}.bot_token`, populated: opts.token ?? true },
  { path: `channels.telegram.${alias}.api_base_url`, value: "https://api.telegram.org", populated: true },
];

const group = (key: string, ch: string, peers: string[]): TgListedProp[] => [
  { path: `peer_groups.${key}.channel`, value: ch, populated: true },
  { path: `peer_groups.${key}.agents`, value: "<unset>", populated: false },
  { path: `peer_groups.${key}.external_peers`, value: JSON.stringify(peers), populated: peers.length > 0 },
];

test("a bot token is the bot's id, a colon and a long secret; the paste box never repeats it", () => {
  assert.equal(tokenOk(`  ${FAKE}\n`), FAKE);
  for (const bad of ["", "hello", "123456789", "123456789:short", `x${FAKE}`, FAKE.replace(":", " "), `${FAKE} extra`, "/newbot"]) {
    assert.equal(tokenOk(bad), null, bad);
  }
  assert.equal(tokenPasteWords("   "), null);
  const ok = tokenPasteWords(FAKE) ?? "";
  assert.ok(ok.startsWith("Token pasted") && !ok.includes(FAKE.slice(-6)) && !ok.includes(FAKE.slice(0, 6)));
  assert.match(tokenPasteWords("123456789:short") ?? "", /BotFather/);
});

test("the card manages the bot the agent already answers on, else the first one, else a new `home`", () => {
  const entries = [...channel("work"), ...channel("alerts")];
  assert.deepEqual(tgAliases(entries), ["alerts", "work"]);
  assert.equal(pickAlias(["alerts", "work"], ["telegram.work"]), "work");
  assert.equal(pickAlias(["alerts", "work"], ["discord.main"]), "alerts");
  assert.equal(pickAlias([], []), "home");
  assert.equal(channelRef("home"), "telegram.home");
  assert.equal(groupKey("home"), "telegram_home");
});

test("the stages: no bot, a bot waiting for its owner, connected, switched off", () => {
  assert.equal(tgConfig("home", [], [], []).stage, "none");
  // An alias with no token yet (a row made and never filled) is still step 1.
  assert.equal(tgConfig("home", channel("home", { token: false }), [], []).stage, "none");
  assert.equal(tgConfig("home", channel("home"), [], []).stage, "token");

  const groups = tgGroups(group("telegram_home", "telegram.home", [OWNER]));
  const connected = tgConfig("home", channel("home", { enabled: true }), groups, ["telegram.home"]);
  assert.equal(connected.stage, "connected");
  assert.equal(connected.ownerId, OWNER);
  assert.equal(connected.others, false);

  // Bound, but the bot is off or the agent isn't answering on it.
  assert.equal(tgConfig("home", channel("home", { enabled: false }), groups, ["telegram.home"]).stage, "off");
  assert.equal(tgConfig("home", channel("home", { enabled: true }), groups, []).stage, "off");

  assert.deepEqual(stageBadge("connected"), { tone: "ok", text: "Connected" });
  for (const s of ["none", "token", "off"] as const) assert.equal(stageBadge(s).text, "Not connected");
  assert.equal(stageBadge(null).text, "Checking…");
});

test("only groups for this bot (or for every Telegram bot) count; a group for another bot doesn't", () => {
  const groups = tgGroups([
    ...group("telegram_home", "telegram.home", [OWNER]),
    ...group("everyone", "telegram", ["*"]),
    ...group("telegram_work", "telegram.work", [STRANGER]),
    ...group("chatroom", "discord.main", ["someone"]),
  ]);
  assert.deepEqual(groupsFor(groups, "home").map((g) => g.key), ["everyone", "telegram_home"]);
  const cfg = tgConfig("home", channel("home", { enabled: true }), groups, ["telegram.home"]);
  assert.equal(cfg.ownerId, OWNER);
  // A wildcard beside the owner is somebody else being let in: the card says so.
  assert.equal(cfg.others, true);
  // A name is not an id: nobody is bound the way the card binds.
  const named = tgConfig("home", channel("home"), tgGroups(group("telegram_home", "telegram.home", ["sam_example"])), []);
  assert.equal(named.ownerId, null);
  assert.equal(named.stage, "token");
  assert.equal(named.others, true);
  assert.ok(isUserId(OWNER) && !isUserId("sam_example") && !isUserId("*") && !isUserId("12"));
});

test("saving a token keeps the bot switched off until its owner is bound", () => {
  assert.deepEqual(tokenOps("home", ` ${FAKE} `), [
    { op: "replace", path: "channels.telegram.home.bot_token", value: FAKE },
    { op: "replace", path: "channels.telegram.home.enabled", value: false },
  ]);
  assert.throws(() => tokenOps("home", "not a token"));
  assert.deepEqual(pauseOps("home"), [{ op: "replace", path: "channels.telegram.home.enabled", value: false }]);
});

test("binding makes that one account the only allowed sender, switches the bot on and gives it to the agent", () => {
  const ops = bindOps("home", OWNER, "main", ["discord.main"], []);
  assert.deepEqual(ops, [
    // The group's channel is written as its own line (a group without it lets nobody in after a restart).
    { op: "replace", path: "peer_groups.telegram_home.channel", value: "telegram.home" },
    { op: "replace", path: "peer_groups.telegram_home.external_peers", value: [OWNER] },
    { op: "replace", path: "channels.telegram.home.enabled", value: true },
    { op: "replace", path: "agents.main.channels", value: ["discord.main", "telegram.home"] },
  ]);
  // Binding again doesn't list the bot twice.
  assert.deepEqual(bindOps("home", OWNER, "main", ["telegram.home"], []).find((o) => o.path === "agents.main.channels")?.value, ["telegram.home"]);
  // Never a name, a wildcard or nothing.
  for (const bad of ["sam_example", "*", "", "12"]) assert.throws(() => bindOps("home", bad, "main", [], []), bad);
});

test("binding takes everyone else off the bot: other groups for it are emptied, other bots' groups are left alone", () => {
  const groups = tgGroups([
    ...group("telegram_home", "telegram.home", [STRANGER, "old_name"]),
    ...group("ops", "telegram.home", [STRANGER]),
    ...group("everyone", "telegram", ["*"]),
    ...group("empty", "telegram.home", []),
    ...group("telegram_work", "telegram.work", [STRANGER]),
  ]);
  const ops = bindOps("home", OWNER, "main", [], groups);
  const emptied = ops.filter((o) => Array.isArray(o.value) && o.value.length === 0).map((o) => o.path);
  assert.deepEqual(emptied.sort(), ["peer_groups.everyone.external_peers", "peer_groups.ops.external_peers"]);
  assert.ok(!ops.some((o) => o.path.startsWith("peer_groups.telegram_work")));
  assert.ok(!ops.some((o) => o.path.startsWith("peer_groups.empty")));
  // The bot's own group ends up with the owner alone.
  assert.deepEqual(ops.find((o) => o.path === "peer_groups.telegram_home.external_peers")?.value, [OWNER]);
});

test("disconnecting switches the bot off and takes it from every agent that had it", () => {
  const ops = disconnectOps("home", [
    { name: "main", channels: ["telegram.home", "discord.main"] },
    { name: "cael", channels: [] },
    { name: "other", channels: ["telegram.work"] },
  ]);
  assert.deepEqual(ops, [
    { op: "replace", path: "channels.telegram.home.enabled", value: false },
    { op: "replace", path: "agents.main.channels", value: ["discord.main"] },
  ]);
  assert.deepEqual(withChannel(["a"], "home"), ["a", "telegram.home"]);
  assert.deepEqual(withoutChannel(["telegram.home", "a"], "home"), ["a"]);
});

test("the app shows who wrote by name, and only people it can bind", () => {
  assert.equal(personWords({ id: OWNER, name: "Sam", username: "sam_example" }), "Sam (@sam_example)");
  assert.equal(personWords({ name: "Sam", username: null }), "Sam");
  assert.equal(personWords({ name: null, username: "sam_example" }), "@sam_example");
  assert.equal(personWords({ id: OWNER, name: null, username: null }), "someone with no name set");
  assert.equal(personWords(null), "your Telegram account");

  const senders = parseSenders([
    { id: OWNER, name: "Sam", username: "sam_example" },
    { name: "No Id" },
    { id: "not-a-number", name: "Bad Id" },
    null,
    "junk",
  ]);
  assert.deepEqual(senders, [{ id: OWNER, name: "Sam", username: "sam_example" }]);
  assert.deepEqual(parseSenders("nope"), []);
  assert.deepEqual(parsePerson({ name: " Sam ", username: "" }), { name: "Sam", username: null });
  assert.equal(parsePerson({}), null);
});

test("the bot is named, linked, and the connected line says who may talk", () => {
  const bot = parseBot({ username: "placeholder_bot", name: "Placeholder Bot" });
  assert.deepEqual(bot, { username: "placeholder_bot", name: "Placeholder Bot" });
  assert.equal(parseBot({ name: "No Handle" }), null);
  assert.equal(botLink(bot), "https://t.me/placeholder_bot");
  assert.equal(botLink({ username: "bad/../name", name: null }), null);
  assert.equal(botLink(null), null);
  const line = connectedWords({ name: "Sam", username: "sam_example" }, bot);
  assert.equal(line, "Your agent answers Sam (@sam_example) on Telegram through @placeholder_bot. Nobody else can use this bot.");
  assert.match(connectedWords(null, null), /^Your agent answers your Telegram account on Telegram\./);
});

test("an error never carries the token, nor anything token-shaped", () => {
  assert.ok(!scrubToken(`bad request for bot${FAKE}/getMe`, FAKE).includes(FAKE));
  const other = "987654321:BBotherOtherOtherOtherOtherOtherOther12";
  assert.ok(!scrubToken(`saw ${other} in a reply`).includes(other));
  assert.equal(scrubToken("Telegram doesn't know that token."), "Telegram doesn't know that token.");
});
