// Plain words for the things the Runtime names with ids and keys.
//
// The Simple layout is for someone who has never seen a config file, and a QA
// pass on a phone found ids leaking into it: `anthropic.default` under each
// agent, "claude sonnet 5 5", "Conversation 38986f7d", "Lio on
// telegram.default", a wallet row called `job_pay`, notification rows named
// `org.telegram.messenger`, and a "Context: 44,847 / 200,000" meter. Each rule
// that turns one of those into words lives here, so every page says the same
// thing and one test file pins them all.
//
// `node --experimental-strip-types --test plainWords.logic.test.ts` runs the
// tests, so this file stays plain TypeScript with no imports.

/**
 * Lines the Simple layout says in its own words. The Advanced layout keeps the
 * exact ones (the Runtime's NO_REPLY, the risk profile's auto-approve), because
 * someone reading every setting wants the real names.
 */
export const SIMPLE_WORDS = {
  /** Where I live, Your apps, the Ether Hollow card. */
  town_new: "This is new. Tell us if the town does not take your agent's name.",
  town_wake_note:
    "On, this device looks at the town every minute or two and wakes your agent when something there is about it: someone names it on the feed, an order comes in, rent is due, a timeout begins. " +
    "Your agent looks, does the small thing (a note, a reply, marking an order delivered) and stays quiet when nothing is needed. Never more than once every ten minutes, and it never spends. " +
    "Nobody is there to tap OK when it wakes, so turning this on lets it use the town and its memory without asking. Spending stays with the switch above.",
  /** Where I live, Your apps, the smart home card. */
  home_new: "This is new, and we have not tried it with a real Home Assistant yet. Tell us if your token is turned down.",
} as const;

/** Who the Your apps cards are for: the agent by its name (`Lio`), never its alias (`main`). */
export function forAgentWords(name: string | null | undefined): string {
  const n = (name ?? "").trim();
  return n ? `These go to ${n}, your agent.` : "These go to your agent.";
}

/** The part of the model catalog (bundle/models.json) the names come from. */
export interface NameCatalog {
  providers: ReadonlyArray<{
    id: string;
    label: string;
    models: ReadonlyArray<{ id: string; label: string }>;
  }>;
}

const WORD_CASE: Record<string, string> = {
  gpt: "GPT",
  glm: "GLM",
  llama: "Llama",
  qwen: "Qwen",
  deepseek: "DeepSeek",
  openai: "OpenAI",
  xai: "xAI",
  nvidia: "NVIDIA",
  oss: "OSS",
  ai: "AI",
  it: "IT",
};

function titleWord(w: string): string {
  const known = WORD_CASE[w.toLowerCase()];
  if (known) return known;
  // A word that already has a capital (`Qwen3`, `1.7B`) or starts with a digit (`4o`, `70b`) is kept as written.
  if (/[A-Z]/.test(w) || /^[0-9]/.test(w)) return w;
  return `${w.charAt(0).toUpperCase()}${w.slice(1)}`;
}

/**
 * A model id as a person would say it. The catalog's own label when it has one
 * (`claude-sonnet-5-5` is `Claude Sonnet 5.5`); else the id tidied: the last
 * path part, file endings, quant tags and date stamps dropped, a version
 * written `5-5` read as `5.5`, and each word capitalised. Never
 * "claude sonnet 5 5".
 */
