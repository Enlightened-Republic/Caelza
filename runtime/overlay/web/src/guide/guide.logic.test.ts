import assert from "node:assert/strict";
import test from "node:test";

// The written answers and the think stripping run with the guide's suite (the web package.json lists this file).
import "./instant.logic.test.ts";
import "../lib/think.logic.test.ts";
// ...and what the top bar keeps doing for a new agent.
import "../lib/mindKeeper.logic.test.ts";

import { nextRoute, questionOk, screenKeys, screenOf } from "./guide.logic.ts";

test("every route is a screen the help explains", () => {
  assert.equal(screenOf("/"), "home");
  assert.equal(screenOf("/agents"), "agents");
  assert.equal(screenOf("/agent/main"), "agent");
  assert.equal(screenOf("/agent/main/workspace"), "agent");
  assert.equal(screenOf("/looks/cael"), "looks");
  assert.equal(screenOf("/connect"), "connect");
  assert.equal(screenOf("/setup"), "setup");
  assert.equal(screenOf("/setup/providers"), "config", "the config explorer's deep link");
  assert.equal(screenOf("/config/agents/main"), "config");
  assert.equal(screenOf("/acp-console"), "acp");
  assert.equal(screenOf("/ACP-Console"), "acp");
  assert.equal(screenOf("/sops/new"), "sops");
  assert.equal(screenOf("/nope"), "other");
  assert.deepEqual(screenKeys("bodies"), { text: "guide.screen_bodies", next: "guide.next_bodies" });
  for (const s of ["home", "bodies", "memory", "procedures", "agents", "agent", "looks", "shop", "connect", "setup", "quickstart", "config", "tools", "skills", "sops", "runs", "integrations", "plugins", "cron", "dashboard", "logs", "pairing", "doctor", "canvas", "acp", "other"] as const) {
    assert.ok(nextRoute(s)?.startsWith("/"), s);
  }
});

test("a question is a line of text", () => {
  assert.ok(questionOk("hi") && !questionOk("   ") && !questionOk("x".repeat(2001)));
});
