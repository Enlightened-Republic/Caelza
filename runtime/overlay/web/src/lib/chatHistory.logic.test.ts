// node --experimental-strip-types --test src/lib/chatHistory.logic.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KEEP_MESSAGES,
  NO_TIME,
  PAGE,
  dropMadeUpTimes,
  earlierCount,
  earlierLabel,
  forStorage,
  mergeHistory,
  sentTimes,
  shownCount,
  stampTime,
  stripStamps,
  timeCaption,
  type HistoryBubble,
} from "./chatHistory.logic.ts";

let n = 0;
function b(role: "user" | "agent", content: string, at: string | null, extra: Partial<HistoryBubble> = {}): HistoryBubble {
  n += 1;
  return {
    id: `b${n}`,
    role,
    content,
    timestamp: at ?? "2026-12-26T00:00:00.000Z",
    ...(at === null ? { timeUnknown: true } : {}),
    ...extra,
  };
}
const texts = (list: HistoryBubble[]) => list.map((x) => `${x.role}:${x.content}`);

test("the owner's turn carries the time it was sent, in the stamp the Runtime keeps", () => {
  assert.equal(stampTime("[CURRENT DATE & TIME: 2026-12-26 16:42:10 -07:00]\n\nwhat do you remember?"), "2026-12-26T23:42:10.000Z");
  assert.equal(stampTime("[CURRENT DATE & TIME: 2026-06-30 16:44:51 UTC]\n\nhi"), "2026-06-30T16:44:51.000Z");
  assert.equal(stampTime("[CURRENT DATE & TIME: 2026-06-30 16:44:51 +0530]\n\nhi"), "2026-06-30T11:14:51.000Z");
  // A zone name the browser cannot place is this device's own time.
  assert.equal(stampTime("[CURRENT DATE & TIME: 2026-12-26 16:42:10 MST]\n\nhi"), new Date(2026, 11, 26, 16, 42, 10).toISOString());
  assert.equal(stampTime("[CURRENT DATE & TIME: 2026-12-26 16:42:10]\n\nhi"), new Date(2026, 11, 26, 16, 42, 10).toISOString());
  assert.equal(stampTime("no stamp here"), null);
  assert.equal(stampTime("[CURRENT DATE & TIME: soon]\n\nhi"), null);
  // A stamp in the middle of a message is the owner's own text.
  assert.equal(stampTime("see [CURRENT DATE & TIME: 2026-12-26 16:42:10 UTC]"), null);
});

test("the stamps are the model's and never show in the bubble", () => {
  assert.equal(stripStamps("[CURRENT DATE & TIME: 2026-12-26 16:42:10 -07:00]\n\nhello"), "hello");
  assert.equal(stripStamps("[2026-12-26 16:42:10 UTC] hello"), "hello");
  assert.equal(stripStamps("hello [2026-12-26 16:42:10 UTC]"), "hello [2026-12-26 16:42:10 UTC]");
});

test("a rewritten conversation's shared row time is not a send time", () => {
  const rewrite = "2026-12-27T00:28:21.000Z";
  const rows = [
    { role: "user", content: "[CURRENT DATE & TIME: 2026-12-26 16:42:10 -07:00]\n\nfirst", created_at: rewrite },
    { role: "assistant", content: "answer one", created_at: rewrite },
    { role: "user", content: "unstamped", created_at: rewrite },
    { role: "assistant", content: "answer two", created_at: rewrite },
  ];
  assert.deepEqual(sentTimes(rows), ["2026-12-26T23:42:10.000Z", null, null, null]);
});

test("a row with a time of its own keeps it; a row with none has none", () => {
  const rows = [
    { role: "assistant", content: "a note", created_at: "2026-12-26T10:00:00+00:00" },
    { role: "assistant", content: "later", created_at: "2026-12-26T11:00:00+00:00" },
    { role: "assistant", content: "jsonl", created_at: null },
    { role: "assistant", content: "odd", created_at: "not a time" },
  ];
  assert.deepEqual(sentTimes(rows), ["2026-12-26T10:00:00.000Z", "2026-12-26T11:00:00.000Z", null, null]);
});

