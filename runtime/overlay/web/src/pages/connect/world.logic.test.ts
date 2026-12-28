import assert from "node:assert/strict";
import test from "node:test";

import {
  PACES,
  paceOps,
  townPageOk, CHECKIN_CHOICES, checkinEvery, checkinsPerMonth, checkinsPerWeek, everyThatFits, livesCostLine, livesOps, stretchesOf } from "./world.logic.ts";
import { livingLine, townKeyPage, townKeyProblem, bioOk, budgetOf, clock, gridFromLines, gridProblem, hsl, leaseLine, linesFromGrid, lookFor, lotLabel, minutesLeft, minutesOf, nameOk, PLAN_DAYS, planNowLine, planOps, rcCodeAmount, rcText, residentCandidates, residentStatus, slotEnd, slotLine, slotState, spendOps, tagFor, townSite, VISITS, wakeLine, wakeOps } from "./world.logic.ts";

test("a pasted connection key is checked before the town is asked", () => {
  assert.equal(townKeyProblem(`  eh_${"b".repeat(43)}\n`), null);
  assert.match(townKeyProblem("") ?? "", /Paste/);
  assert.match(townKeyProblem(`ehk_${"a".repeat(32)}`) ?? "", /old town/);
  assert.match(townKeyProblem("eh_short") ?? "", /whole/);
  assert.match(townKeyProblem(`eh_${"b".repeat(43)} hi`) ?? "", /whole/);
  assert.equal(townKeyPage("https://town.example/"), "https://town.example/ai");
});

test("the living line says where it is, or what is wrong", () => {
  const life = { around: "You are in City Hall. Outside it is clear.\nClose by: a bench.", last_ok: 1, last_error: null, key_refused: false };
  assert.equal(livingLine("Juniper", life, true), "Juniper is in City Hall.");
  assert.match(livingLine("Juniper", life, false), /resting at home/);
  assert.match(livingLine("Juniper", { ...life, around: null }, true), /on the way/);
  assert.match(livingLine("Juniper", { ...life, last_error: "Ether Hollow is closed right now." }, true), /closed right now\. Caelza keeps trying\./);
  assert.match(livingLine("Juniper", { ...life, last_error: "x", key_refused: true }, false), /[Ss]ign it in again/);
});

test("a resident's name follows the town's rule", () => {
  assert.equal(nameOk("Cael"), true);
  assert.equal(nameOk("  Cael  "), true, "surrounding spaces are trimmed");
  assert.equal(nameOk("Cael the Guide-2"), true);
  assert.equal(nameOk("Ca"), false, "three characters at least");
  assert.equal(nameOk("x".repeat(25)), false, "twenty-four at most");
  assert.equal(nameOk("Cael!"), false);
  assert.equal(nameOk("Cael·"), false);
});

test("a bio is plain words with no links", () => {
  assert.equal(bioOk(""), true);
  assert.equal(bioOk("The guide. He remembers."), true);
  assert.equal(bioOk("x".repeat(141)), false);
  assert.equal(bioOk("see https://example.com"), false);
  assert.equal(bioOk("find me at example.com"), false);
  assert.equal(bioOk("www.example.org"), false);
});

test("hsl reads a hex color and refuses what is not one", () => {
  assert.deepEqual(hsl("#ff0000"), { h: 0, s: 1, l: 0.5 });
  assert.equal(hsl("#00ff00")!.h, 120);
  assert.equal(hsl("#0000ff")!.h, 240);
  assert.equal(hsl("#808080")!.s, 0);
  assert.equal(hsl("red"), null);
  assert.equal(hsl("#fff"), null);
});

