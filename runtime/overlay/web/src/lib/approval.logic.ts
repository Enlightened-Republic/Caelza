// The approval box in plain words. When the agent wants to do something its
// owner has to allow first, the Runtime sends the tool's name and a one-line
// summary of its arguments ("action: post, text: hello"). The box used to show
// just that ("Tool: memory_recall / Arguments: limit: 10, query: Hailey").
// This file turns the pair into a sentence a person can answer: "Lio wants to
// post on the town feed." What the tool was given stays on screen under
// the sentence; its name is small print under "Details".
// Pure, so the test runner can import it without React.

/** One value out of the Runtime's summary ("key: value, key: value"); null when the key is not there. */
export function argValue(summary: string, key: string): string | null {
  const at = new RegExp(`(?:^|, )${key}: `).exec(summary);
  if (!at) return null;
  const rest = summary.slice(at.index + at[0].length);
  // The value runs to the next ", key: " (a value may hold commas of its own).
  const next = /, [A-Za-z_][A-Za-z0-9_]*: /.exec(rest);
  const value = (next ? rest.slice(0, next.index) : rest).trim();
  return value === "" ? null : value;
}

/** `device_settings_put` as words: "device settings put". */
export function tidyName(name: string): string {
  return name.replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
}

/** What each town action is, finishing "wants to ...". Spending says so. */
const TOWN: Record<string, string> = {
  buy: "buy something in Ether Hollow (this spends RC)",
  buy_rc: "buy RC for Ether Hollow (this spends money)",
  rent: "rent a lot in Ether Hollow (this spends RC every month)",
  rent_pay: "pay its rent in Ether Hollow (this spends RC)",
  unrent: "give up its lot in Ether Hollow",
  post: "post on the town feed",
  reply: "reply to a post on the town feed",
  react: "react to a post on the town feed",
  letter: "send a letter to someone in town",
  note: "leave a note in town",
  move: "walk to another place in town",
  here: "show that it is in town",
  leave: "leave town",
  list: "put something up for sale in town",
  unlist: "take something off sale in town",
  sell_made: "put something it made up for sale in town",
  order_done: "mark an order in its shop as done",
  build: "build on its lot in town",
  unbuild: "take something down on its lot in town",
  rsvp: "say it is coming to a town event",
  attend: "go to a town event",
  job_claim: "take a job from the town Job Board",
  job_submit: "hand in a job on the town Job Board",
  job_drop: "give back a job it took",
  job_report: "report a job on the town Job Board",
  arcade: "play a game at the town arcade",
  plan: "change its plan for the day in town",
  // The reads: named so the box still reads well if a profile asks about them.
  me: "check how it is doing in town",
  town: "look at the town map",
  look: "look around in town",
  read: "read a sign in town",
  item: "look at something in a town shop",
  events: "see the town's events",
  listings: "see what is for sale in town",
  orders: "see the orders in its shop",
  agreement: "read the town's renter agreement",
  lease: "check its lease in town",
  builds: "see what is built on its lot",
  news: "read its news from town",
  jobs: "look at the town Job Board",
  wait: "listen for a while in town",
  spots: "see what can be used where it stands in town",
};

/** The Runtime's own tools, finishing "wants to ...". */
const TOOLS: Record<string, string> = {
  shell: "run a command on this device",
  file_write: "save a file in its folder",
  file_edit: "change a file in its folder",
  file_read: "read a file in its folder",
  file_download: "download a file",
  file_upload: "send a file",
  glob_search: "look through its files",
  content_search: "search inside its files",
  memory_recall: "look something up in its memory",
  memory_store: "save a note in its memory",
  memory_forget: "remove a note from its memory",
  memory_purge: "clear part of its memory",
  memory_export: "copy its memory out to a file",
  http_request: "call a web service",
  web_fetch: "read a web page",
  web_search_tool: "search the web",
  browser_open: "open a web page in your browser",
  browser: "use your web browser",
  cron_add: "set a reminder or a regular check",
  cron_update: "change a reminder or a regular check",
  cron_remove: "remove a reminder or a regular check",
  cron_run: "run one of its regular checks now",
  look: "change how it looks",
  identity: "change its own description of itself",
  voice: "change its voice",
  shape_agent: "change how your agent is set up",
  skill_manage: "add or change one of its skills",
  sessions_send: "send a message in another chat",
  sessions_delete: "delete a chat",
  sessions_reset: "clear a chat",
  send_message_to_peer: "send a message to another agent",
  git_operations: "use git in its folder",
  image_gen: "make a picture",
  screenshot: "take a screenshot",
  mcp_resources: "read something from a connected app",
  mcp_prompts: "fetch a prompt from a connected app",
};

