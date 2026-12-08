import assert from "node:assert/strict";
import test from "node:test";

import { stripThink } from "./think.logic.ts";

test("a lone closing tag: what came before it was thinking (the Revvl reply)", () => {
  assert.equal(stripThink("</think>\n\nI tried to shape the agent."), "I tried to shape the agent.");
  assert.equal(stripThink("Okay, the user wants to know.\n</think>\nCaelza is an app."), "Caelza is an app.");
});

test("a whole block goes, the words around it stay", () => {
  assert.equal(stripThink("<think>let me see</think>Hello there"), "Hello there");
  assert.equal(stripThink("A <think>x</think>B<think>y</think> C"), "A B C");
  assert.equal(stripThink("<THINK>\nhmm\n</Think>\nHi"), "Hi");
});

test("an unclosed block hides the rest until it closes (a streaming reply)", () => {
  assert.equal(stripThink("<think>still thinking about"), "");
  assert.equal(stripThink("Sure. <think>hmm"), "Sure. ");
});

test("an empty block (a chat template's 'no thinking') is invisible", () => {
  assert.equal(stripThink("<think>\n\n</think>\n\nHi!"), "Hi!");
});

test("text with no tags is left exactly as it is, words like 'think' too", () => {
  assert.equal(stripThink("I think so."), "I think so.");
  assert.equal(stripThink(""), "");
  assert.equal(stripThink(null), "");
  assert.equal(stripThink(undefined), "");
});