test("coming back to the chat, the earlier messages are still there", () => {
  const local = [
    b("user", "one", "2026-12-26T23:34:00.000Z", { local: true }),
    b("agent", "answer one", "2026-12-26T23:34:07.000Z"),
    b("user", "two", "2026-12-26T23:42:10.000Z", { local: true }),
    b("agent", "answer two", "2026-12-26T23:43:52.000Z"),
    b("user", "four", "2026-12-27T00:10:00.000Z", { local: true }),
    b("agent", "answer four", "2026-12-27T00:11:54.000Z"),
  ];
  // The Runtime trimmed all but the last exchange, and knows no time for the reply.
  const server = [
    b("user", "[CURRENT DATE & TIME: 2026-12-26 17:10:00 -07:00]\n\nfour", "2026-12-27T00:10:00.000Z"),
    b("agent", "answer four", null),
  ];
  const merged = mergeHistory(local, server);
  assert.deepEqual(texts(merged), ["user:one", "agent:answer one", "user:two", "agent:answer two", "user:four", "agent:answer four"]);
  // Each keeps the time it was sent, and the ids the screen already had.
  assert.deepEqual(merged.map((x) => x.timestamp), local.map((x) => x.timestamp));
  assert.deepEqual(merged.map((x) => x.id), local.map((x) => x.id));
  assert.ok(merged.every((x) => !x.timeUnknown));
  // The owner's own typing is kept verbatim (no stamp to strip).
  assert.equal(merged[4]!.local, true);
});

test("a cleared chat stays cleared", () => {
  const local = [b("user", "one", "2026-12-26T23:34:00.000Z"), b("agent", "answer one", "2026-12-26T23:34:07.000Z")];
  assert.deepEqual(mergeHistory(local, []), []);
});

test("a device copy that does not line up with the Runtime's is not used", () => {
  const local = [b("user", "something else", "2026-12-20T10:00:00.000Z"), b("agent", "entirely", "2026-12-20T10:00:05.000Z")];
  const server = [b("user", "hello", "2026-12-26T23:34:00.000Z"), b("agent", "hi", null)];
  assert.deepEqual(texts(mergeHistory(local, server)), ["user:hello", "agent:hi"]);
});

test("a first open on a new device shows what the Runtime has", () => {
  const server = [b("user", "hello", "2026-12-26T23:34:00.000Z"), b("agent", "hi", null)];
  const merged = mergeHistory([], server);
  assert.deepEqual(texts(merged), ["user:hello", "agent:hi"]);
  assert.equal(merged[1]!.timeUnknown, true);
});

test("a summary left by Compact sits between the earlier messages and the newer ones", () => {
  const local = [
    b("user", "one", "2026-12-26T20:00:00.000Z"),
    b("agent", "answer one", "2026-12-26T20:00:09.000Z"),
    b("user", "two", "2026-12-26T21:00:00.000Z"),
    b("agent", "answer two", "2026-12-26T21:00:09.000Z"),
  ];
  const server = [b("agent", "Summary of the conversation so far", null), b("user", "two", null), b("agent", "answer two", null)];
  const merged = mergeHistory(local, server);
  assert.deepEqual(texts(merged), ["user:one", "agent:answer one", "agent:Summary of the conversation so far", "user:two", "agent:answer two"]);
  assert.equal(merged[2]!.timeUnknown, true);
  assert.equal(merged[3]!.timestamp, "2026-12-26T21:00:00.000Z");
});

test("what the Runtime has that the device never saw is added at the end", () => {
  const local = [b("user", "one", "2026-12-26T20:00:00.000Z"), b("agent", "answer one", "2026-12-26T20:00:09.000Z")];
  const server = [
    b("user", "one", null),
    b("agent", "answer one", null),
    b("agent", "A check-in note sent while you were away", "2026-12-26T22:00:00.000Z"),
  ];
  const merged = mergeHistory(local, server);
  assert.deepEqual(texts(merged), ["user:one", "agent:answer one", "agent:A check-in note sent while you were away"]);
  assert.equal(merged[0]!.timestamp, "2026-12-26T20:00:00.000Z");
  assert.equal(merged[2]!.timestamp, "2026-12-26T22:00:00.000Z");
});

