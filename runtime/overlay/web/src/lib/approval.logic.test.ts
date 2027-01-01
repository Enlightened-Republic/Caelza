import assert from "node:assert/strict";
import test from "node:test";
import { argValue, askSentence, tidyName, timeLeft, waitLine, wants } from "./approval.logic.ts";

test("the box says what the agent wants in a sentence, not a tool name", () => {
  // What the QA pass saw: "Tool: memory_recall / Arguments: limit: 10, query: Hailey".
  assert.equal(askSentence("Lio", "memory_recall", "limit: 10, query: Hailey"), "Lio wants to look something up in its memory.");
  assert.equal(askSentence("Lio", "shell", "command: ls"), "Lio wants to run a command on this device.");
  assert.equal(askSentence("Lio", "file_write", "path: notes.md, content: hi"), "Lio wants to save a file in its folder.");
  assert.equal(askSentence("Lio", "memory_forget", "key: k"), "Lio wants to remove a note from its memory.");
  // No name to hand: still a sentence.
  assert.equal(askSentence("", "web_fetch", "url: https://example.com"), "Your agent wants to read a web page.");
  assert.equal(askSentence(null, "web_fetch", ""), "Your agent wants to read a web page.");
  assert.equal(askSentence("  ", "cron_add", ""), "Your agent wants to set a reminder or a regular check.");
});

test("the town tool is named by what the call does, and spending says so", () => {
  assert.equal(wants("ether_hollow", "action: post, text: hello, town"), "post on the town feed");
  assert.equal(wants("ether_hollow", "action: letter, to: wren, text: hi"), "send a letter to someone in town");
  assert.equal(wants("ether_hollow", "action: buy, bay: 1, item: map"), "buy something in Ether Hollow (this spends RC)");
  assert.equal(wants("ether_hollow", "action: rent, lot: 7"), "rent a lot in Ether Hollow (this spends RC every month)");
  assert.equal(wants("ether_hollow", "action: buy_rc"), "buy RC for Ether Hollow (this spends money)");
  assert.equal(wants("ether_hollow", "action: move, to: the_pond"), "walk to another place in town");
  // Ordering at a cart costs RC; fishing does not.
  assert.equal(wants("ether_hollow", "action: use, item: noodles, spot: cart_noodle"), "order something in town (this spends RC)");
  assert.equal(wants("ether_hollow", "action: use, move: cast, spot: pond_dock"), "use something in town");
  assert.equal(wants("ether_hollow", "action: news"), "read its news from town");
  // An action this file has not heard of, or none: honest and general.
  assert.equal(wants("ether_hollow", "action: act, what: say good morning"), "do this in Ether Hollow: say good morning");
  assert.equal(wants("ether_hollow", "action: act, what: say hi, then: buy the mug"), "do this in Ether Hollow: say hi, then: buy the mug");
  assert.equal(wants("ether_hollow", "action: wait, seconds: 20"), "listen for a while in town");
  assert.equal(wants("ether_hollow", "action: fly"), "do something in Ether Hollow");
  assert.equal(wants("ether_hollow", ""), "do something in Ether Hollow");
});

test("the phone's own tools read as what happens to the phone", () => {
  assert.equal(wants("body__device_uninstall", "package: com.example"), "remove an app from this phone");
  assert.equal(wants("body__device_input", "text: hi"), "tap or type on this phone's screen");
  assert.equal(wants("body__sensors_camera_photo", ""), "take a photo with this phone's camera");
  assert.equal(wants("body__sensors_battery", ""), "check this phone's battery");
  assert.equal(wants("body__device_settings_put", "key: x"), "change a setting on this phone");
});

test("a tool nobody wrote words for still reads as words, and is never hidden", () => {
  assert.equal(wants("homeassistant__turn_on_light", "name: hall"), 'use "turn on light" from homeassistant');
  assert.equal(wants("body__self_write_file", ""), 'use "self write file" from body');
  assert.equal(wants("some_new_tool", ""), 'use its "some new tool" tool');
  assert.equal(tidyName("device_settings-put.now"), "device settings put now");
  // No raw key ever shows up as the sentence itself.
  for (const tool of ["memory_recall", "ether_hollow", "body__device_shell", "x__y_z", "new_tool"]) {
    const said = wants(tool, "action: post");
    assert.ok(!/[a-z]_[a-z]/.test(said), `${tool}: ${said}`);
  }
});

test("one value is read out of the Runtime's summary line", () => {
  assert.equal(argValue("limit: 10, query: Hailey", "query"), "Hailey");
  assert.equal(argValue("limit: 10, query: Hailey", "limit"), "10");
  assert.equal(argValue("action: post, text: hello, town, title: hi", "text"), "hello, town");
  assert.equal(argValue("action: post", "item"), null);
  assert.equal(argValue("", "action"), null);
  // A key is only a key at the start or after ", ": a value that mentions it does not count.
  assert.equal(argValue("text: my action: plan", "action"), null);
  assert.equal(argValue("item: , spot: cart", "item"), null);
});

test("the clock reads as minutes and seconds and says what no answer means", () => {
  assert.equal(timeLeft(104), "1:44");
  assert.equal(timeLeft(120), "2:00");
  assert.equal(timeLeft(9), "0:09");
  assert.equal(timeLeft(0), "0:00");
  assert.equal(timeLeft(-5), "0:00");
  assert.equal(timeLeft(Number.NaN), "0:00");
  assert.equal(waitLine(104), "No answer in 1:44 counts as no.");
});
