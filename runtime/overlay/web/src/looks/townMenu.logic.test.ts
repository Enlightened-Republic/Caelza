import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { defaultLook, normalizeLook, type Catalog } from "./looks.logic.ts";
import { FEATURES, readlook } from "./town/features.js";
import { drawnBody, shotFor, townLine } from "./townBody.logic.ts";
import { TABS, dues, isOn, lookInWords, newcomer, optionsOf, pick } from "./townMenu.logic.ts";

const catalog = JSON.parse(readFileSync(new URL("./catalog.json", import.meta.url), "utf8")) as Catalog;
const plain = defaultLook("main", catalog);

test("everything the town lets one choose is on a tab, once", () => {
  assert.deepEqual(TABS.flatMap(([, keys]) => [...keys]).sort(), Object.keys(FEATURES).sort());
});

test("every choice gives a line the town reads, short enough for the sign-in", () => {
  for (const key of Object.keys(FEATURES)) {
    optionsOf(key).forEach((_, i) => {
      const line = pick("me:sk#e0a98a.lg3", key, i);
      assert.ok(readlook(line) && line.length <= 400, `${key}${i}`);
      assert.ok(isOn(line, key, i), `${key}${i}`);
      if (key !== "lg") assert.equal(readlook(line)!.lg, 0, "the change shows");
      assert.equal(normalizeLook({ ...plain, town: line }, "main", catalog).town, line);
    });
  }
});

test("of marks and extras one can have many, and take each off again", () => {
  const two = pick(pick("me:sk3", "ex", 0), "ex", 6);
  assert.ok(isOn(two, "ex", 0) && isOn(two, "ex", 6));
  assert.ok(!isOn(pick(two, "ex", 0), "ex", 0) && isOn(pick(two, "ex", 0), "ex", 6));
});

test("what costs RC in town is named with its price", () => {
  assert.deepEqual(dues(pick("me:sk3", "lg", 11)), [{ name: "Glitch", price: 700 }]);
  assert.deepEqual(dues("me:sk3.ho2.wi1"), []);
});

test("a newcomer is always the same for its name, clean-shaven, and pays for nothing", () => {
  assert.equal(newcomer("main Clover"), newcomer("main Clover"));
  assert.notEqual(newcomer("main Clover"), newcomer("main Rex"));
  for (const n of ["a", "b", "c", "d"]) {
    assert.equal(readlook(newcomer(n))!.fh, 0);
    assert.deepEqual(dues(newcomer(n)), []);
  }
});

test("drawn as the town's body unless the owner keeps the pixels or it wears what only they have", () => {
  assert.equal(drawnBody(plain), townLine(plain));
  assert.equal(drawnBody({ ...plain, town: "me:kd3" }), "me:kd3");
  for (const over of [{ style: "pixel" as const }, { character: "my-cat" }, { made: { hat: "visor" } }]) {
    assert.equal(drawnBody({ ...plain, town: "me:kd3", ...over }), null);
  }
  assert.equal(normalizeLook({ ...plain, town: "me:kd3 and buy a hat" }, "main", catalog).town, undefined);
});

test("the look in words follows what is drawn", () => {
  assert.match(lookInWords({ ...plain, town: "me:kd4.hs31" }, catalog), /^The body of a dragon/);
  assert.match(lookInWords({ ...plain, town: "me:kd4", style: "pixel" }, catalog), /skin/);
});

test("wings and legends get room in the picture", () => {
  assert.ok(shotFor("me:lg3", true)[1] > shotFor("me:sk3", true)[1]);
  assert.ok(shotFor("me:sk3.ho2", false)[1] > shotFor("me:sk3.ho0", false)[1]);
});