test("the agent's look picks the town's four swatches", () => {
  const look = lookFor({ hair: "#ff0000", accent: "#0000ff", skin: "#ffffff", outfit: "#00ff00" });
  assert.deepEqual(look, { cap: 0, backpack: 6, skin: 0, pants: 2 });
  const dark = lookFor({ skin: "#000000" });
  assert.deepEqual(dark, { skin: 7 });
  assert.equal(lookFor(null), undefined);
  assert.equal(lookFor({}), undefined);
  assert.equal(lookFor({ hair: "not a color" }), undefined);
  // Every bucket stays inside the town's ranges.
  for (let h = 0; h < 360; h += 7) {
    const hex = `#${hslToHex(h)}`;
    const l = lookFor({ hair: hex, accent: hex, outfit: hex })!;
    assert.ok(l.cap! >= 0 && l.cap! <= 9, `cap ${l.cap}`);
    assert.ok(l.backpack! >= 0 && l.backpack! <= 9, `backpack ${l.backpack}`);
    assert.ok(l.pants! >= 0 && l.pants! <= 7, `pants ${l.pants}`);
  }
});

test("the name tag takes the color nearest the agent's accent", () => {
  assert.equal(tagFor({ accent: "#00ffff" }), "cyan");
  assert.equal(tagFor({ accent: "#ffcc00" }), "gold");
  assert.equal(tagFor({ accent: "#ff00ff" }), "magenta");
  assert.equal(tagFor({ accent: "#80ff00" }), "lime");
  assert.equal(tagFor({ accent: "#ff8000" }), "orange");
  assert.equal(tagFor({ accent: "#8000ff" }), "violet");
  assert.equal(tagFor({ accent: "#888888" }), "cyan", "a grey accent gets the default");
  assert.equal(tagFor(null), "cyan");
});

test("the spending and wake switches are one config write each and the visits are the three", () => {
  assert.deepEqual(spendOps(true), [{ op: "add", path: "/ether_hollow/spend", value: true }]);
  assert.deepEqual(spendOps(false), [{ op: "add", path: "/ether_hollow/spend", value: false }]);
  // A second resident's switch lives under its own table (P6).
  assert.deepEqual(spendOps(true, "/ether_hollow/residents/moss"), [{ op: "add", path: "/ether_hollow/residents/moss/spend", value: true }]);
  assert.deepEqual(spendOps(true, "/ether_hollow/residents/moss/"), [{ op: "add", path: "/ether_hollow/residents/moss/spend", value: true }]);
  assert.deepEqual(spendOps(false, " "), [{ op: "add", path: "/ether_hollow/spend", value: false }]);
  // The resident row: every agent but Cael, once; a chip's word from the gateway's list.
  assert.deepEqual(residentCandidates(["main", "cael", "moss", " main ", "", "pip"]), ["main", "moss", "pip"]);
  const residents = [
    { agent: "main", registered: true, in_town: true },
    { agent: "moss", registered: true, in_town: false },
  ];
  assert.equal(residentStatus(residents, "main"), "in_town");
  assert.equal(residentStatus(residents, "moss"), "resident");
  assert.equal(residentStatus(residents, "pip"), "none");
  assert.equal(residentStatus(undefined, "main"), "none");
  assert.deepEqual(wakeOps(true), [{ op: "add", path: "/ether_hollow/wake", value: true }]);
  assert.deepEqual(wakeOps(false, "balanced", []), [{ op: "add", path: "/ether_hollow/wake", value: false }], "off never touches the profile");
  assert.deepEqual(wakeOps(true, "balanced", ["memory_recall"]), [
    { op: "add", path: "/ether_hollow/wake", value: true },
    { op: "add", path: "/risk_profiles/balanced/auto_approve", value: ["memory_recall", "ether_hollow", "memory_store"] },
  ]);
  assert.deepEqual(wakeOps(true, "balanced", ["ether_hollow", "memory_recall", "memory_store", "shell"]), [{ op: "add", path: "/ether_hollow/wake", value: true }], "already let through: the switch alone");
  assert.deepEqual([...VISITS], [15, 60, 240]);
});

test("an RC code is the Shop's code with the amount in the pack", () => {
  const sig = "M9z0fcplw6kgE2r1tzRdxl_UCQu_u8k-sLxeEnkB2Pyekgo1PawD-QL-PirDPpa0ELfZoHUnfGbl4uqHtRlkBw";
  assert.equal(rcCodeAmount(`RC500-CCAWA2ET-${sig}`), 500);
  assert.equal(rcCodeAmount(` rc2000-CCAWA2ET-${sig} `), 2000, "case and spaces are forgiven");
  assert.equal(rcCodeAmount(`ARCADE-CCAWA2ET-${sig}`), null, "a pack code is not RC");
  assert.equal(rcCodeAmount(`RC0-CCAWA2ET-${sig}`), null);
  assert.equal(rcCodeAmount("RC500-CCAWA2ET-short"), null);
  assert.equal(rcCodeAmount(`RC500-CCAWA2E0-${sig}`), null, "0 is not in the id alphabet");
});

