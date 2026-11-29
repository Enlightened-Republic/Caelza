import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_DIAGNOSTICS,
  MAX_LOG_LINES,
  buildDiagnostics,
  buildTicket,
  emailOk,
  endpointHost,
  formProblems,
  logLine,
  mailtoFor,
  platformLine,
  redact,
  reportText,
  type TicketForm,
} from "./support.logic.ts";

const form = (over: Partial<TicketForm> = {}): TicketForm => ({
  category: "bug",
  summary: "The chat froze after a photo",
  details: "Open chat, send a photo, it stops.",
  contactEmail: "",
  includeDiagnostics: false,
  ...over,
});

test("the form needs a summary, keeps the limits and checks the email", () => {
  assert.deepEqual(formProblems(form()), []);
  assert.deepEqual(formProblems(form({ summary: "  " })), ["support.err_summary"]);
  assert.deepEqual(formProblems(form({ summary: "x".repeat(141) })), ["support.err_summary_long"]);
  assert.deepEqual(formProblems(form({ summary: "x".repeat(140), details: "y".repeat(5000) })), []);
  assert.deepEqual(formProblems(form({ details: "y".repeat(5001) })), ["support.err_details_long"]);
  assert.deepEqual(formProblems(form({ contactEmail: "nope" })), ["support.err_email"]);
  assert.deepEqual(formProblems(form({ contactEmail: "me@example.com" })), []);
  assert.deepEqual(formProblems(form({ category: "rant" as never })), ["support.err_category"]);
  assert.ok(emailOk("a.b+c@example.co") && !emailOk("a@b") && !emailOk("a b@c.de"));
});

test("redaction takes out tokens, keys, user names in paths and emails", () => {
  const cases: [string, string[], string[]][] = [
    ["Authorization: Bearer abcdef123456789xyz", ["[redacted]"], ["abcdef123456789xyz"]],
    ["provider failed api_key=sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA", ["api_key=[redacted]"], ["sk-ant"]],
    ['config {"token": "tg-secret-value-1234"}', ['"token": [redacted]'], ["tg-secret-value-1234"]],
    ["GET https://api.example.com/v1?key=AIzaSyA1234567890abcdefghijklmnopqrstu&x=1", ["key=[redacted]", "&x=1"], ["AIzaSy"]],
    ["clone https://bob:hunter2@github.com/x/y", ["//[redacted]@github.com"], ["hunter2", "bob:"]],
    ["push with ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 failed", ["[redacted]"], ["ghp_"]],
    ["jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV", ["[redacted]"], ["eyJhbGci"]],
    ["pairing 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", ["pairing [redacted]"], ["9f86d081"]],
    ["read C:\\Users\\hailey\\.caelza\\config.toml", ["C:\\Users\\[user]\\.caelza"], ["hailey"]],
    ["open /home/alice/.caelza/x and /Users/bob/Library", ["/home/[user]/.caelza", "/Users/[user]/Library"], ["alice", "bob"]],
    ["mail from someone@example.com bounced", ["[email]"], ["someone@example.com"]],
  ];
  for (const [line, keep, gone] of cases) {
    const out = redact(line);
    for (const k of keep) assert.ok(out.includes(k), `${line} -> ${out} (missing ${k})`);
    for (const g of gone) assert.ok(!out.includes(g), `${line} -> ${out} (still has ${g})`);
  }
  // ordinary log text survives
  assert.equal(redact("gateway listening on 127.0.0.1:42617"), "gateway listening on 127.0.0.1:42617");
  assert.equal(redact("crates/caelza-gateway/src/api_world.rs:120 timed out"), "crates/caelza-gateway/src/api_world.rs:120 timed out");
});

test("a log event becomes one short redacted line without its attributes", () => {
  const line = logLine({
    "@timestamp": "2026-11-29T10:00:00.000Z",
    severity_text: "ERROR",
    event: { category: "provider", action: "chat" },
    message: "request failed: Bearer sk-abcdefghijklmnopqrstuvwx",
    attributes: { prompt: "my secret diary" },
  });
  assert.equal(line, "2026-11-29T10:00:00.000Z ERROR provider.chat request failed: Bearer [redacted]");
  assert.ok(!line.includes("diary"));
  assert.equal(logLine(null), "");
  assert.ok([...logLine({ message: "x".repeat(1000) })].length <= 300);
});

test("diagnostics keep the newest error lines and stay under 20 KB", () => {
  const events = Array.from({ length: 50 }, (_, i) => ({ severity_text: "ERROR", message: `e${i} ` + "z ".repeat(140) }));
  const d = buildDiagnostics({ version: "0.8.6", os: "android", arch: "aarch64", browser: "Mozilla/5.0 (Linux; Android 14; wv)" }, events);
  assert.equal(d.app_version, "0.8.6");
  assert.equal(d.os, "android");
  assert.ok(d.errors.length <= MAX_LOG_LINES);
  assert.ok((d.errors[d.errors.length - 1] ?? "").includes("e49"));
  assert.ok(new TextEncoder().encode(JSON.stringify(d, null, 2)).length <= MAX_DIAGNOSTICS);
  const huge = Array.from({ length: 20 }, () => ({ message: "word ".repeat(400) }));
  assert.ok(JSON.stringify(buildDiagnostics({ version: "1", os: "linux" }, huge), null, 2).length <= MAX_DIAGNOSTICS);
});

test("the ticket sends diagnostics only when ticked and the email only when given", () => {
  const diag = buildDiagnostics({ version: "0.8.6", os: "linux" }, []);
  const off = buildTicket(form(), { version: "0.8.6", platform: "linux x86_64" }, diag);
  assert.deepEqual(Object.keys(off).sort(), ["app", "category", "details", "platform", "summary", "version"]);
  assert.equal(off.app, "caelza");
  const on = buildTicket(form({ includeDiagnostics: true, contactEmail: " me@example.com " }), { version: "0.8.6", platform: "linux" }, diag);
  assert.equal(on.contact_email, "me@example.com");
  assert.deepEqual(on.diagnostics, diag);
});

test("the fallback is the same report as text or a mailto to the configured address", () => {
  const t = buildTicket(form({ details: "a & b ?" }), { version: "0.8.6", platform: "linux" });
  assert.ok(reportText(t).startsWith("Caelza problem: bug: The chat froze after a photo\nVersion: 0.8.6"));
  const link = mailtoFor(t, "help@desk.example");
  assert.ok(link.startsWith("mailto:help@desk.example?subject=%5BCaelza%20problem%5D%20bug%3A%20The%20chat"));
  assert.ok(link.includes("a%20%26%20b%20%3F"));
  assert.equal(mailtoFor(t, ""), "");
  assert.equal(mailtoFor(t, "not an address"), "");
  const long = buildTicket(form({ details: "x".repeat(5000) }), { version: "1", platform: "p" });
  assert.ok(decodeURIComponent(mailtoFor(long, "help@desk.example").split("&body=")[1] ?? "").length <= 1800);
});

test("the platform says when it is the Android app and the host is shown", () => {
  assert.equal(platformLine("android", "aarch64", "Mozilla/5.0 (Linux; Android 14; SM-X200 Build/UP1A; wv) AppleWebKit"), "android aarch64 (android app)");
  assert.equal(platformLine("windows", "x86_64", "Mozilla/5.0 (Windows NT 10.0)"), "windows x86_64");
  assert.equal(endpointHost("https://www.enlightenedrepublic.tech/api/support/"), "www.enlightenedrepublic.tech");
});
