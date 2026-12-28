// node --experimental-strip-types --test src/lib/chatDoor.logic.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_DOOR, chatDoorPath, ownerAgentOf } from "./chatDoor.logic.ts";
import { SIMPLE_PLACES, simplePlaceFor } from "./simple.logic.ts";

test("Chat opens the chat with the owner's agent, not the Agents list", () => {
  assert.equal(chatDoorPath(["cael", "main"]), "/agent/main");
  assert.equal(chatDoorPath(["main"]), "/agent/main");
});

test("the guide is never taken for the owner's agent", () => {
  assert.equal(ownerAgentOf(["cael", "main"]), "main");
  assert.equal(ownerAgentOf(["cael", "ivy"]), "ivy");
  assert.equal(ownerAgentOf(["cael"]), null);
  assert.equal(chatDoorPath(["cael", "ivy", "rex"]), "/agent/ivy");
});

test("with only the guide there, Chat opens the guide", () => {
  assert.equal(chatDoorPath(["cael"]), "/agent/cael");
});

test("with no agent, or a list that could not be read, Chat falls back to the Agents list", () => {
  assert.equal(chatDoorPath([]), "/agents");
  assert.equal(chatDoorPath(null), "/agents");
});

test("an alias with odd characters is still a valid address", () => {
  assert.equal(chatDoorPath(["my agent"]), "/agent/my%20agent");
});

test("the Simple menu's Chat is the door, and stays lit on the chat and on the Agents list", () => {
  const chat = SIMPLE_PLACES.find((p) => p.label === "Chat");
  assert.equal(chat?.to, CHAT_DOOR);
  assert.equal(simplePlaceFor("/agent")?.label, "Chat");
  assert.equal(simplePlaceFor("/agent/main")?.label, "Chat");
  assert.equal(simplePlaceFor("/agents")?.label, "Chat");
});