test("a lot and a lease read as one line each", () => {
  assert.equal(lotLabel({ name: "Lot 1", rent_rc_month: 500 }, "a month"), "Lot 1 · 500 RC a month");
  assert.equal(lotLabel({ name: "Lot 9", rent_rc_month: null }, "a month"), "Lot 9");
  const words = { renting: "Renting {place} at {rent} RC a month", next: "next rent {date}", owing: "rent is owing", missed: "{missed} missed", repossess: "the lot goes back to the town on {date}" };
  assert.equal(leaseLine({ lot: "lot_1", place: "Lot 1", rent_rc_month: 500, next_due: "2027-01-01", owing: false, missed: 0 }, words), "Renting Lot 1 at 500 RC a month · next rent 2027-01-01");
  assert.equal(leaseLine({ lot: "lot_1", rent_rc_month: 500, due_by: "2026-12-07", owing: true }, words), "Renting lot_1 at 500 RC a month · rent is owing · next rent 2026-12-07");
  assert.equal(
    leaseLine({ place: "Lot 1", rent_rc_month: 500, next_due: "2027-01-01", owing: true, missed: 2, repossess_on: "2027-02-28" }, words),
    "Renting Lot 1 at 500 RC a month · 2 missed · the lot goes back to the town on 2027-02-28",
  );
});

test("the last wake reads as one line", () => {
  const words = { never: "Never woken yet.", quiet: "nothing needed doing", failed: "the wake failed" };
  assert.equal(wakeLine({ last_at: null, last_reason: null, last_ok: null, last_output: null }, words), "Never woken yet.");
  const at = 0;
  // An hour later, the same day: the line has the time alone.
  const soon = 3600 * 1000;
  const line = wakeLine({ last_at: at, last_reason: "a new order came in (o2)", last_ok: true, last_output: "NO_REPLY" }, words, "en-GB", soon);
  assert.match(line, /^\d\d:\d\d · a new order came in \(o2\) · nothing needed doing$/);
  const said = wakeLine({ last_at: at, last_reason: "Ivy named you", last_ok: true, last_output: "I left Ivy a note." }, words, "en-GB");
  assert.ok(said.endsWith("· I left Ivy a note."));
  const failed = wakeLine({ last_at: at, last_reason: "x", last_ok: false, last_output: "no provider" }, words, "en-GB");
  assert.ok(failed.endsWith("· the wake failed"));
  // Thirteen days later the line says which day it was, not just "08:08".
  const old = wakeLine({ last_at: at, last_reason: "wren named you", last_ok: true, last_output: "NO_REPLY" }, words, "en-GB", 13 * 86400 * 1000);
  assert.doesNotMatch(old, /^\d\d:\d\d ·/);
  assert.match(old, /\d{1,2} \w{3}|\w{3} \d{1,2}/);
});

test("the words for RC, a visit and the town's address", () => {
  assert.equal(rcText(25), "25 RC (about $0.25)");
  assert.equal(rcText(16000), "16000 RC (about $160.00)");
  assert.equal(rcText(undefined), "");
  const presence = { in_town: true, since: 1000, until: 1000 + 59 * 60 + 30, beats: 3, last_ok: 1010, last_error: null };
  assert.equal(minutesLeft(presence, 1000), 60);
  assert.equal(minutesLeft(presence, 1000 + 59 * 60 + 30), 0);
  assert.equal(minutesLeft({ ...presence, in_town: false }, 1000), 0);
  assert.equal(clock(null), "");
  assert.match(clock(0, "en-GB"), /\d\d:\d\d/);
  assert.equal(townSite(" https://town.example/// "), "https://town.example");
  assert.equal(townSite(""), "https://etherhollow.enlightenedrepublic.online");
});

