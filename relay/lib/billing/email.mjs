// Sending a Caelza key by email. Two small adapters with the same shape, so
// tests swap in a fake and nothing else in the relay talks to a mail service:
//   - AgentMail (https://docs.agentmail.to/api-reference/inboxes/messages/send),
//     preferred when AGENTMAIL_API_KEY is set; sends from AGENTMAIL_INBOX.
//   - Resend (https://resend.com/docs/api-reference/emails/send-email).
// The sender's display name lives on the AgentMail inbox itself.

export const RESEND_API = "https://api.resend.com";
export const AGENTMAIL_API = "https://api.agentmail.to";

/** { configured, send({ to, subject, text, html? }) }. `send` throws when Resend says no. */
export function resendMailer(env, fetchImpl = fetch) {
  const apiKey = String(env?.RESEND_API_KEY ?? "").trim();
  const from = String(env?.KEY_EMAIL_FROM ?? "").trim();
  const base = String(env?.RESEND_API_BASE ?? RESEND_API).trim().replace(/\/+$/, "");
  return {
    provider: "resend",
    configured: apiKey !== "" && from !== "",
    async send({ to, subject, text, html }) {
      if (!apiKey || !from) throw new Error("email not configured");
      const body = { from, to: [to], subject, text };
      if (html) body.html = html;
      const r = await fetchImpl(`${base}/emails`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`resend answered ${r.status}`);
      return true;
    },
  };
}

/** { configured, send({ to, subject, text, html? }) } over AgentMail. `send` throws when AgentMail says no. */
export function agentMailMailer(env, fetchImpl = fetch) {
  const apiKey = String(env?.AGENTMAIL_API_KEY ?? "").trim();
  const inbox = String(env?.AGENTMAIL_INBOX ?? "").trim();
  const base = String(env?.AGENTMAIL_API_BASE ?? AGENTMAIL_API).trim().replace(/\/+$/, "");
  return {
    provider: "agentmail",
    configured: apiKey !== "" && inbox !== "",
    async send({ to, subject, text, html }) {
      if (!apiKey || !inbox) throw new Error("email not configured");
      const body = { to: [to], subject, text };
      if (html) body.html = html;
      const r = await fetchImpl(`${base}/v0/inboxes/${encodeURIComponent(inbox)}/messages/send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`agentmail answered ${r.status}`);
      return true;
    },
  };
}

/** AgentMail when its key is set, otherwise Resend (which reports configured=false when it isn't set either). */
export function pickMailer(env, fetchImpl = fetch) {
  if (String(env?.AGENTMAIL_API_KEY ?? "").trim() !== "") return agentMailMailer(env, fetchImpl);
  return resendMailer(env, fetchImpl);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The plain, friendly email that carries a key. `lost` = this one replaces an older key. */
export function keyEmail({ key, tierName, portalUrl, lostKeyUrl, lost = false }) {
  const plan = tierName || "Caelza Plus";
  const intro = lost ? `Here's a new key for your ${plan} plan. Your old key has stopped working.` : `Thanks for getting ${plan}! Here's your Caelza key:`;
  const howTo = "To use it: open Caelza, go to Connections, open the Caelza Plus card, paste the key and tap Test.";
  const keepSafe = "Keep it like a password. It works on up to 3 of your devices, and anyone who has it can spend your plan's credits.";
  const replyLine = "If you ever lose it, just reply to this email.";
  const lines = ["Hi,", "", intro, "", `    ${key}`, "", howTo, "", keepSafe, "", replyLine];
  if (lostKeyUrl) lines.push("", `Or get a new one yourself here (the old one stops working): ${lostKeyUrl}`);
  if (portalUrl) lines.push("", `Manage your plan, change your card or cancel: ${portalUrl}`);
  lines.push("", "Enjoy,", "Caelza");

  const link = (u) => `<a href="${esc(u)}">${esc(u)}</a>`;
  const html = [
    `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:560px">`,
    `<p>Hi,</p>`,
    `<p>${esc(intro)}</p>`,
    `<p style="font-family:ui-monospace,Consolas,monospace;font-size:16px;background:#f4f4f5;padding:12px 14px;border-radius:6px;word-break:break-all">${esc(key)}</p>`,
    `<p>${esc(howTo)}</p>`,
    `<p>${esc(keepSafe)}</p>`,
    `<p>${esc(replyLine)}</p>`,
    lostKeyUrl ? `<p>Or get a new one yourself here (the old one stops working): ${link(lostKeyUrl)}</p>` : "",
    portalUrl ? `<p>Manage your plan, change your card or cancel: ${link(portalUrl)}</p>` : "",
    `<p>Enjoy,<br>Caelza</p>`,
    `</div>`,
  ].join("");
  return { subject: lost ? `Your new ${plan} key` : `Your ${plan} key`, text: lines.join("\n"), html };
}
