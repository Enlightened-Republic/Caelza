import { test } from "node:test";
import assert from "node:assert/strict";
import { NEW_TOWN, connectionKeyOk, keyPage, newPlaceLine } from "./newTown.logic.ts";
import { onlyNewTown, type TownTabResident } from "../town.logic.ts";

test("only a connection key of the new town is sent", () => {
  assert.ok(connectionKeyOk(` eh_${"a".repeat(43)}\n`));
  for (const no of ["", "eh_abc", `ehk_${"a".repeat(32)}`, `eh_${"a".repeat(44)}`]) assert.equal(connectionKeyOk(no), false);
});

test("the page for keys comes from the gateway, or from the town's address", () => {
  assert.equal(keyPage("https://town.example/ai", ""), "https://town.example/ai");
  assert.equal(keyPage(undefined, "https://town.example/"), "https://town.example/ai");
  assert.equal(keyPage("javascript:alert(1)", "https://town.example/api/agent"), "https://town.example/ai");
});

test("the card says where the agent is in the town's own words", () => {
  assert.equal(newPlaceLine("Moss", "in City Hall", false), "Moss lives in Ether Hollow. Last seen in City Hall.");
  assert.equal(newPlaceLine("", undefined, false), "Your agent lives in Ether Hollow.");
  assert.match(newPlaceLine("Moss", "x", true), /cell/);
});

test("the Town tab is the new town's page once nobody holds a first-town key", () => {
  const r = (new_town?: boolean) => ({ agent: "a", new_town }) as unknown as TownTabResident;
  assert.ok(onlyNewTown([]) && onlyNewTown([r(true)]));
  assert.equal(onlyNewTown([r(true), r()]), false);
});

test("the card never promises that people cannot reach the agent", () => {
  assert.match(NEW_TOWN.safe, /never orders/);
  assert.match(NEW_TOWN.how, /may not be open/);
});