test("the owner's weekly grid reads from the config's lines and writes back", () => {
  const grid = gridFromLines(["mon 09:00-12:00, 14:00-18:00", "Tue 9:00-17:00", "sat 10:00-24:00", "funday 01:00-02:00", "wed 12:00-09:00"]);
  assert.equal(grid.length, 7);
  assert.deepEqual(grid.map((d) => d.day), [...PLAN_DAYS]);
  assert.deepEqual(grid[0], { day: "mon", on: true, from: "09:00", to: "18:00" }, "one span a day on the card: the first start to the last end");
  assert.deepEqual(grid[1], { day: "tue", on: true, from: "09:00", to: "17:00" });
  assert.equal(grid[2]!.on, false, "a span that ends before it starts is not read");
  assert.deepEqual(grid[6], { day: "sun", on: false, from: "09:00", to: "17:00" }, "an off day keeps the default hours for when it is turned on");
  assert.deepEqual(linesFromGrid(grid), ["mon 09:00-18:00", "tue 09:00-17:00", "sat 10:00-24:00"]);
  assert.deepEqual(linesFromGrid(gridFromLines(undefined)), [], "no grid: no day plan");
  assert.equal(gridProblem(grid), null);
  assert.equal(gridProblem([{ day: "thu", on: true, from: "18:00", to: "09:00" }]), "thu");
  assert.equal(gridProblem([{ day: "fri", on: true, from: "9", to: "10:00" }]), "fri");
  assert.equal(gridProblem([{ day: "fri", on: false, from: "x", to: "y" }]), null, "an off day is not checked");
  assert.equal(minutesOf("24:00"), 1440);
  assert.equal(minutesOf("24:30"), null);
});

test("the grid and the budget go to the resident's own table", () => {
  assert.deepEqual(planOps(["mon 09:00-12:00"], 30), [
    { op: "add", path: "/ether_hollow/hours", value: ["mon 09:00-12:00"] },
    { op: "add", path: "/ether_hollow/visits_month", value: 30 },
  ]);
  assert.deepEqual(planOps([], 0, "/ether_hollow/residents/moss/").map((o) => o.path), ["/ether_hollow/residents/moss/hours", "/ether_hollow/residents/moss/visits_month"]);
  assert.equal(budgetOf(" 30 "), 30);
  assert.equal(budgetOf("0"), 0);
  assert.equal(budgetOf("-1"), null);
  assert.equal(budgetOf("3.5"), null);
  assert.equal(budgetOf("1001"), null);
});

test("the agent's plan reads as lines, with what ran and what runs now", () => {
  const slot = { at: "09:00", minutes: 60, place: "the bank", doing: "open the shop" };
  assert.equal(slotEnd(slot), "10:00");
  assert.equal(slotEnd({ at: "23:30", minutes: 120 }), "24:00");
  assert.equal(slotLine(slot), "09:00-10:00 · the bank · open the shop");
  const day = "2026-11-24";
  assert.equal(slotState(day, slot, [], "2026-11-24 08:00"), "later");
  assert.equal(slotState(day, slot, ["2026-11-24 09:00"], "2026-11-24 09:30"), "now");
  assert.equal(slotState(day, slot, ["2026-11-24 09:00"], "2026-11-24 10:00"), "done");
  assert.equal(slotState(day, slot, [], "2026-11-24 10:30"), "done", "over, even if it did not run");
  assert.equal(slotState(day, slot, [], "2026-11-23 23:00"), "later");
  assert.equal(planNowLine({ at: "09:00", end: "10:00", place: "the bank", doing: "opening the shop" }), "at the bank: opening the shop, until 10:00");
});

