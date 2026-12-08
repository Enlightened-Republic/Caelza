import assert from "node:assert/strict";
import test from "node:test";

import { CAEL_AGENTS, CAEL_IDENTITY, CAEL_USER, GUIDE, GUIDE_PROFILE, guideProfileOps } from "./cael.logic.ts";
import { parseName } from "./identity.logic.ts";

test("Cael's files: his card names him, his USER.md never says User, his AGENTS.md says he uses no tools", () => {
  assert.equal(GUIDE, "cael");
  assert.equal(parseName(CAEL_IDENTITY), "Cael");
  assert.ok(CAEL_IDENTITY.includes("he/him") && CAEL_IDENTITY.includes("does nothing for them"));
  assert.ok(CAEL_USER.includes("I don't know my owner's name yet") && CAEL_USER.includes('never "User"'));
  assert.equal(CAEL_USER.includes("**Name:** User"), false);
  assert.ok(CAEL_AGENTS.includes("I use no tools and change nothing myself"));
  for (const text of [CAEL_IDENTITY, CAEL_AGENTS]) assert.equal(text.includes("shape_agent"), false);
});

test("guideProfileOps: Cael has no tools (read-only, deny_all_tools on, nothing allowed or pre-approved)", () => {
  assert.deepEqual(guideProfileOps(), [
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/level`, value: "readonly" },
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/deny_all_tools`, value: true },
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/allowed_tools`, value: [] },
    { op: "add", path: `/risk_profiles/${GUIDE_PROFILE}/auto_approve`, value: [] },
  ]);
  assert.equal(GUIDE_PROFILE, "guide");
});