test("inside what the Runtime still has, its rows win and tool activity is not doubled", () => {
  const local = [
    b("user", "old", "2026-12-26T19:00:00.000Z"),
    b("agent", "old answer", "2026-12-26T19:00:09.000Z"),
    b("user", "battery?", "2026-12-26T20:00:00.000Z"),
    b("agent", "", "2026-12-26T20:00:02.000Z", { toolCall: { name: "battery" } }),
    b("agent", "100%", "2026-12-26T20:00:09.000Z"),
  ];
  const server = [b("user", "battery?", null), b("agent", "100%", null)];
  const merged = mergeHistory(local, server);
  assert.deepEqual(texts(merged), ["user:old", "agent:old answer", "user:battery?", "agent:100%"]);
});

test("the same words said twice line up from the newest end", () => {
  const local = [
    b("user", "ok", "2026-12-26T19:00:00.000Z"),
    b("agent", "first", "2026-12-26T19:00:09.000Z"),
    b("user", "ok", "2026-12-26T20:00:00.000Z"),
    b("agent", "second", "2026-12-26T20:00:09.000Z"),
  ];
  const server = [b("user", "ok", null), b("agent", "second", null)];
  const merged = mergeHistory(local, server);
  assert.deepEqual(texts(merged), ["user:ok", "agent:first", "user:ok", "agent:second"]);
  assert.equal(merged[2]!.timestamp, "2026-12-26T20:00:00.000Z");
});

