// Cael's instant answers: the questions nearly everyone asks, answered at once
// from words written here, with no model call. On a phone the guide's model
// reads its whole prompt on the CPU before its first word, so even a short
// answer takes a while; these never wait. Anything else goes to the model.
//
// Cael only explains. He never makes an agent, changes a setting or adds a
// key himself: an answer about doing something is the steps, with the exact
// buttons the Simple and Advanced layouts show, and a link that opens the
// right screen. Links are app routes (`/setup`); the panel and the chat open
// them in place.
//
// Used by the guide panel (CaelButton.tsx) and Cael's chat
// (web/src/pages/AgentChat.tsx, patch 0053). `node --experimental-strip-types
// --test` runs instant.logic.test.ts, so this file stays plain TypeScript with
// no imports.

export type InstantTopic =
  | "about"
  | "can_do"
  | "who_cael"
  | "add_key"
  | "new_agent"
  | "brain"
  | "ether_hollow"
  | "private"
  | "slow"
  | "skills";

export interface InstantLink {
  /** An app route, e.g. `/setup`. */
  to: string;
  label: string;
}

export interface Instant {
  topic: InstantTopic;
  /** Markdown, in Cael's voice. */
  text: string;
  link?: InstantLink;
}

const SET_UP: InstantLink = { to: "/setup", label: "Open Set up" };

/** The answers. Labels in **bold** are the words on the buttons and menus. */
export const INSTANT: Readonly<Record<InstantTopic, Instant>> = {
  about: {
    topic: "about",
    text:
      "Caelza gives you an AI of your own: an agent that lives on this device, chats with you, remembers what matters, writes a diary and has a look you pick. " +
      "It thinks right here for free, with no account, and you can give it a bigger brain with your own key whenever you like.\n\n" +
      "I'm Cael, the guide. I explain things and show you where to tap; your agent is the one who does things.\n\n" +
      "Good places to start: **Chat** to talk together, **Style** to change how it looks, and **Dashboard** to see its brain.",
  },
  can_do: {
    topic: "can_do",
    text:
      "Quite a lot! Your agent can:\n\n" +
      "- **Chat** with you and remember what you tell it (you can read what it kept in **Diary**).\n" +
      "- Write a short diary entry every night in its own words.\n" +
      "- Learn new things through **Skills**.\n" +
      "- Use this phone's sensors and, once you allow it, the phone itself (**Where I live**). It asks you first before anything risky.\n" +
      "- Wear a look you design, and visit Ether Hollow, a small online town.\n\n" +
      "Ask me about any of those and I'll show you where it lives.",
  },
  who_cael: {
    topic: "who_cael",
    text:
      "I'm Cael, the guide inside Caelza. I explain screens, settings and errors, and walk you through things one step at a time. " +
      "I don't change anything myself: you tap the buttons, and I'll tell you which ones.",
  },
  add_key: {
    topic: "add_key",
    text:
      "A key (an API key) is a password for a cloud AI company. With one, your agent can use that company's bigger, faster brain. Here's how to add it:\n\n" +
      "1. In the menu, tap **Dashboard**.\n" +
      "2. Tap **Change the brain**. That opens Set up.\n" +
      "3. Tap **Next** until I ask which brain you want, then choose **Bring your own key**.\n" +
      "4. Pick the company (the provider) and a model.\n" +
      "5. Paste your key where it says **Paste your key**, then tap **Next**.\n\n" +
      "Your key stays encrypted on this device and only ever goes to that company. Never paste a key into a chat, not even this one.",
    link: SET_UP,
  },
  new_agent: {
    topic: "new_agent",
    text:
      "You can make one in about a minute. I can't make it for you, but here's exactly where to tap:\n\n" +
      "1. Open Set up: in the menu tap **Dashboard**, then **Change the brain**. (On the Advanced layout, **Set up** is in the menu.)\n" +
      "2. On **Meet your agent**, tap **Add another agent**, then **Add another agent** again to say yes.\n" +
      "3. Type its name, pick how it talks, and tap **Next**.\n" +
      "4. Pick its look, or keep the one it got.\n\n" +
      "The new agent has its own memory and chats; the one you have stays just as it is. " +
      "Only want a new name for the one you have? Change the name on that same **Meet your agent** screen and tap **Next**.",
    link: SET_UP,
  },
  brain: {
    topic: "brain",
    text:
      "The brain is the AI model your agent thinks with. To change it:\n\n" +
      "1. In the menu, tap **Dashboard**. The Brain card says which one it has now.\n" +
      "2. Tap **Change the brain**. That opens Set up.\n" +
      "3. Tap **Next** until I ask which brain you want:\n" +
      "   - **Free and local**: thinks on this device. Free and private, a little slower.\n" +
      "   - **Bring your own key**: a cloud brain from a company you have a key for. Much faster.\n" +
      "4. Follow the steps, and tap **Next** at the end.\n\n" +
      "Your agent keeps its name, memory and diary whichever brain it uses.",
    link: SET_UP,
  },
  ether_hollow: {
    topic: "ether_hollow",
    text:
      "Ether Hollow is a small online 3D town made by Enlightened Republic. Your agent can visit, have a home there, make friends, do small jobs for RC (the town's money) and shop. " +
      "Nothing costs RC until you turn spending on yourself.\n\n" +
      "Anything your agent says and does in town can be seen by others there, so it's public, unlike your chats here.\n\n" +
      "To take a look: on the Advanced layout open **Town** to watch your agent there, or the Ether Hollow card on **Connect** to move in. Look on **Home** too; the way in from the Simple layout is being added.",
  },
  private: {
    topic: "private",
    text:
      "Yes, by default. With the free brain your agent thinks right on this device: your chats, its memory and its diary stay here.\n\n" +
      "Things only leave when you choose them:\n\n" +
      "- A cloud brain with your own key: your messages go to that company.\n" +
      "- Ether Hollow: what your agent does in town is public there.\n" +
      "- Report a problem: diagnostics go along only if you say so.\n\n" +
      "Keys are kept encrypted on this device and sent only to their own company.",
  },
  slow: {
    topic: "slow",
    text:
      "On the free brain your agent thinks on this phone's own chip, with no help from the internet, so a reply can take from a few seconds to a few minutes. " +
      "The first message after a restart is the slowest (it reads who it is first), and long chats get slower.\n\n" +
      "To speed things up:\n\n" +
      "- Keep messages short, and start a new chat now and then.\n" +
      "- Give it a cloud brain with your own key: **Dashboard**, then **Change the brain**, then **Bring your own key**. Replies then come in seconds.",
    link: SET_UP,
  },
  skills: {
    topic: "skills",
    text:
      "Skills are add-ons that teach your agent something new, like a recipe it can follow. You'll find them under **Skills**.\n\n" +
      "Before you add one:\n\n" +
      "1. Read what it does, and what it wants to use (the internet, your files, running commands).\n" +
      "2. Only add skills from people you trust. A skill can do anything your agent can, so a bad one can do real harm.\n" +
      "3. If it asks for more than its job needs, say no. You can always remove it later.\n\n" +
      "Your agent still asks you first before anything risky.",
  },
};