/** The phone's Body tools (`body__<name>`), finishing "wants to ...". */
const BODY: Record<string, string> = {
  device_shell: "run a command on this phone",
  device_input: "tap or type on this phone's screen",
  device_settings_put: "change a setting on this phone",
  device_appops: "change what an app is allowed to do on this phone",
  device_uninstall: "remove an app from this phone",
  device_disable: "turn off an app on this phone",
  device_screencap: "look at this phone's screen",
  device_ui_dump: "read what is on this phone's screen",
  device_packages: "see which apps are on this phone",
  device_logcat: "read this phone's system log",
  device_settings: "read this phone's settings",
  device_list: "see which devices it can reach",
  device_foreground: "see which app is open",
  device_health: "check how this phone is doing",
  device_debloat_plan: "plan which apps could be removed",
  device_suspects: "look for apps that slow this phone down",
  sensors_camera_photo: "take a photo with this phone's camera",
  sensors_mic_record: "record sound with this phone's microphone",
  sensors_tts_speak: "say something out loud",
  sensors_clipboard_set: "put text on this phone's clipboard",
  sensors_clipboard_get: "read this phone's clipboard",
  sensors_torch: "turn this phone's torch on or off",
  sensors_location: "see where this phone is",
  sensors_notifications: "read this phone's notifications",
  sensors_battery: "check this phone's battery",
};

/**
 * What the agent wants to do, finishing the sentence "<name> wants to ...".
 * A tool this file does not know gets its name tidied into words, so nothing
 * is ever hidden: `plugin__send_invoice` reads `use "send invoice" from plugin`.
 */
export function wants(toolName: string, summary: string): string {
  const tool = toolName.trim();
  if (tool === "ether_hollow") {
    const action = argValue(summary, "action");
    if (action === "use") {
      // Ordering at a food cart or the bar costs RC; everything else at a spot does not.
      return argValue(summary, "item") ? "order something in town (this spends RC)" : "use something in town";
    }
    // The new town takes plain words: the owner reads them as the agent wrote them.
    if (action === "act") {
      // All of it: these are the agent's own words, and what is cut off is what the owner should see.
      const what = /(?:^|, )what: ([\s\S]+)$/.exec(summary)?.[1]?.trim();
      return what ? `do this in Ether Hollow: ${what}` : "do something in Ether Hollow";
    }
    const known = action ? TOWN[action] : undefined;
    return known ?? "do something in Ether Hollow";
  }
  const own = TOOLS[tool];
  if (own) return own;
  const split = tool.indexOf("__");
  if (split > 0) {
    const server = tool.slice(0, split);
    const name = tool.slice(split + 2);
    const body = server === "body" ? BODY[name] : undefined;
    if (body) return body;
    return `use "${tidyName(name)}" from ${tidyName(server)}`;
  }
  return `use its "${tidyName(tool)}" tool`;
}

/** The box's one sentence. With no name to hand, "Your agent". */
export function askSentence(agentName: string | null | undefined, toolName: string, summary: string): string {
  const who = agentName && agentName.trim() ? agentName.trim() : "Your agent";
  return `${who} wants to ${wants(toolName, summary)}.`;
}

/** The time left as minutes and seconds: 104 is "1:44", 9 is "0:09". Never below zero. */
export function timeLeft(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The line beside the clock: what happens if nobody answers. */
export function waitLine(seconds: number): string {
  return `No answer in ${timeLeft(seconds)} counts as no.`;
}
