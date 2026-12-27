import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, ago, earlierLabel, everyText, fromForm, isOn, newestId, readUpTo, splitNotes, summary, timeOrNull, unseen, withAgent, type CheckInNote } from "./checkIn.logic.ts";

const form = {
  every: 60,
  cap: "",
  quiet: true,
  quietFrom: "22:00",
  quietTo: "08:00",
  digest: false,
  digestAt: "19:00",
  app: true,
  channel: "",
  to: "",
};

test("check-in defaults match the Runtime's: on, hourly, quiet at night, no cap, in the app", () => {
  assert.equal(DEFAULT_SETTINGS.enabled, true);
  assert.equal(DEFAULT_SETTINGS.every_minutes, 60);
  assert.equal(DEFAULT_SETTINGS.cap_per_day, null);
  assert.equal(DEFAULT_SETTINGS.two_phase, true);
  assert.deepEqual([DEFAULT_SETTINGS.quiet_from, DEFAULT_SETTINGS.quiet_to], ["22:00", "08:00"]);
  assert.equal(DEFAULT_SETTINGS.app, true);
  assert.equal(DEFAULT_SETTINGS.digest_at, null);
});

test("check-in intervals read as words", () => {
  assert.equal(everyText(30), "every 30 minutes");
  assert.equal(everyText(60), "every hour");
  assert.equal(everyText(240), "every 4 hours");
});

test("one agent switches off and on without touching the others", () => {
  const s = withAgent(DEFAULT_SETTINGS, "pip", false);
  assert.deepEqual(s.off, ["pip"]);
  assert.equal(isOn(s, "pip"), false);
  assert.equal(isOn(s, "rook"), true);
  assert.deepEqual(withAgent(s, "pip", true).off, []);
  assert.equal(isOn({ ...DEFAULT_SETTINGS, enabled: false }, "rook"), false);
});

test("the strip says when the agent may write", () => {
  const a = { alias: "pip", name: "Pip", ready: true, every_minutes: 60, free: false };
  assert.match(summary(DEFAULT_SETTINGS, a), /^Pip checks what is new every hour, takes a longer look around a few times a day, and messages you when something exciting happens · quiet 22:00–08:00\.$/);
  assert.match(summary({ ...DEFAULT_SETTINGS, digest_at: "19:00", cap_per_day: 2 }, a), /one update at 19:00 .* at most 2 a day/);
  assert.match(summary(DEFAULT_SETTINGS, { ...a, ready: false }), /once you two have met/);
  assert.match(summary(withAgent(DEFAULT_SETTINGS, "pip", false), a), /doesn't check in/);
  assert.match(summary(DEFAULT_SETTINGS, { ...a, free: true, every_minutes: 240 }), /every 4 hours.*Caelza Free/);
  // It never claims a look every hour: the longer look is a few times a day (twice on Caelza Free).
  assert.doesNotMatch(summary(DEFAULT_SETTINGS, a), /looks around every hour/);
  assert.match(summary(DEFAULT_SETTINGS, { ...a, free: true, every_minutes: 240 }), /a longer look around twice a day/);
});

test("ago and unseen", () => {
  const now = 1_000_000_000;
  assert.equal(ago(now - 10_000, now), "just now");
  assert.equal(ago(now - 5 * 60_000, now), "5 min ago");
  assert.equal(ago(now - 3 * 3_600_000, now), "3 h ago");
  assert.equal(ago(now - 26 * 3_600_000, now), "yesterday");
  const n = (id: number): CheckInNote => ({ id, at: id, agent: "pip", name: "Pip", text: "hi", kind: "note", held: false, to: ["app"] });
  assert.deepEqual(unseen([n(1), n(2), n(3)], 2).map((x) => x.id), [3]);
});

test("the settings form refuses what the Runtime would, in plain words", () => {
  assert.equal(timeOrNull("7:05"), "07:05");
  assert.equal(timeOrNull("24:00"), null);
  assert.equal(timeOrNull(""), null);
  const ok = fromForm(DEFAULT_SETTINGS, form);
  assert.ok("settings" in ok);
  if ("settings" in ok) assert.deepEqual(ok.settings, DEFAULT_SETTINGS);
  assert.ok("error" in fromForm(DEFAULT_SETTINGS, { ...form, cap: "0" }));
  const capped = fromForm(DEFAULT_SETTINGS, { ...form, cap: "3" });
  assert.ok("settings" in capped && capped.settings.cap_per_day === 3);
  assert.ok("error" in fromForm(DEFAULT_SETTINGS, { ...form, quietTo: "" }));
  const noQuiet = fromForm(DEFAULT_SETTINGS, { ...form, quiet: false });
  assert.ok("settings" in noQuiet && noQuiet.settings.quiet_from === null);
  const digest = fromForm(DEFAULT_SETTINGS, { ...form, digest: true });
  assert.ok("settings" in digest && digest.settings.digest_at === "19:00");
  assert.ok("error" in fromForm(DEFAULT_SETTINGS, { ...form, channel: "telegram" }));
  const tg = fromForm(DEFAULT_SETTINGS, { ...form, app: false, channel: "telegram", to: "123" });
  assert.ok("settings" in tg && tg.settings.channel === "telegram" && tg.settings.app === false);
  // Nowhere to go: the app.
  const none = fromForm(DEFAULT_SETTINGS, { ...form, app: false });
  assert.ok("settings" in none && none.settings.app === true);
});

const note = (id: number): CheckInNote => ({ id, at: id * 1000, agent: "main", name: "Pip", text: `note ${id}`, kind: "note", held: false, to: ["app"] });

test("new notes show; notes read on an earlier visit fold into one line", () => {
  const notes = [note(4), note(5), note(6)];
  // First visit: nothing read yet, all three show and nothing is folded.
  assert.deepEqual(splitNotes(notes, readUpTo(0, 0)).fresh.map((n) => n.id), [4, 5, 6]);
  assert.deepEqual(splitNotes(notes, readUpTo(0, 0)).earlier, []);
  // A later visit: 4 and 5 were on screen before, so only 6 shows.
  const later = splitNotes(notes, readUpTo(5, 0));
  assert.deepEqual(later.fresh.map((n) => n.id), [6]);
  assert.deepEqual(later.earlier.map((n) => n.id), [4, 5]);
  // Old notes all read: the card has no stack at all, just the one line.
  const old = splitNotes(notes, readUpTo(6, 0));
  assert.deepEqual(old.fresh, []);
  assert.equal(earlierLabel(old.earlier.length), "3 earlier notes");
});

test("the card's button dismisses every note on it, and a newer note still shows afterwards", () => {
  const notes = [note(4), note(5), note(6)];
  const dismissed = newestId(notes);
  assert.equal(dismissed, 6);
  assert.deepEqual(splitNotes(notes, readUpTo(0, dismissed)).fresh, []);
  // The dismissal wins over an older "seen" mark, and the other way round.
  assert.equal(readUpTo(2, 6), 6);
  assert.equal(readUpTo(6, 2), 6);
  assert.equal(readUpTo(Number.NaN, 0), 0);
  const next = splitNotes([note(5), note(6), note(7)], readUpTo(0, dismissed));
  assert.deepEqual(next.fresh.map((n) => n.id), [7]);
  assert.deepEqual(next.earlier.map((n) => n.id), [5, 6]);
  assert.equal(newestId([]), 0);
});

test("the folded line counts in plain words, and is absent with nothing to fold", () => {
  assert.equal(earlierLabel(0), null);
  assert.equal(earlierLabel(1), "1 earlier note");
  assert.equal(earlierLabel(3), "3 earlier notes");
});