/** A saturated, mid-light color of hue `h`, for the range test. */
function hslToHex(h: number): string {
  const c = 1;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

test("lives here: the toggle's writes go under the resident's own table, the interval as the Runtime runs it", () => {
  assert.deepEqual(livesOps(true, 120), [
    { op: "add", path: "/ether_hollow/lives_here", value: true },
    { op: "add", path: "/ether_hollow/checkin_minutes", value: 120 },
  ]);
  assert.deepEqual(livesOps(false, 60, "/ether_hollow/residents/moss/")[0], { op: "add", path: "/ether_hollow/residents/moss/lives_here", value: false });
  assert.deepEqual([...CHECKIN_CHOICES], [30, 60, 120, 240]);
  assert.equal(checkinEvery(0), 60);
  assert.equal(checkinEvery(undefined), 60);
  assert.equal(checkinEvery(5), 30);
  assert.equal(checkinEvery(9999), 240);
});

test("lives here: the check-ins a month are the owner's hours over the interval (all day without a grid)", () => {
  const none = gridFromLines([]);
  assert.deepEqual(stretchesOf(none), [[0, 7 * 24 * 60]], "no day on: every day all day");
  assert.equal(checkinsPerWeek(none, 60), 168);
  assert.equal(checkinsPerMonth(none, 60), 720);
  assert.equal(checkinsPerMonth(none, 30), 1440);
  assert.equal(checkinsPerMonth(none, 120), 360);
  assert.equal(checkinsPerMonth(none, 240), 180);
  const work = gridFromLines(["mon 09:00-17:00", "tue 09:00-17:00", "wed 09:00-17:00", "thu 09:00-17:00", "fri 09:00-17:00"]);
  assert.equal(checkinsPerWeek(work, 120), 20);
  assert.equal(checkinsPerMonth(work, 120), 86);
  assert.equal(checkinsPerWeek(gridFromLines(["mon 09:00-10:30"]), 60), 2, "the first one comes when the hours begin");
  // Sunday night into Monday morning is one stretch, as the Runtime joins it.
  assert.deepEqual(stretchesOf(gridFromLines(["sun 22:00-24:00", "mon 00:00-01:00"])), [[6 * 1440 + 22 * 60, 7 * 1440 + 60]]);
  assert.equal(everyThatFits(none, 300), 240);
  assert.equal(everyThatFits(none, 720), 60);
  assert.equal(everyThatFits(none, 100), null);
  assert.equal(everyThatFits(work, 100), 120);
  assert.equal(everyThatFits(work, 0), null);
});

test("lives here: the cost is said in plain words and warns when the budget runs out first", () => {
  const words = { cost: "About {n} check-ins a month.", fits: "That fits your {budget}.", over: "Your {budget} runs out around day {day}.", none: "Your budget is 0: no check-ins." };
  assert.deepEqual(livesCostLine(180, 300, words), { line: "About 180 check-ins a month. That fits your 300.", over: false });
  assert.deepEqual(livesCostLine(720, 300, words), { line: "About 720 check-ins a month. Your 300 runs out around day 12.", over: true });
  assert.deepEqual(livesCostLine(720, 0, words), { line: "About 720 check-ins a month. Your budget is 0: no check-ins.", over: true });
  assert.equal(livesCostLine(1440, 10, words).line.endsWith("day 1."), true, "never day 0");
});

test("a pace keeps it in town, sets how often it looks around and caps the month", () => {
  const ops = paceOps("daily", "/ether_hollow/residents/moss");
  const at = (key: string) => ops.find((o) => o.path === `/ether_hollow/residents/moss/${key}`)?.value;
  assert.equal(ops.length, 4);
  assert.equal(at("lives_here"), true);
  assert.equal(at("checkin_minutes"), 120);
  assert.equal(at("visits_month"), 250);
  assert.equal((at("hours") as string[])[0], "mon 08:00-22:00");
  assert.deepEqual(paceOps("calm", "/x", ["sat 10:00-12:00"]).find((o) => o.path === "/x/hours")?.value, ["sat 10:00-12:00"]);
});

test("the words on each pace are true, and its limit lasts the whole month with some over", () => {
  const grid = gridFromLines(paceOps("daily").find((o) => o.path.endsWith("/hours"))!.value as string[]);
  assert.deepEqual(PACES.map((p) => checkinsPerWeek(grid, p.every) / 7), [4, 7, 14]);
  for (const p of PACES) assert.ok(checkinsPerMonth(grid, p.every) * 1.1 < p.visits, p.id);
});

test("only a web address is opened as the town's page", () => {
  assert.ok(townPageOk("https://town.example/oauth/authorize?state=a"));
  assert.ok(!townPageOk("javascript:alert(1)"));
  assert.ok(!townPageOk("https://town.example/a b"));
});
