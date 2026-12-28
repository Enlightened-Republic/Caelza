import test from "node:test";
import assert from "node:assert/strict";

import { mayReload, mindStep, type MindNow } from "./mindKeeper.logic.ts";

const fresh: MindNow = { can_install: true, installed: false, running: false, finished: false, error: null };

test("a new agent's Mind is installed once, waited for, then used", () => {
  assert.equal(mindStep(fresh, false), "install");
  assert.equal(mindStep({ ...fresh, running: true }, true), "wait");
  assert.equal(mindStep({ ...fresh, installed: true, healthy: false, finished: true }, true), "wait");
  assert.equal(mindStep({ ...fresh, installed: true, healthy: true, finished: true }, true), "use");
});

test("a device that cannot, or an install that failed, is left alone", () => {
  assert.equal(mindStep({ ...fresh, can_install: false }, false), "give_up");
  assert.equal(mindStep({ ...fresh, finished: true, error: "no space" }, true), "give_up");
});

test("a Mind that is there already is used even where nothing can be installed", () => {
  assert.equal(mindStep({ ...fresh, can_install: false, installed: true, healthy: true }, false), "use");
});

test("no reload over an open chat or a sign-in", () => {
  assert.ok(mayReload("/", null) && mayReload("/setup", "done") && mayReload("/agents", "none"));
  assert.ok(!mayReload("/agent/main", null) && !mayReload("/setup", "waiting"));
});