export function friendlyModel(id: string | null | undefined, catalog?: NameCatalog | null): string {
  const raw = (id ?? "").trim();
  if (raw === "") return "";
  if (raw.toLowerCase() === "auto") return "Auto";
  const last = raw.split("/").pop() ?? raw;
  if (catalog) {
    for (const p of catalog.providers) {
      for (const m of p.models) {
        if (m.id === raw || m.id === last || (m.id.split("/").pop() ?? m.id) === last) return m.label;
      }
    }
  }
  let m = last;
  m = m.replace(/:free$/i, "").replace(/\.gguf$/i, "").replace(/[-_.](?:i?q\d[\w]*|f16|f32|bf16)$/i, "");
  m = m.includes("_") ? (m.split("_").pop() ?? m) : m;
  // A release date on the end (`-20250929`, `-2025-01-31`) or `-latest` is not part of the name.
  m = m.replace(/-(?:20\d{6}|20\d{2}-\d{2}-\d{2}|latest)$/i, "");
  const parts = m.split(/[-:\s]+/).filter(Boolean);
  const words: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const a = parts[i]!;
    const b = parts[i + 1];
    // `5-5` is version 5.5; `4-1` is 4.1. Only short whole numbers pair up.
    if (/^\d{1,2}$/.test(a) && b !== undefined && /^\d{1,2}$/.test(b)) {
      words.push(`${a}.${b}`);
      i++;
      continue;
    }
    words.push(titleWord(a));
  }
  return words.join(" ");
}

const LOCAL_BRAIN = /^(?:llamacpp|llama|ollama|lmstudio|local|hailo_ollama)$/i;

/**
 * A brain's provider id (`anthropic.default`, `custom.caelza_plus`,
 * `llamacpp.local`) as a person would say where the agent thinks: the
 * company's name from the catalog, `Caelza Plus`, `Caelza Free`, or `On this
 * device`. An agent's own copy of a brain (`anthropic.default__lio`) is that
 * brain. Never the id.
 */
export function brainWords(provider: string | null | undefined, catalog?: NameCatalog | null): string {
  const raw = (provider ?? "").trim().replace(/__.+$/, "");
  if (raw === "") return "";
  const dot = raw.indexOf(".");
  const kind = dot > 0 ? raw.slice(0, dot) : raw;
  const alias = dot > 0 ? raw.slice(dot + 1) : "";
  if (/^caelza_plus$/i.test(alias)) return "Caelza Plus";
  if (/^caelza_free$/i.test(alias)) return "Caelza Free";
  if (LOCAL_BRAIN.test(kind)) return "On this device";
  const known = catalog?.providers.find((p) => p.id === kind);
  if (known) return known.label;
  return WORD_CASE[kind.toLowerCase()] ?? tidyKey(kind);
}

const CHANNEL_NAMES: Record<string, string> = {
  telegram: "Telegram",
  discord: "Discord",
  slack: "Slack",
  whatsapp: "WhatsApp",
  signal: "Signal",
  matrix: "Matrix",
  imessage: "iMessage",
  sms: "text message",
  email: "email",
  mail: "email",
  irc: "IRC",
  mattermost: "Mattermost",
  lark: "Lark",
  feishu: "Feishu",
  dingtalk: "DingTalk",
  wechat: "WeChat",
  line: "LINE",
  nostr: "Nostr",
  twitter: "X",
  x: "X",
  web: "the dashboard",
  webchat: "the dashboard",
  gateway: "the dashboard",
  dashboard: "the dashboard",
  ws: "the dashboard",
  cli: "the command line",
  cron: "a check-in",
};

/**
 * A channel id (`telegram.default`, `discord.work`) as its name: `Telegram`,
 * `Discord (work)`. An unknown kind is tidied (`my_bridge.default` is
 * `My bridge`); nothing in, nothing out.
 */
export function channelWords(channelId: string | null | undefined): string {
  const raw = (channelId ?? "").trim();
  if (raw === "") return "";
  const dot = raw.indexOf(".");
  const kind = dot > 0 ? raw.slice(0, dot) : raw;
  const alias = dot > 0 ? raw.slice(dot + 1) : "";
  const name = CHANNEL_NAMES[kind.toLowerCase()] ?? tidyKey(kind);
  return alias && alias.toLowerCase() !== "default" ? `${name} (${tidyKey(alias).toLowerCase()})` : name;
}

/** `Lio on Telegram`: who a chat was with and where, never `Lio on telegram.default`. */
export function chatWithWords(who: string, channelId: string | null | undefined): string {
  const where = channelWords(channelId);
  return where ? `${who} on ${where}` : who;
}

