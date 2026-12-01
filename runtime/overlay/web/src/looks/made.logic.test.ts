import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  BUST,
  FORMAT,
  INKS,
  KEY_COLORS,
  SLOT_LAYER,
  STAND,
  TOWN,
  blank,
  blankStand,
  dropColor,
  fill,
  forSaving,
  inked,
  listingText,
  mirror,
  newItem,
  paint,
  rcToUsd,
  rowsToRgba,
  saleState,
  shift,
  slug,
  standable,
  validateItem,
  wearMade,
  wearable,
  withSlot,
  type MadeItem,
} from "./made.logic.ts";
import { KEYS, cleanMade, lookEquals, wearCharacter, type Look } from "./looks.logic.ts";

// looks/made_fixture.json, copied beside this file (tests/test_make.py keeps the copies equal).
const fixture = (): MadeItem => JSON.parse(readFileSync(new URL("./made_fixture.json", import.meta.url), "utf8"));

test("the fixture is a good item, as it is for made.py and the Runtime", () => {
  assert.deepEqual(validateItem(fixture()), []);
  assert.equal(fixture().format, FORMAT);
});

test("the key colours are the renderer's keys, so a made item is never recoloured by accident", () => {
  const keys = Object.values(KEYS).flatMap((tones) => Object.values(tones)).map(([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
  assert.deepEqual([...KEY_COLORS].sort(), [...keys].sort());
  const bad = { ...fixture(), palette: ["#fa0101", "#147a99", "#eafcff"] };
  assert.ok(validateItem(bad).some((e) => e.includes("key colours")));
});

test("bad items say what is wrong, like made.py", () => {
  const f = fixture();
  assert.ok(validateItem({ ...f, slot: "wings" }).some((e) => e.startsWith("slot:")));
  assert.ok(validateItem({ ...f, layer: "outfit" }).some((e) => e.startsWith("layer:")));
  assert.ok(validateItem({ ...f, bust: ["x".repeat(40), ...f.bust!.slice(1)] }).some((e) => e.includes("row 0 uses")));
  assert.ok(validateItem({ ...f, bust: null, town: null }).some((e) => e.startsWith("draw it")));
  assert.ok(validateItem({ ...f, slot: "feet", layer: null }).some((e) => e.startsWith("bust: feet")));
  assert.ok(validateItem({ ...f, price_rc: 0 }).some((e) => e.startsWith("price_rc")));
  assert.ok(validateItem({ ...f, bust: blank(BUST.width, BUST.height) }).some((e) => e.includes("nothing is drawn")));
  assert.ok(validateItem({ ...f, town: { ...f.town!, anchor: { ...f.town!.anchor, up: [0, 400] } } }).some((e) => e.startsWith("town.anchor.up")));
});

test("every slot is worn on a Looks layer except the feet", () => {
  assert.equal(SLOT_LAYER.head_top, "hat");
  assert.equal(SLOT_LAYER.torso_over, "outfit");
  assert.equal(SLOT_LAYER.neck, "neck", "a made choker or scarf goes on the neck, so shades stay on");
  assert.equal(SLOT_LAYER.feet, null);
  const shoes = withSlot(fixture(), "feet");
  assert.equal(shoes.bust, null);
  assert.equal(shoes.layer, null);
  assert.equal(wearable(shoes), false);
  assert.equal(wearable(fixture()), true);
});

/** Trousers: a band across the legs' rows, in ink 1. */
function trousers(): MadeItem {
  const stand = blankStand();
  stand[3] = ".".repeat(14) + "1".repeat(12) + ".".repeat(14);
  return { ...fixture(), id: "red-trousers", name: "Red Trousers", slot: "legs", layer: null, bust: null, town: null, stand };
}

test("trousers and shoes are drawn on a standing piece, 40 x 17, legs above shoes", () => {
  assert.equal(SLOT_LAYER.legs, null);
  assert.deepEqual(validateItem(trousers()), []);
  const shoes = { ...trousers(), slot: "feet" as const, stand: blankStand() };
  shoes.stand![15] = ".".repeat(12) + "1".repeat(16) + ".".repeat(12);
  assert.deepEqual(validateItem(shoes), []);
  assert.ok(validateItem({ ...shoes, stand: trousers().stand }).some((e) => e.startsWith("stand: a legs item draws rows 0-13")), "shoes keep to rows 14-16");
  assert.ok(validateItem({ ...trousers(), stand: shoes.stand }).some((e) => e.startsWith("stand: a legs item draws rows 0-13")), "trousers keep to rows 0-13");
  assert.ok(validateItem({ ...trousers(), stand: blankStand() }).some((e) => e.includes("nothing is drawn")));
  assert.ok(validateItem({ ...trousers(), bust: fixture().bust }).some((e) => e.startsWith("bust: feet")));
  assert.ok(validateItem({ ...trousers(), town: fixture().town }).some((e) => e.startsWith("town: ER Studio v2 has no legs")));
  assert.ok(validateItem({ ...fixture(), stand: trousers().stand }).some((e) => e.startsWith("stand: only a legs or feet")));
  assert.equal(STAND.height, 17);
});

test("a legs or feet item is worn on the town's sheet, not on a Looks layer", () => {
  const legs = trousers();
  assert.equal(wearable(legs), false);
  assert.equal(standable(legs), true);
  assert.deepEqual(wearMade(undefined, legs), { legs: "red-trousers" });
  assert.deepEqual(wearMade({ hat: "neon-visor", legs: "red-trousers" }, null, "legs"), { hat: "neon-visor" });
  const swapped = withSlot(legs, "head_top");
  assert.equal(swapped.stand, null, "a hat has no standing piece");
  assert.ok(swapped.bust !== null);
  const back = withSlot(fixture(), "legs");
  assert.equal(back.bust, null);
  assert.equal(back.town, null);
  assert.ok(back.stand && inked(back.stand) === 0, "a fresh legs item gets an empty standing piece");
  assert.equal("stand" in forSaving(back), false, "nothing drawn is not saved");
  assert.deepEqual(cleanMade({ legs: "red-trousers", feet: "boots", body: "x" }), { legs: "red-trousers", feet: "boots" });
});

test("painting, filling, mirroring and shifting stay on the grid", () => {
  let rows = blank(4, 3);
  rows = paint(rows, 1, 1, "2");
  assert.deepEqual(rows, ["....", ".2..", "...."]);
  assert.deepEqual(paint(rows, 9, 9, "1"), rows);
  assert.deepEqual(fill(rows, 0, 0, "1"), ["1111", "1211", "1111"]);
  assert.deepEqual(mirror(rows), ["....", "..2.", "...."]);
  assert.deepEqual(shift(rows, 1, -1), ["..2.", "....", "...."]);
  assert.deepEqual(dropColor(["123"], 0), [".12"]);
  assert.equal(inked(rows), 1);
});

test("the pixels come out in the palette's colours", () => {
  const px = rowsToRgba(["1.", ".2"], ["#ff0000", "#00ff00"], 2, 2);
  assert.deepEqual([...px], [255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 255]);
  assert.equal(rowsToRgba(fixture().bust!, fixture().palette, BUST.width, BUST.height).length, 40 * 44 * 4);
  assert.equal(INKS.length, 8);
});

test("ids are made.py's slugs", () => {
  assert.equal(slug("Neon Visor!"), "neon-visor");
  assert.equal(slug("Neon Visor", ["neon-visor"]), "neon-visor-2");
  assert.equal(slug("  --  "), "item");
});

test("an item is saved without the views nobody drew", () => {
  const item = newItem("main", "Nova");
  assert.equal(item.maker.agent, "main");
  assert.deepEqual(validateItem(forSaving(item)).filter((e) => e.startsWith("draw it")).length, 1);
  const drawn = { ...item, bust: fixture().bust, town: { down: blank(TOWN.width, TOWN.height), left: blank(TOWN.width, TOWN.height), up: blank(TOWN.width, TOWN.height), anchor: { down: [0, 0], left: [0, 0], up: [0, 0] } } } as MadeItem;
  const saved = forSaving(drawn);
  assert.equal(saved.town, null);
  assert.deepEqual(validateItem(saved), []);
});

test("the town listing says the same as the tool and made.py", () => {
  const { title, description } = listingText(fixture());
  assert.equal(title, "Neon Visor");
  assert.equal(description, "A band of light across the brow, for late nights in town. A wearable hat made by Nova in Caelza.");
  assert.equal(rcToUsd(150), "$1.50");
});

test("the sale is the owner's yes, then the listing", () => {
  assert.deepEqual(saleState(fixture()), { kind: "none" });
  assert.deepEqual(saleState({ ...fixture(), sale: { approved_rc: 150 } }), { kind: "approved", rc: 150 });
  assert.deepEqual(saleState({ ...fixture(), sale: { approved_rc: 150, listing: "l1" } }), { kind: "listed", rc: 150, listing: "l1" });
});

test("a look keeps what it wears of the made items, layers and ids only", () => {
  assert.deepEqual(cleanMade({ hat: "neon-visor", body: "x", outfit: "../up" }), { hat: "neon-visor" });
  assert.equal(cleanMade({}), undefined);
  const base = { version: 1, parts: {}, colors: {} } as unknown as Look;
  assert.equal(lookEquals({ ...base, made: { hat: "a" } } as Look, base), false);
  assert.deepEqual(wearCharacter({ ...base, made: { hat: "a" } } as Look, "c").made, { hat: "a" });
});

test("wearing puts the item on its layer and taking it off leaves nothing behind", () => {
  const on = wearMade(undefined, fixture());
  assert.deepEqual(on, { hat: "neon-visor" });
  assert.equal(wearMade(on, null, "hat"), undefined);
});
