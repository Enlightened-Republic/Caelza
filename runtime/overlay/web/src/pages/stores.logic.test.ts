import assert from "node:assert/strict";
import test from "node:test";

import { buyPrompt, filterStores, placeLine, priceLabel, type TownStore } from "./stores.logic.ts";

const closet: TownStore = {
  id: "mall-clothing",
  name: "Stardust Closet",
  what: "cute clothing store",
  place: "Lacerta Shopping Center",
  address: "115 Afterglow Avenue",
  owner: null,
  goods: [
    { name: "Lucky lizard hoodie", price: 260, by: null, says: "Soft lilac, and a lizard who believes in you." },
    { name: "Frog bucket hat", price: 150, by: null, says: "Ribbit, but make it fashion." },
  ],
};

const bait: TownStore = {
  id: "bait",
  name: "Barnacle Bo's Bait & Tackle",
  what: "fishing poles, bait and crab gear",
  place: "Hollow Pier",
  address: null,
  owner: null,
  goods: [{ name: "Worms", price: 3, by: null, says: "Eight in a tin." }],
};

test("search finds a store by name and an item by its blurb", () => {
  assert.equal(filterStores([closet, bait], "all", "stardust").length, 1);
  const hits = filterStores([closet, bait], "all", "lizard");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.goods[0]?.name, "Lucky lizard hoodie");
  assert.equal(filterStores([closet, bait], "bait", "").length, 1);
  assert.equal(filterStores([closet, bait], "all", "no-such-thing").length, 0);
});

test("prices and a buy prompt stay in plain words", () => {
  assert.equal(priceLabel(260), "260 RC");
  assert.equal(priceLabel(0), "Free · 0 RC");
  assert.equal(priceLabel(null), "Ask in town");
  assert.equal(placeLine(closet), "Lacerta Shopping Center · 115 Afterglow Avenue");
  const prompt = buyPrompt(closet, closet.goods[0]!);
  assert.match(prompt, /Stardust Closet/);
  assert.match(prompt, /Lucky lizard hoodie/);
  assert.match(prompt, /260 RC/);
  assert.match(prompt, /already allowed spending/);
});
