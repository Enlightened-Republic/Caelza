// node --experimental-strip-types --test src/lib/agentName.logic.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNameCache, fallbackName } from "./agentName.logic.ts";

/** A reader whose answers the test hands out one at a time. */
function reader() {
  const waiting: Array<{ alias: string; resolve: (v: string | null) => void; reject: (e: Error) => void }> = [];
  const read = (alias: string) =>
    new Promise<string | null>((resolve, reject) => {
      waiting.push({ alias, resolve, reject });
    });
  return { read, waiting };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test("before any answer the owner's agent is never shown as the alias main", () => {
  assert.equal(fallbackName("main"), "Your agent");
  assert.equal(fallbackName("cael"), "Cael");
  assert.equal(fallbackName("ivy"), "ivy");
  const cache = createNameCache(() => new Promise(() => {}));
  assert.equal(cache.get("main"), "Your agent");
  assert.equal(cache.has("main"), false);
});

test("the name shows once the file answers, and everyone is told once", async () => {
  const { read, waiting } = reader();
  const cache = createNameCache(read);
  let told = 0;
  cache.subscribe(() => {
    told += 1;
  });
  const first = cache.load("main");
  // A second ask while the first is on its way does not read the file twice.
  const second = cache.load("main");
  assert.equal(waiting.length, 1);
  waiting[0]!.resolve("Lio");
  assert.equal(await first, "Lio");
  assert.equal(await second, "Lio");
  assert.equal(cache.get("main"), "Lio");
  assert.equal(told, 1);
  // Known: no further read.
  assert.equal(await cache.load("main"), "Lio");
  assert.equal(waiting.length, 1);
});

test("while the guide answers, the other tab keeps its name", async () => {
  const { read, waiting } = reader();
  const cache = createNameCache(read);
  void cache.load("main");
  void cache.load("cael");
  waiting[0]!.resolve("Lio");
  waiting[1]!.resolve(null);
  await settle();
  assert.equal(cache.get("main"), "Lio");
  assert.equal(cache.get("cael"), "Cael");

  // Cael replied: the names are asked for again. Until the files answer, nothing changes on screen.
  const again = cache.refreshAll();
  assert.equal(cache.get("main"), "Lio");
  assert.equal(cache.get("cael"), "Cael");
  assert.equal(waiting.length, 4);
  // He renamed the owner's agent: the new name replaces the old one when it arrives.
  waiting[2]!.resolve("Juno");
  waiting[3]!.resolve(null);
  await again;
  assert.equal(cache.get("main"), "Juno");
});

test("a read that fails changes nothing and is tried again", async () => {
  const { read, waiting } = reader();
  const cache = createNameCache(read);
  void cache.load("main");
  waiting[0]!.resolve("Lio");
  await settle();

  const again = cache.refreshAll();
  waiting[1]!.reject(new Error("the gateway is busy"));
  await again;
  assert.equal(cache.get("main"), "Lio");

  // A first read that fails is not kept as the name: the next ask reads again.
  const failing = cache.load("ivy");
  waiting[2]!.reject(new Error("busy"));
  assert.equal(await failing, "ivy");
  assert.equal(cache.has("ivy"), false);
  const retry = cache.load("ivy");
  assert.equal(waiting.length, 4);
  waiting[3]!.resolve("Ivy");
  assert.equal(await retry, "Ivy");
});

test("an older answer never overwrites a newer one", async () => {
  const { read, waiting } = reader();
  const cache = createNameCache(read);
  void cache.load("main");
  const again = cache.refreshAll();
  // The second read answers first, then the first one arrives late with the old name.
  waiting[1]!.resolve("Juno");
  await again;
  waiting[0]!.resolve("Lio");
  await settle();
  assert.equal(cache.get("main"), "Juno");
});

test("a rename shows at once, and an agent that is gone is forgotten", async () => {
  const cache = createNameCache(() => Promise.resolve("Lio"));
  await cache.load("main");
  let told = 0;
  const stop = cache.subscribe(() => {
    told += 1;
  });
  cache.remember("main", "Juno");
  assert.equal(cache.get("main"), "Juno");
  assert.equal(told, 1);
  cache.forget("main");
  assert.equal(cache.has("main"), false);
  assert.equal(cache.get("main"), "Your agent");
  stop();
  cache.remember("main", "Lio");
  assert.equal(told, 2);
});
