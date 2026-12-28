// node --experimental-strip-types --test src/lib/backClose.logic.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBackStack, shouldTryEscape } from "./backClose.logic.ts";

test("with nothing open, Back is the page's", () => {
  const stack = createBackStack();
  assert.equal(stack.back(), false);
  assert.equal(stack.size(), 0);
});

test("Back closes an open sheet and the page stays", () => {
  const stack = createBackStack();
  let open = true;
  stack.open(() => {
    open = false;
  });
  assert.equal(stack.back(), true);
  assert.equal(open, false);
  // The next Back has nothing to close, so it goes to the page before.
  assert.equal(stack.back(), false);
});

test("the newest thing closes first", () => {
  const stack = createBackStack();
  const closed: string[] = [];
  stack.open(() => closed.push("settings"));
  stack.open(() => closed.push("report a problem"));
  assert.equal(stack.back(), true);
  assert.deepEqual(closed, ["report a problem"]);
  assert.equal(stack.back(), true);
  assert.deepEqual(closed, ["report a problem", "settings"]);
  assert.equal(stack.back(), false);
});

test("a sheet closed by its own button is not closed again by Back", () => {
  const stack = createBackStack();
  let closes = 0;
  const done = stack.open(() => {
    closes += 1;
  });
  done();
  done();
  assert.equal(stack.size(), 0);
  assert.equal(stack.back(), false);
  assert.equal(closes, 0);
});

test("closing one in the middle leaves the others in order", () => {
  const stack = createBackStack();
  const closed: string[] = [];
  stack.open(() => closed.push("a"));
  const doneB = stack.open(() => closed.push("b"));
  stack.open(() => closed.push("c"));
  doneB();
  assert.equal(stack.back(), true);
  assert.equal(stack.back(), true);
  assert.deepEqual(closed, ["c", "a"]);
});

test("a dialog that never said it was open gets one Escape, and cannot trap Back", () => {
  const dialog = { id: "some dialog" };
  // Nothing on screen: Back is the page's.
  assert.equal(shouldTryEscape(null, null), false);
  // A dialog on screen: send it Escape.
  assert.equal(shouldTryEscape(dialog, null), true);
  // The same dialog is still there after Escape: let Back through.
  assert.equal(shouldTryEscape(dialog, dialog), false);
  // A different dialog gets its own try.
  assert.equal(shouldTryEscape({ id: "another" }, dialog), true);
});

test("a layer that throws while closing does not block the next Back", () => {
  const stack = createBackStack();
  stack.open(() => {
    throw new Error("already gone");
  });
  assert.equal(stack.back(), true);
  assert.equal(stack.back(), false);
});
