// What the Agents list says about an agent that is switched "off", with
// nothing React in it.
// `node --experimental-strip-types --test src/lib/agentStatus.logic.test.ts`.
//
// The list showed Cael, the guide, as "disabled", and he answered anyway. The
// switch (`agents.<alias>.enabled` in the config) never was about the chat: it
// decides whether an agent acts on its own (check-ins, the town, messages from
// Telegram and other apps). A chat opened here always answers. Cael is the
// built-in guide and is meant to be that way: he explains the app when asked
// and does nothing on his own. The badge and one line under the name now say
// so in plain words.

export interface AgentStatusWords {
  /** The short badge beside the name. */
  badge: string;
  /** One line under the name; "" when the badge says it all. */
  note: string;
  /** The badge's colour: `ok` for an agent that acts on its own, `neutral` otherwise. */
  tone: "ok" | "neutral";
}

export const GUIDE_NOTE = "He came with an earlier Caelza and is not part of it any more. Your chats with him stay here.";
export const CHAT_ONLY_NOTE = "Answers when you chat here. Does nothing on its own (no check-ins, no messages from other apps) until you turn it on.";

export function agentStatusWords(alias: string, enabled: boolean): AgentStatusWords {
  if (alias === "cael") return { badge: "guide", note: GUIDE_NOTE, tone: "neutral" };
  if (enabled) return { badge: "on", note: "", tone: "ok" };
  return { badge: "chat only", note: CHAT_ONLY_NOTE, tone: "neutral" };
}