/** A key as a short sentence: `some_kind` is `Some kind`, `job-pay` is `Job pay`. Dots are kept (`v1.2`). */
export function tidyKey(key: string | null | undefined): string {
  const words = (key ?? "")
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (words.length === 0) return "";
  const line = words.join(" ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
}

/** The town's ledger kinds as a wallet line names them. One list for every wallet in the app. */
export const WALLET_WORDS: Readonly<Record<string, string>> = {
  sale: "Sold to the crew",
  town_sale: "Maker bonus (town checkout)",
  spend: "Bought in a bay",
  rent: "Rent",
  lease_end: "Lease ended",
  admin_credit: "RC added",
  checkin: "Daily check-in",
  quest: "Stamp quest",
  void: "Passport closed",
  code: "RC code redeemed",
  job_pay: "Paid for a job",
  job_post: "Posted a job",
  job_refund: "Job money returned",
  job_fee: "Job board fee",
  plot: "Plot",
  plot_buy: "Bought a plot",
  plot_sell: "Sold a plot",
  plot_item: "Bought for the plot",
  gift: "Gift",
  tip: "Tip",
  arcade: "Arcade",
  fish: "Fishing",
  fish_sale: "Sold a fish",
  transfer: "RC sent",
  transfer_in: "RC received",
  refund: "Refund",
  bonus: "Bonus",
  welcome: "Welcome gift",
};

/** What a wallet row was, in words: `job_pay` is `Paid for a job`; a kind this list has not met is tidied (`some_kind` is `Some kind`). */
export function walletKindWords(kind: string | null | undefined): string {
  const k = (kind ?? "").trim();
  if (k === "") return "RC moved";
  return WALLET_WORDS[k.toLowerCase()] ?? tidyKey(k);
}

const APP_NAMES: Readonly<Record<string, string>> = {
  "org.telegram.messenger": "Telegram",
  "org.telegram.messenger.web": "Telegram",
  "org.thunderdog.challegram": "Telegram X",
  "com.whatsapp": "WhatsApp",
  "com.whatsapp.w4b": "WhatsApp Business",
  "org.thoughtcrime.securesms": "Signal",
  "com.discord": "Discord",
  "com.Slack": "Slack",
  "com.facebook.orca": "Messenger",
  "com.facebook.katana": "Facebook",
  "com.instagram.android": "Instagram",
  "com.twitter.android": "X",
  "com.snapchat.android": "Snapchat",
  "com.zhiliaoapp.musically": "TikTok",
  "com.reddit.frontpage": "Reddit",
  "com.google.android.gm": "Gmail",
  "com.google.android.apps.messaging": "Messages",
  "com.google.android.calendar": "Calendar",
  "com.google.android.youtube": "YouTube",
  "com.google.android.apps.maps": "Maps",
  "com.google.android.apps.photos": "Photos",
  "com.google.android.dialer": "Phone",
  "com.google.android.deskclock": "Clock",
  "com.google.android.googlequicksearchbox": "Google",
  "com.google.android.gms": "Google Play services",
  "com.google.android.apps.docs": "Drive",
  "com.android.vending": "Play Store",
  "com.android.chrome": "Chrome",
  "com.android.systemui": "Android",
  "com.android.settings": "Settings",
  "com.android.providers.downloads": "Downloads",
  "com.android.phone": "Phone",
  "com.android.mms": "Messages",
  "android": "Android",
  "com.samsung.android.messaging": "Messages",
  "com.samsung.android.dialer": "Phone",
  "com.microsoft.office.outlook": "Outlook",
  "com.microsoft.teams": "Teams",
  "com.spotify.music": "Spotify",
  "com.netflix.mediaclient": "Netflix",
  "com.amazon.mShop.android.shopping": "Amazon",
  "com.tmobile.pr.mytmobile": "T-Mobile",
  "com.tailscale.ipn": "Tailscale",
  "com.termux": "Termux",
  "tech.enlightenedrepublic.caelza": "Caelza",
};

const TLD = new Set(["com", "org", "net", "io", "app", "co", "tech", "dev", "me", "us", "uk", "de", "ai", "tv", "xyz", "info"]);
const VENDOR = new Set(["google", "android", "samsung", "sec", "microsoft", "apple", "amazon", "facebook", "meta", "huawei", "xiaomi", "miui", "oneplus", "motorola", "tmobile", "tcl"]);
const FILLER = new Set(["android", "app", "apps", "mobile", "client", "main", "prod", "release", "lite", "free"]);

/**
 * The app behind a notification: its name when this list knows the package
 * (`org.telegram.messenger` is `Telegram`), else the package tidied to its
 * most telling word, the longest part that is not a web ending, a phone maker
 * or filler (`com.spotify.music` is `Spotify`). A name that is not a package
 * (no dots) is left as it is.
 */
export function appName(pkg: string | null | undefined): string {
  const raw = (pkg ?? "").trim();
  if (raw === "") return "";
  const known = APP_NAMES[raw] ?? APP_NAMES[raw.toLowerCase()];
  if (known) return known;
  if (!raw.includes(".") || /\s/.test(raw)) return raw;
  const parts = raw.split(".").filter(Boolean);
  const rest = parts.filter((p, i) => !(i === 0 && TLD.has(p.toLowerCase())));
  const telling = rest.filter((p) => !VENDOR.has(p.toLowerCase()) && !FILLER.has(p.toLowerCase()));
  // The longest telling part, the first of them on a tie: `pr` in `com.tmobile.pr.mytmobile` is not the name.
  let pick = telling[0] ?? rest[rest.length - 1] ?? raw;
  for (const p of telling) if (p.length > pick.length) pick = p;
  return tidyKey(pick);
}

export interface ChatSlice {
  /** A name the owner or the Runtime gave the chat. */
  name?: string | null;
  /** The first thing said in it, when known. */
  first?: string | null;
  /** ISO time of the chat's start or last message. */
  at?: string | null;
}

/** How many characters of a chat's first words make its label. */
export const CHAT_LABEL_CHARS = 36;

/** A name that is only an id in disguise: `Conversation 38986f7d`, `Session 1a2b3c4d`, a bare uuid. */
export function looksLikeAnId(name: string | null | undefined): boolean {
  const n = (name ?? "").trim();
  if (n === "") return false;
  if (/^(?:conversation|session|chat|thread)\s+[0-9a-f]{6,}(?:-[0-9a-f]{4,})*$/i.test(n)) return true;
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(n) || /^[0-9a-f]{8,}$/i.test(n);
}

/**
 * What a chat is called in a list: its own name when it has a real one, else
 * its first words (cut at a word, with an ellipsis), else its date
 * (`Chat from Dec 26`), else `Chat`. Never an id.
 */
export function chatLabel(chat: ChatSlice, locale = "en-US", timeZone?: string): string {
  const name = (chat.name ?? "").trim();
  if (name !== "" && !looksLikeAnId(name)) return name;
  const first = (chat.first ?? "").replace(/\s+/g, " ").trim();
  if (first !== "") {
    if (first.length <= CHAT_LABEL_CHARS) return first;
    const cut = first.slice(0, CHAT_LABEL_CHARS);
    const space = cut.lastIndexOf(" ");
    return `${(space > 12 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  const at = chat.at ? Date.parse(chat.at) : NaN;
  if (!Number.isNaN(at)) {
    const day = new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric" }).format(new Date(at));
    return `Chat from ${day}`;
  }
  return "Chat";
}

/** When the chat is full enough that the owner should hear about it. */
export const CONTEXT_WARN_AT = 0.8;

/**
 * The context meter in words, for the Simple layout. Nothing while there is
 * plenty of room (the meter is a detail); a plain line once the chat is
 * getting long, so the owner knows why older parts may be forgotten.
 */
export function contextWords(used: number | null | undefined, max: number | null | undefined): string | null {
  if (typeof used !== "number" || typeof max !== "number" || !Number.isFinite(used) || !Number.isFinite(max) || max <= 0) return null;
  const share = used / max;
  if (share < CONTEXT_WARN_AT) return null;
  if (share >= 0.95) return "This chat is nearly full. Shorten it, or clear it to start fresh.";
  return "This chat is getting long. The oldest parts may be summed up soon to make room.";
}

/** `a` or `an` for the word that follows: `an Anthropic key`, `a Maton key`, `an xAI key`, `an NVIDIA key`. */
export function aOrAn(word: string): "a" | "an" {
  const w = word.trim();
  if (w === "") return "a";
  // Said as letters: xAI ("ex"), NVIDIA ("en"), an all-caps short form starting with a vowel sound.
  if (/^x[A-Z]/.test(w)) return "an";
  if (/^[FHLMNRSX][A-Z0-9]+\b/.test(w)) return "an";
  if (/^(?:uni|use|usa|usu|eu|one\b|once\b)/i.test(w)) return "a";
  return /^[aeiou]/i.test(w) ? "an" : "a";
}

/** `Get an Anthropic key`, `Get a Maton key`. */
export function getKeyWords(company: string): string {
  const c = company.trim();
  return c ? `Get ${aOrAn(c)} ${c} key` : "Get a key";
}

/** A name from the town as it is written on a sign: `cade` is `Cade`; `AI Lio` and `Moss Robot` stay. */
export function personName(who: string | null | undefined): string {
  const t = (who ?? "").trim();
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}` : "";
}

const DAY_MS = 24 * 3600 * 1000;

function dayKey(d: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/**
 * A log line's time with its day, so a line from two weeks ago does not read
 * like this morning: `08:08 AM` today, `Yesterday 08:08 AM`, else
 * `Dec 13, 08:08 AM` (with the year when it is not this one).
 */
export function logWhen(atMs: number | null | undefined, now = Date.now(), locale = "en-US", timeZone?: string): string {
  if (typeof atMs !== "number" || !Number.isFinite(atMs)) return "";
  const d = new Date(atMs);
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: "2-digit", minute: "2-digit" }).format(d);
  const day = dayKey(d, timeZone);
  if (day === dayKey(new Date(now), timeZone)) return time;
  if (day === dayKey(new Date(now - DAY_MS), timeZone)) return `Yesterday ${time}`;
  const sameYear = day.slice(0, 4) === dayKey(new Date(now), timeZone).slice(0, 4);
  const date = new Intl.DateTimeFormat(locale, sameYear ? { timeZone, month: "short", day: "numeric" } : { timeZone, month: "short", day: "numeric", year: "numeric" }).format(d);
  return `${date}, ${time}`;
}

/** How long a friend the Mind has not felt yet still reads as new. */
export const NEW_FRIEND_MS = 3 * DAY_MS;

/**
 * The word on a friend the Mind has no bond with yet (the town's record only):
 * `new` for someone met in the last few days with one exchange, `in town`
 * after that, so a friend of two weeks is not "new" for ever.
 */
export function townOnlyWord(lastAtSecs: number | null | undefined, exchanges: number | null | undefined, now = Date.now()): "new" | "in town" {
  const recent = typeof lastAtSecs === "number" && Number.isFinite(lastAtSecs) && lastAtSecs > 0 && now - lastAtSecs * 1000 <= NEW_FRIEND_MS;
  return recent && (exchanges ?? 0) <= 1 ? "new" : "in town";
}

/**
 * The other phones this one reaches, in words. "Paired" also names the screens
 * signed in to the dashboard (the Other devices tab), which is a different
 * list, so this says what it counts.
 */
export function otherPhonesWords(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "no other phones linked";
  return count === 1 ? "1 other phone linked" : `${count} other phones linked`;
}
