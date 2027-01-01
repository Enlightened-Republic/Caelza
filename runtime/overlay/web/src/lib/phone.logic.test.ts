import assert from "node:assert/strict";
import test from "node:test";
import {
  PHONE_APPS,
  PHONE_DOCK,
  greetingFor,
  isPhoneHome,
  needBars,
  phoneTitle,
  waitingLabel,
} from "./phone.logic.ts";

test("the home grid is the twelve Option A apps in order", () => {
  assert.deepEqual(
    PHONE_APPS.map((a) => a.label),
    ["Messages", "Phone", "Town", "Diary", "Bank", "Stores", "Find My", "Jobs", "Calendar", "Mail", "Brain", "Settings"],
  );
  assert.equal(PHONE_APPS.length, 12);
  assert.equal(PHONE_DOCK.length, 5);
});

test("every app routes to an existing or phone page", () => {
  for (const app of PHONE_APPS) {
    assert.match(app.to, /^\//);
    assert.ok(app.color.startsWith("#"));
  }
  assert.equal(PHONE_APPS.find((a) => a.id === "messages")?.to, "/agent");
  assert.equal(PHONE_APPS.find((a) => a.id === "stores")?.to, "/stores");
  assert.equal(PHONE_APPS.find((a) => a.id === "findmy")?.to, "/where");
});

test("titles, greetings, needs and the waiting pill", () => {
  assert.equal(isPhoneHome("/"), true);
  assert.equal(isPhoneHome("/agent"), false);
  assert.equal(phoneTitle("/"), "Home");
  assert.equal(phoneTitle("/agent/main"), "Messages");
  assert.equal(phoneTitle("/where"), "Find My");
  assert.equal(greetingFor(15, "Hailey"), "Good afternoon, Hailey");
  assert.equal(greetingFor(8, "Hailey"), "Good morning, Hailey");
  assert.equal(greetingFor(15, ""), "Good afternoon");
  const bars = needBars({ lastTalkMs: Date.now(), nowMs: Date.now(), moodWord: "Happy", inTown: true });
  assert.equal(bars.length, 3);
  assert.equal(bars[1]?.value, 94);
  assert.equal(waitingLabel(1), "Waiting on you · 1 approval");
  assert.equal(waitingLabel(0), "");
});
