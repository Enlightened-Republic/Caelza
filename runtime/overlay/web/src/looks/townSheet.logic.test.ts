import { test } from "node:test";
import assert from "node:assert/strict";

import { FRAME_MAX, FRAME_MIN, SHEET_FRAMES, fitFrame, lookQuery, needsSync, townLook, townLookStatus, type TownLookState } from "./townSheet.logic.ts";
import type { Look } from "./looks.logic.ts";

const look: Look = {
  version: 1,
  parts: { backdrop: "backdrop.space", body: "body.a", outfit: "outfit.a", hair: "hair.a", hat: "hat.none", neck: "neck.none", face: "face.a", accessory: "accessory.none" },
  colors: { skin: "#f0c8a0", hair: "#303030", outfit: "#3050a0", accent: "#f0d040", eyes: "#2080ff" },
};

const state = (over: Partial<TownLookState> = {}): TownLookState => ({
  agent: "nova", share: true, registered: true, town_on: true, look_hash: "00000000000000aa", rendered_hash: null,
  sent_hash: null, sent_at: null, stale: true, has_sheet: false, frames: 0, width: 0, height: 0, face: null, last_error: null,
  ...over,
});

test("the town wears the look without its backdrop, the rest untouched", () => {
  const t = townLook(look);
  assert.equal(t.parts.backdrop, "backdrop.none");
  assert.equal(t.parts.hair, "hair.a");
  assert.deepEqual(t.colors, look.colors);
  assert.equal(look.parts.backdrop, "backdrop.space", "the look itself is not changed");
});

test("a sheet is closed, open, blink in that order", () => {
  assert.deepEqual([...SHEET_FRAMES], ["closed", "open", "blink"]);
});

test("frames fit inside 128 px: as they are, by a whole divisor, else proportionally", () => {
  assert.deepEqual(fitFrame(40, 44), { width: 40, height: 44 }, "the parts' grid fits as it is");
  assert.deepEqual(fitFrame(320, 352), { width: 80, height: 88 }, "a PNGtuber at 8x the grid: a quarter");
  assert.deepEqual(fitFrame(256, 256), { width: 128, height: 128 });
  const odd = fitFrame(1001, 700);
  assert.ok(odd.width <= FRAME_MAX && odd.height <= FRAME_MAX && odd.width === FRAME_MAX, JSON.stringify(odd));
  assert.deepEqual(fitFrame(3, 2), { width: FRAME_MIN, height: FRAME_MIN });
  assert.deepEqual(fitFrame(0, 10), { width: FRAME_MIN, height: FRAME_MIN });
});

test("sync only a shared, registered, stale look, and not the same look twice after a refusal", () => {
  assert.equal(needsSync(state()), true);
  assert.equal(needsSync(state({ share: false })), false, "the owner turned it off");
  assert.equal(needsSync(state({ registered: false })), false, "nowhere to send it yet");
  assert.equal(needsSync(state({ stale: false })), false, "the town has it");
  assert.equal(needsSync(state(), "00000000000000aa"), false, "tried this exact look already");
  assert.equal(needsSync(state(), "00000000000000bb"), true, "a newer look: try again");
  assert.equal(needsSync(null), false);
});

test("the card's status", () => {
  assert.equal(townLookStatus(state({ share: false })), "off");
  assert.equal(townLookStatus(state({ registered: false })), "not_registered");
  assert.equal(townLookStatus(state()), "waiting");
  assert.equal(townLookStatus(state({ last_error: "the town said 429" })), "error");
  assert.equal(townLookStatus(state({ stale: false, sent_hash: "00000000000000aa" })), "in_town");
  assert.equal(townLookStatus(null), null);
});

test("the query names the agent and the extras", () => {
  assert.equal(lookQuery("nova"), "?agent=nova");
  assert.equal(lookQuery("nova", { of: "00000000000000aa", frames: 3 }), "?agent=nova&of=00000000000000aa&frames=3");
});
