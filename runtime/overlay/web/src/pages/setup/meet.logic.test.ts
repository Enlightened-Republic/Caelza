import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_ALIAS,
  GUIDE_ALIAS,
  existingAgent,
  keptKey,
  mayCreate,
  meetPath,
  meetRedirect,
  meetTarget,
  needsMeeting,
  ownAgents,
  setupMode,
} from "./meet.logic.ts";

test("the owner's agents leave Cael out", () => {
  assert.deepEqual(ownAgents(["main", "cael"]), ["main"]);
  assert.deepEqual(ownAgents(["cael"]), []);
  assert.deepEqual(ownAgents([]), []);
});

test("Setup edits the agent that is there: main first, else the owner's first", () => {
  assert.equal(existingAgent(["cael", "main"]), DEFAULT_ALIAS);
  assert.equal(existingAgent(["juniper", "main"]), "main");
  assert.equal(existingAgent(["juniper", "cael"]), "juniper");
  assert.equal(existingAgent(["cael"]), null, "Cael alone is a fresh install");
  assert.equal(existingAgent([]), null);
});

test("the mode: unknown until the Runtime answers, create when fresh, edit when an agent exists", () => {
  assert.equal(setupMode(null), "unknown");
  assert.equal(setupMode(undefined), "unknown");
  assert.equal(setupMode([]), "create");
  assert.equal(setupMode([GUIDE_ALIAS]), "create");
  // The phone's own first run: main and Cael, made before the dashboard loads.
  assert.equal(setupMode(["main", "cael"]), "edit");
});

test("no duplicate: with an agent there, a new one only on an explicit, confirmed Add another", () => {
  const no = { asked: false, confirmed: false };
  assert.equal(mayCreate("create", no), true, "a fresh install makes its agent");
  assert.equal(mayCreate("edit", no), false, "Setup on a phone never makes main2 by itself");
  assert.equal(mayCreate("edit", { asked: true, confirmed: false }), false, "Cancel in the dialog makes nothing");
  assert.equal(mayCreate("edit", { asked: false, confirmed: true }), false);
  assert.equal(mayCreate("edit", { asked: true, confirmed: true }), true);
  assert.equal(mayCreate("unknown", { asked: true, confirmed: true }), false, "never before the agents are known");
});

test("an agent needs meeting until its owner gives it a name", () => {
  assert.equal(needsMeeting("main", undefined, false), true, "no Name line");
  assert.equal(needsMeeting("main", "", false), true);
  assert.equal(needsMeeting("main", "main", false), true, "the Runtime's template names it main");
  assert.equal(needsMeeting("main", " main ", false), true);
  assert.equal(needsMeeting("main", "Main", false), false, "typed by the owner");
  assert.equal(needsMeeting("main", "Juniper", false), false);
  assert.equal(needsMeeting("main", "main", true), false, "the owner kept it as it is");
  assert.equal(needsMeeting(GUIDE_ALIAS, undefined, false), false, "Cael is never met here");
});

test("Home sends the owner to meet the one unnamed agent, and nowhere else", () => {
  const names: Record<string, string> = { main: "main", juniper: "Juniper" };
  const nameOf = (a: string) => names[a];
  const never = () => false;
  assert.equal(meetRedirect(["main", "cael"], nameOf, never, false), meetPath("main"));
  assert.equal(meetPath("main"), "/setup?meet=main");
  assert.equal(meetRedirect(null, nameOf, never, false), null, "agents not read yet");
  assert.equal(meetRedirect(["main", "cael"], () => undefined, never, false), null, "the name has not answered yet");
  assert.equal(meetRedirect(["main", "cael"], nameOf, never, true), null, "not now, in this visit");
  assert.equal(meetRedirect(["main", "cael"], nameOf, (a) => a === "main", false), null, "kept");
  assert.equal(meetRedirect(["juniper", "cael"], nameOf, never, false), null, "named already");
  assert.equal(meetRedirect(["main", "juniper"], nameOf, never, false), null, "more than one agent: the owner chose");
  assert.equal(meetRedirect(["cael"], nameOf, never, false), null, "a fresh install goes to Setup on its own");
});

test("?meet= picks one of the owner's agents, never Cael or a stranger", () => {
  assert.equal(meetTarget(["main", "cael", "juniper"], "juniper"), "juniper");
  assert.equal(meetTarget(["main", "cael"], "cael"), "main");
  assert.equal(meetTarget(["main", "cael"], "nobody"), "main");
  assert.equal(meetTarget(["main", "cael"], null), "main");
  assert.equal(meetTarget(["cael"], "main"), null);
  assert.equal(meetTarget(null, "main"), null);
  assert.equal(keptKey("main"), "caelza.meet.kept.main");
});
