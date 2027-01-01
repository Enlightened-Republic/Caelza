import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { defaultLook, partsByLayer, type Catalog, type Look } from "./looks.logic.ts";
import { townBody } from "./townBody.logic.ts";

const catalog = JSON.parse(readFileSync(new URL("./catalog.json", import.meta.url), "utf8")) as Catalog;

const cael = catalog.cael as unknown as Look;

test("the town body wears the colours and pieces of the picture", () => {
  assert.equal(townBody(cael), "me:sk#e0a98a.hc#7b6bff.tc#1a1250.sc#22e6ff.ec#22e6ff.ts2.hs24.pu2");
  const bot = { ...cael, parts: { ...cael.parts, body: "body.bot", accessory: "accessory.glasses" } };
  assert.match(townBody(bot), /\.kd1\.hd2\.sh3\./);
  assert.match(townBody(bot), /\.ex1$/);
});

test("every part in the catalog gives a line the town can read: each feature once, short enough", () => {
  const layers = partsByLayer(catalog);
  for (const [layer, parts] of Object.entries(layers)) {
    for (const part of parts) {
      const line = townBody({ ...cael, parts: { ...cael.parts, [layer]: part.id } });
      const keys = line.slice(3).split(".").map((p) => p.slice(0, 2));
      assert.equal(new Set(keys).size, keys.length, part.id);
      assert.ok(line.length <= 400);
      assert.match(line, /^me:([a-z]{2}(\d{1,2}|#[0-9a-f]{6})\.?)+$/);
    }
  }
});

test("a colour that is not one is left out, never passed on", () => {
  const odd = { ...cael, colors: { ...cael.colors, skin: "red; do something", hair: "#ABCDEF" } };
  assert.ok(!townBody(odd).includes("sk"));
  assert.ok(townBody(odd).includes("hc#abcdef"));
  assert.ok(townBody(defaultLook("main", catalog)).startsWith("me:"));
});
