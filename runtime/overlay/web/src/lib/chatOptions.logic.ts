// The chat's options on a phone: pure logic for pages/AgentChat.tsx and
// components/CheckInNotes.tsx.
//
// Above the conversation sit the conversation picker and the voice switch, the
// model picker, the check-in line with its two buttons, and the Compact / tool
// activity / Clear toolbar. On a phone those rows took most of the screen and
// left the conversation a strip above the message box. At phone width they now
// fold behind one button on the agent's title row: folded until the owner
// opens them, the choice kept in localStorage. A check-in note that has not
// been read shows as a count on that button, so folding never hides one
// silently. Wider screens are as they were: nothing folds, no button.

/** Phone width: the same 640px the phone-first CSS uses (caelza-brand.css). */
export const NARROW_QUERY = "(max-width: 640px)";

/** localStorage: "1" when the owner opened the options on a phone, "0" when they folded them. */
export const OPTIONS_KEY = "caelza_chat_options_open";

/** The stored choice. Anything but an explicit "1" is folded, so a phone starts with the chat in view. */
export function parseOptionsOpen(raw: string | null | undefined): boolean {
  return (raw ?? "").trim() === "1";
}

/** What localStorage keeps for the choice. */
export function storedOptionsOpen(open: boolean): string {
  return open ? "1" : "0";
}

/** The rows are folded only at phone width and only until the owner opens them. */
export function optionsFolded(narrow: boolean, open: boolean): boolean {
  return narrow && !open;
}

/** How many notes are still to read, as the check-in card reports it: a whole number, never negative. */
export function unreadCount(n: number | null | undefined): number {
  return Number.isFinite(n) && (n as number) > 0 ? Math.floor(n as number) : 0;
}

/** The count on the button while notes wait behind it: "1" to "9", then "9+"; null with none or when open. */
export function optionsBadge(unread: number, open: boolean): string | null {
  const n = unreadCount(unread);
  if (open || n === 0) return null;
  return n > 9 ? "9+" : String(n);
}

/** The button's name for a screen reader: what a tap does, and any notes waiting behind it. */
export function optionsLabel(open: boolean, unread: number): string {
  if (open) return "Hide chat options";
  const n = unreadCount(unread);
  if (n === 0) return "Show chat options";
  return `Show chat options, ${n} new ${n === 1 ? "note" : "notes"}`;
}