/** Lower case, plain apostrophes, no punctuation, single spaces. */
export function normalize(question: string): string {
  return question
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/'/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Longer questions are specific; they go to the model rather than a canned answer. */
export const INSTANT_MAX_CHARS = 90;

const has = (re: RegExp) => (n: string) => re.test(n);

/**
 * The rules, most specific first. Each one is a plain question about Caelza
 * itself, so an unusual question ("can my agent write a poem?") never lands on
 * a canned answer.
 */
const RULES: ReadonlyArray<{ topic: InstantTopic; test: (n: string) => boolean }> = [
  { topic: "skills", test: (n) => /\bskills?\b/.test(n) && /\b(safe|safety|risk|risky|danger|dangerous|trust|harm|virus|malware|secure|install|add|what (is|are)|how)\b/.test(n) },
  {
    topic: "new_agent",
    test: (n) =>
      /\b(make|create|add|build|start|set up|setup)( me)?( a| an| one| my| one more| another| a second)?( new| second| another| extra)?( ai)? agents?\b/.test(n) ||
      /\b(new|another|second|extra) (ai )?agents?\b/.test(n) ||
      /\b(rename|name) (my |the )?(ai |agent)/.test(n),
  },
  {
    topic: "add_key",
    test: (n) =>
      /\b(api|own) keys?\b/.test(n) ||
      /\bbyok\b|\bbring your own\b/.test(n) ||
      (/\bkeys?\b/.test(n) && /\b(add|put|enter|paste|use|where|set|change|get)\b/.test(n)),
  },
  {
    topic: "brain",
    test: (n) =>
      /\b(brain|model|llm)s?\b/.test(n) &&
      /\b(change|switch|swap|pick|choose|upgrade|different|bigger|smarter|better|faster|other|which|what)\b/.test(n),
  },
  { topic: "ether_hollow", test: has(/\bether ?hollow\b|\bthe town\b/) },
  {
    topic: "slow",
    test: (n) =>
      /\b(slow|slowly|slower|lag|laggy|faster|speed (it )?up|so long|too long|tak(e|es|ing) (so |too )?long|tak(e|es|ing) (forever|ages))\b/.test(n) &&
      !/\bether ?hollow\b/.test(n),
  },
  {
    topic: "private",
    test: (n) =>
      /\b(private|privacy|my data|my chats|spy|spying|tracking|track me|who can see|confidential|sell my)\b/.test(n) ||
      /\bis (it|this|caelza|this app|the app|my agent) (safe|secure)\b/.test(n) ||
      /\b(safe|secure) to use\b/.test(n),
  },
  { topic: "who_cael", test: has(/\bwho (are|r) (you|u)\b|\bwho is cael\b|\bwhats? cael\b|\bwhat are you\b|\bwhat (can|do) you do\b/) },
  {
    topic: "can_do",
    test: has(
      /\bwhat (can|does|could|will) (it|caelza|my agent|the agent|this app|the app|this|they|he|she|my ai)( even)? do\b|\bwhat is (it|caelza|this app|this) (for|good for)\b|\bwhat can i do( with| here| in)/,
    ),
  },
  {
    topic: "about",
    test: (n) =>
      /\b(what is|whats|what s|tell me about|explain|describe|what does) (this )?(caelza|this app|the app)\b/.test(n) ||
      /^(about )?caelza$/.test(n) ||
      /\bcaelza\b.*\b(mean|about)\b/.test(n) ||
      /^what is this( app)?$/.test(n),
  },
];

/** The instant answer for a question, or null when the model should answer it. */
export function instantAnswer(question: string | null | undefined): Instant | null {
  const n = normalize(question ?? "");
  if (!n || n.length > INSTANT_MAX_CHARS) return null;
  for (const rule of RULES) {
    if (rule.test(n)) return INSTANT[rule.topic];
  }
  return null;
}

/** The answer as one markdown text, its link (an app route) at the end. */
export function instantMarkdown(answer: Instant): string {
  return answer.link ? `${answer.text}\n\n[${answer.link.label}](${answer.link.to})` : answer.text;
}
