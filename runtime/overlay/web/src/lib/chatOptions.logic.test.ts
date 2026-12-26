import assert from "node:assert/strict";
import test from "node:test";
import {
  NARROW_QUERY,
  OPTIONS_KEY,
  optionsBadge,
  optionsFolded,
  optionsLabel,
  parseOptionsOpen,
  storedOptionsOpen,
  unreadCount,
} from "./chatOptions.logic.ts";

test("on a phone the chat options start folded; a wide screen never folds them", () => {
  assert.equal(NARROW_QUERY, "(max-width: 640px)");
  // Nothing stored yet: folded on a phone, so the conversation has the screen.
  const first = parseOptionsOpen(null);
  assert.equal(first, false);
  assert.equal(optionsFolded(true, first), true);
  // The same stored value on a desktop changes nothing there.
  assert.equal(optionsFolded(false, first), false);
  assert.equal(optionsFolded(false, true), false);
  // Opened on a phone: the rows show, and a second tap folds them again.
  assert.equal(optionsFolded(true, true), false);
  assert.equal(optionsFolded(true, !true), true);
});

test("the choice is remembered, and only an explicit yes opens", () => {
  assert.equal(OPTIONS_KEY, "caelza_chat_options_open");
  assert.equal(storedOptionsOpen(true), "1");
  assert.equal(storedOptionsOpen(false), "0");
  assert.equal(parseOptionsOpen(storedOptionsOpen(true)), true);
  assert.equal(parseOptionsOpen(storedOptionsOpen(false)), false);
  assert.equal(parseOptionsOpen(" 1 "), true);
  for (const junk of [undefined, "", "0", "true", "open", "nonsense"]) {
    assert.equal(parseOptionsOpen(junk), false, String(junk));
  }
});

test("unread notes show as a count on the folded button, never silently hidden", () => {
  assert.equal(optionsBadge(0, false), null);
  assert.equal(optionsBadge(1, false), "1");
  assert.equal(optionsBadge(3, false), "3");
  assert.equal(optionsBadge(9, false), "9");
  assert.equal(optionsBadge(12, false), "9+");
  // Open: the notes themselves are on screen, so no count.
  assert.equal(optionsBadge(3, true), null);
  // Whatever the card reports, the count is a whole number that is never negative.
  assert.equal(unreadCount(-2), 0);
  assert.equal(unreadCount(Number.NaN), 0);
  assert.equal(unreadCount(null), 0);
  assert.equal(unreadCount(undefined), 0);
  assert.equal(unreadCount(2.9), 2);
  assert.equal(optionsBadge(Number.NaN, false), null);
});

test("the button says what a tap does, and names the notes waiting behind it", () => {
  assert.equal(optionsLabel(false, 0), "Show chat options");
  assert.equal(optionsLabel(false, 1), "Show chat options, 1 new note");
  assert.equal(optionsLabel(false, 4), "Show chat options, 4 new notes");
  assert.equal(optionsLabel(true, 0), "Hide chat options");
  assert.equal(optionsLabel(true, 4), "Hide chat options");
});
