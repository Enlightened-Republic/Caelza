// Sending a Caelza key by email, through Resend's REST API
// (https://resend.com/docs/api-reference/emails/send-email). One tiny adapter
// so tests swap in a fake; nothing else in the relay talks to Resend.

export const RESEND_API = "https://api.resend.com";

/** { configured, send({ to, subject, text }) }. `send` throws when Resend says no. */
export function resendMailer(env, fetchImpl = fetch) {
  const apiKey = String(env?.RESEND_API_KEY ?? "").trim();
  const from = String(env?.KEY_EMAIL_FROM ?? "").trim();
  const base = String(env?.RESEND_API_BASE ?? RESEND_API).trim().replace(/\/+$/, "");
  return {
    configured: apiKey !== "" && from !== "",
    async send({ to, subject, text }) {
      if (!apiKey || !from) throw new Error("email not configured");
      const r = await fetchImpl(`${base}/emails`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      if (!r.ok) throw new Error(`resend answered ${r.status}`);
      return true;
    },
  };
}

/** The plain, friendly email that carries a key. `lost` = this one replaces an older key. */
export function keyEmail({ key, tierName, portalUrl, lostKeyUrl, lost = false }) {
  const plan = tierName || "Caelza Plus";
  const lines = [
    "Hi,",
    "",
    lost ? `Here's a new key for your ${plan} plan. Your old key has stopped working.` : `Thanks for getting ${plan}! Here's your Caelza key:`,
    "",
    `    ${key}`,
    "",
    "To use it: open Caelza, go to Connections, open the Caelza Plus card, paste the key and tap Test.",
    "",
    "Keep it like a password. It works on up to 3 of your devices, and anyone who has it can spend your plan's credits.",
  ];
  if (lostKeyUrl) lines.push("", `Lost it? Get a new one here (the old one stops working): ${lostKeyUrl}`);
  if (portalUrl) lines.push("", `Manage your plan, change your card or cancel: ${portalUrl}`);
  lines.push("", "Enjoy,", "Caelza");
  return { subject: lost ? `Your new ${plan} key` : `Your ${plan} key`, text: lines.join("\n") };
}