const day = (h: number, m = 0) => `2026-12-26T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;
const phone = () => [
  b("user", "q1", day(8)), b("agent", "a1", day(8, 1)), b("user", "yes", day(9)), b("agent", "a2", day(9, 1)),
  b("user", "q3", day(10)), b("agent", "a3", day(10, 1)), b("user", "q4", day(11)), b("agent", "a4", day(11, 1)),
];
const PHONE = ["user:q1", "agent:a1", "user:yes", "agent:a2", "user:q3", "agent:a3", "user:q4", "agent:a4"];

test("a short word repeated on another device does not erase what was said since", () => {
  // The Runtime trimmed the chat down to what the PC just said: nothing of the phone's is lost.
  const server = [b("user", "yes", day(20)), b("agent", "a5", null)];
  assert.deepEqual(texts(mergeHistory(phone(), server, true)), [...PHONE, "user:yes", "agent:a5"]);
  // With the end of the phone's part still there, the new "yes" goes after it.
  const longer = [b("user", "q4", day(11)), b("agent", "a4", null), ...server];
  assert.deepEqual(texts(mergeHistory(phone(), longer)), [...PHONE, "user:yes", "agent:a5"]);
  // No send time to tell the two apart: it may land on the old one, and still nothing is lost.
  const timeless = [b("user", "yes", null), b("agent", "a5", null)];
  assert.deepEqual(texts(mergeHistory(phone(), timeless, true)), [...PHONE, "agent:a5"]);
});

test("a chat cleared on another device does not come back with the same first word", () => {
  const server = [b("user", "yes", day(20)), b("agent", "new", null)];
  assert.deepEqual(texts(mergeHistory(phone(), server)), ["user:yes", "agent:new"]);
});

test("a message still being answered, or whose turn failed, stays", () => {
  const server = [b("user", "q4", null), b("agent", "a4", null)];
  const local = [...phone(), b("user", "q5", day(12)), b("agent", "It did not go through.", day(12, 1))];
  assert.deepEqual(texts(mergeHistory(local, server)), [...PHONE, "user:q5", "agent:It did not go through."]);
  // The Runtime's own wording of the same turn is not a second message.
  const reworded = [...server, b("user", "q5 (with a picture)", null), b("agent", "a5", null)];
  assert.deepEqual(texts(mergeHistory(local, reworded)), [...PHONE, "user:q5 (with a picture)", "agent:a5"]);
});

test("the stamp on the owner's turn beats the device's own time for it", () => {
  const local = [b("user", "hello", null)];
  const server = [b("user", "[CURRENT DATE & TIME: 2026-12-26 16:42:10 UTC]\n\nhello", "2026-12-26T16:42:10.000Z")];
  const merged = mergeHistory(local, server);
  assert.equal(merged[0]!.timestamp, "2026-12-26T16:42:10.000Z");
  assert.equal(merged[0]!.timeUnknown, undefined);
});

test("a message with no record of its time says so instead of borrowing one", () => {
  const local = [b("agent", "reply", null)];
  const server = [b("agent", "reply", null)];
  assert.equal(mergeHistory(local, server)[0]!.timeUnknown, true);
});

test("times made up by an older version are dropped, real ones stay", () => {
  const base = Date.parse("2026-12-27T00:28:17.000Z");
  const old = [0, 1, 2].map((i) => b("agent", `m${i}`, new Date(base + i * 1000).toISOString()));
  const real = b("user", "typed here", "2026-12-27T00:40:03.412Z", { local: true });
  const cleaned = dropMadeUpTimes([...old, real]);
  assert.deepEqual(cleaned.map((x) => x.timeUnknown === true), [true, true, true, false]);
  // A time that cannot be read is replaced by a placeholder that is never shown.
  const odd = dropMadeUpTimes([b("agent", "odd", "not a time")]);
  assert.deepEqual(odd.map((x) => x.timeUnknown), [true]);
  assert.equal(odd[0]!.timestamp, NO_TIME);
  assert.doesNotThrow(() => new Date(odd[0]!.timestamp).toISOString());
});

test("the device keeps a bounded copy", () => {
  const many = Array.from({ length: KEEP_MESSAGES + 50 }, (_, i) => ({ id: String(i), content: "x" }));
  const kept = forStorage(many);
  assert.equal(kept.length, KEEP_MESSAGES);
  assert.equal(kept[kept.length - 1]!.id, String(KEEP_MESSAGES + 49));
  // Very long text: the oldest go first, the newest always stays.
  const big = Array.from({ length: 20 }, (_, i) => ({ id: String(i), content: "y".repeat(1000) }));
  const few = forStorage(big, 5000);
  assert.ok(few.length < 20 && few.length >= 1);
  assert.equal(few[few.length - 1]!.id, "19");
  assert.ok(JSON.stringify(few).length <= 5000);
  assert.equal(forStorage([{ id: "only", content: "z".repeat(9000) }], 5000).length, 1);
});

test("the chat opens on the newest messages and offers the earlier ones", () => {
  assert.equal(shownCount(10, 0), 10);
  assert.equal(earlierCount(10, 0), 0);
  assert.equal(earlierLabel(0), "");
  assert.equal(shownCount(100, 0), PAGE);
  assert.equal(earlierCount(100, 0), 100 - PAGE);
  assert.equal(shownCount(100, 1), PAGE * 2);
  assert.equal(shownCount(100, 5), 100);
  assert.equal(earlierCount(100, 5), 0);
  assert.equal(earlierLabel(1), "Show 1 earlier message");
  assert.equal(earlierLabel(12), "Show 12 earlier messages (12 more)");
  assert.equal(earlierLabel(100), `Show ${PAGE} earlier messages (100 more)`);
});

test("a bubble shows the time it was sent, with the day when it was not today", () => {
  const now = new Date(2026, 11, 26, 17, 28, 21);
  assert.equal(timeCaption(new Date(2026, 11, 26, 16, 42, 10), now, false, "en-US"), "4:42 PM");
  assert.equal(timeCaption(new Date(2026, 11, 3, 9, 5, 0), now, false, "en-US"), "Dec 3, 9:05 AM");
  assert.equal(timeCaption(new Date(2025, 11, 3, 9, 5, 0), now, false, "en-US"), "Dec 3, 2025, 9:05 AM");
  assert.equal(timeCaption(new Date(2026, 11, 26, 16, 42, 10).toISOString(), now, false, "en-US"), "4:42 PM");
  // No record of the time: nothing, never the time the chat was opened.
  assert.equal(timeCaption(new Date(2026, 11, 26, 16, 42, 10), now, true, "en-US"), "");
  assert.equal(timeCaption("not a time", now, false, "en-US"), "");
});
