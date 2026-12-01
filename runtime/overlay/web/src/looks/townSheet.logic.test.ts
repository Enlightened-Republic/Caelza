import { test } from "node:test";
import assert from "node:assert/strict";

import { FRAME_MAX, FRAME_MIN, SHEET_FRAMES, SHEET_VERSION, STAND_ROWS, fitFrame, lookQuery, needsSync, standUp, townLook, townLookStatus, type TownLookState } from "./townSheet.logic.ts";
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

/** A 40 x 44 bust: a jacket across the last rows from x 4 to 35 (outline at both ends), a tie in the middle. */
function bust(): Uint8ClampedArray {
  const w = 40, h = 44, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 30; y < h; y++) {
    for (let x = 4; x <= 35; x++) {
      const i = (y * w + x) * 4;
      const c = x === 4 || x === 35 ? [13, 8, 32] : x === 19 || x === 20 ? [34, 230, 255] : [18, 14, 34];
      d[i] = c[0]!; d[i + 1] = c[1]!; d[i + 2] = c[2]!; d[i + 3] = 255;
    }
  }
  return d;
}

const px = (d: Uint8ClampedArray, w: number, x: number, y: number) => Array.from(d.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));

test("in town the bust stands: the rest of the figure under it, the bust untouched", () => {
  const src = bust();
  const s = standUp(src, 40, 44, { skin: "#f0c8a0", outfit: "#3050a0" });
  assert.equal(s.width, 40);
  assert.equal(s.height, 44 + STAND_ROWS);
  assert.ok(s.height <= FRAME_MAX, "the town still takes it");
  assert.deepEqual(Array.from(s.data.subarray(0, 40 * 44 * 4)), Array.from(src), "the head and shoulders are the Looks bust");
  assert.deepEqual(px(s.data, 40, 19, 44), [34, 230, 255, 255], "the tie runs on down the torso");
  assert.deepEqual(px(s.data, 40, 6, 44 + 6), [240, 200, 160, 255], "a hand at the end of the arm, in the skin colour");
  const bottomRow = Array.from({ length: 40 }, (_, x) => px(s.data, 40, x, s.height - 1)[3]);
  assert.ok(bottomRow.some((a) => a === 255), "it reaches the ground");
  const legs = Array.from({ length: 40 }, (_, x) => px(s.data, 40, x, 44 + 15)).filter((p) => p[3] === 255 && !(p[0] === 13 && p[1] === 8 && p[2] === 32));
  assert.ok(legs.length >= 10, "two legs in trousers");
  assert.deepEqual(standUp(src, 40, 44, { skin: "#f0c8a0", outfit: "#3050a0" }).data, s.data, "the same bust, the same body: the three frames match");
});

test("a made legs item and a made feet item are drawn over bare legs and feet", () => {
  const src = bust();
  const colors = { skin: "#f0c8a0", outfit: "#3050a0" };
  const plain = standUp(src, 40, 44, colors);
  const piece = (rows: Record<number, [number, number, number]>) => {
    const d = new Uint8ClampedArray(40 * 17 * 4);
    for (const [r, c] of Object.entries(rows)) {
      for (let x = 12; x < 28; x++) {
        const i = (Number(r) * 40 + x) * 4;
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
      }
    }
    return d;
  };
  const legs = piece({ 3: [200, 40, 40] });
  const feet = piece({ 15: [40, 200, 40] });
  const worn = standUp(src, 40, 44, colors, { legs, feet });
  assert.equal(worn.height, plain.height, "the figure is as tall as before");
  assert.deepEqual(Array.from(worn.data.subarray(0, 40 * 52 * 4)), Array.from(plain.data.subarray(0, 40 * 52 * 4)), "the bust and the torso are untouched");
  assert.deepEqual(px(worn.data, 40, 19, 44 + 8 + 3), [200, 40, 40, 255], "the trousers' pixel is where the legs are");
  assert.deepEqual(px(worn.data, 40, 19, 44 + 8 + 15), [40, 200, 40, 255], "the shoe's pixel is where the shoes are");
  const bare = px(worn.data, 40, 15, 44 + 8 + 5);
  assert.ok(bare[0]! > 200 && bare[1]! > 150, "skin, not the plain trousers");
  assert.notDeepEqual(px(plain.data, 40, 15, 44 + 8 + 5), bare, "the plain trousers gave way");
  const onlyShoes = standUp(src, 40, 44, colors, { feet });
  assert.deepEqual(px(onlyShoes.data, 40, 15, 44 + 8 + 5), px(plain.data, 40, 15, 44 + 8 + 5), "shoes alone leave the plain trousers");
});

test("a bust with nothing to stand on comes back as it is", () => {
  const empty = new Uint8ClampedArray(40 * 44 * 4);
  const s = standUp(empty, 40, 44);
  assert.equal(s.height, 44);
  assert.equal(s.data, empty);
});

test("the sheet version is the gateway's (a new way of drawing sends every look again)", () => {
  assert.equal(SHEET_VERSION, "town-sheet/2");
});