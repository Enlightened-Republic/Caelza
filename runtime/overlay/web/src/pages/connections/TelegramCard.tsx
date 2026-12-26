// Telegram in Connections (rules in lib/telegram.logic.ts, reads and writes
// in lib/telegram.ts). Three steps in plain words, no terminal and no numeric
// id to look up:
//   1. Make a bot with BotFather and paste its token. Telegram is asked
//      whether the token is real before it is saved; a saved token is never
//      shown again, not even part of it.
//   2. Send the bot any message from your own Telegram.
//   3. The card shows who wrote ("Is this you? …"); one tap makes that
//      account the only one the bot answers.
// Then: Connected / Not connected, "Send me a test message", Disconnect.
import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Eye, EyeOff, Send } from "lucide-react";

import { Badge, Button, Card } from "@/components/ui";
import type { ConnectionsState } from "@/lib/connections";
import { bindOwner, disconnect, findSenders, readTelegram, saveToken, sendTest, type TelegramState } from "@/lib/telegram";
import { BOTFATHER_URL, botLink, connectedWords, personWords, stageBadge, tokenOk, tokenPasteWords, type TgPerson } from "@/lib/telegram.logic";

const MUTED = { color: "var(--pc-text-muted)" } as const;
const ERROR = { color: "var(--color-status-error)" } as const;

type Busy = "save" | "find" | "bind" | "test" | "off" | null;

function words(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export default function TelegramCard({ st }: { st: ConnectionsState | null }) {
  const [tg, setTg] = useState<TelegramState | null>(null);
  const [round, setRound] = useState(0);
  const [token, setToken] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  /** Who wrote to the bot, once asked (null before the first look). */
  const [senders, setSenders] = useState<TgPerson[] | null>(null);
  /** The paste box is open on a bot that already has a token. */
  const [replacing, setReplacing] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const agent = st?.agent ?? null;

  useEffect(() => {
    if (!agent) return;
    let cancelled = false;
    readTelegram(agent)
      .then((s) => {
        if (!cancelled) setTg(s);
      })
      .catch((e) => {
        if (!cancelled) setNote({ tone: "error", text: `Couldn't read the Telegram settings: ${words(e)}` });
      });
    return () => {
      cancelled = true;
    };
  }, [agent, round]);

  const refresh = useCallback(() => setRound((n) => n + 1), []);
  const run = async (what: Exclude<Busy, null>, work: () => Promise<{ tone: "ok" | "error"; text: string } | null>) => {
    if (busy) return;
    setBusy(what);
    setNote(null);
    try {
      setNote(await work());
    } catch (e) {
      setNote({ tone: "error", text: words(e) });
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const save = () => {
    if (!tg || !agent || !tokenOk(token)) return;
    const t = token;
    // The box empties at once: the token is not kept in the page past this call.
    setToken("");
    setShown(false);
    void run("save", async () => {
      const bot = await saveToken(agent, tg, t);
      setReplacing(false);
      setSenders(null);
      return { tone: "ok", text: bot ? `Saved. Your bot is @${bot.username}.` : "Saved." };
    });
  };

  const find = () => {
    if (!tg) return;
    void run("find", async () => {
      setSenders(await findSenders(tg));
      return null;
    });
  };

  const bind = (id: string) => {
    if (!tg || !agent) return;
    void run("bind", async () => {
      await bindOwner(agent, tg, id);
      setSenders(null);
      return { tone: "ok", text: "Connected. Send your bot a message and your agent answers." };
    });
  };

  const test = () => {
    if (!tg) return;
    void run("test", async () => {
      await sendTest(tg);
      return { tone: "ok", text: "✓ Sent. Look in Telegram." };
    });
  };

  const off = () => {
    if (!tg || !st) return;
    void run("off", async () => {
      await disconnect(tg, st.agents.map((a) => a.name));
      setSenders(null);
      setReplacing(false);
      return { tone: "ok", text: "Disconnected. The bot's token is gone from this device." };
    });
  };

  const stage = tg?.cfg.stage ?? null;
  const badge = stageBadge(stage);
  const link = botLink(tg?.bot ?? null);
  const paste = tokenPasteWords(token);
  const pasteBox = stage === "none" || replacing;

  return (
    <Card id="telegram" data-connection="telegram" data-telegram-stage={stage ?? ""}>
      <div className="flex items-center gap-2 flex-wrap">
        <Send className="h-5 w-5" aria-hidden="true" />
        <h2 className="text-base font-semibold text-pc-text">Telegram</h2>
        <Badge tone={badge.tone}>{badge.text}</Badge>
      </div>
      <p className="mt-1 text-sm" style={MUTED}>
        Talk to your agent from the Telegram app, wherever you are. Only you can: your bot answers nobody else.
      </p>

      {tg?.problem ? (
        <p className="mt-2 text-sm" role="alert" style={ERROR} data-telegram-problem>
          {tg.problem}
        </p>
      ) : null}

      {stage === "connected" && tg ? (
        <section className="mt-2" data-telegram-connected>
          <p className="text-sm text-pc-text">{connectedWords(tg.owner, tg.bot)}</p>
          {tg.cfg.others ? (
            <p className="mt-1 text-sm" role="alert" style={ERROR} data-telegram-others>
              Someone else is allowed on this bot too.{" "}
              <button type="button" className="cz-link" disabled={busy !== null} onClick={() => tg.cfg.ownerId && bind(tg.cfg.ownerId)}>
                Make it only me
              </button>
            </p>
          ) : null}
        </section>
      ) : null}

      {stage === "off" && tg ? (
        <section className="mt-2" data-telegram-off>
          <p className="text-sm text-pc-text">Your bot is switched off, so your agent isn't answering on Telegram.</p>
          <Button className="mt-2" variant="primary" size="md" disabled={busy !== null} onClick={() => tg.cfg.ownerId && bind(tg.cfg.ownerId)} data-telegram-on>
            {busy === "bind" ? "Switching on…" : "Switch it back on"}
          </Button>
        </section>
      ) : null}

      {stage === "token" && tg && !replacing ? (
        <section className="mt-2 space-y-2" data-telegram-pair>
          <p className="text-sm text-pc-text">
            ✓ Bot saved{tg.bot ? `: @${tg.bot.username}` : ""}.{" "}
            <button type="button" className="cz-link" onClick={() => setReplacing(true)}>
              Use a different bot
            </button>
          </p>
          <div>
            <div className="cz-kicker">Step 2 · Say hello to your bot</div>
            <p className="text-sm" style={MUTED}>
              Open your bot in Telegram and send it any message, like “hello”. Then come back and tap the button.
            </p>
            {link ? (
              <a className="cz-link mt-1 inline-flex items-center gap-1 text-sm" href={link} target="_blank" rel="noreferrer" data-telegram-open>
                Open @{tg.bot?.username} in Telegram <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}
          </div>
          <Button variant={senders && senders.length ? "ghost" : "primary"} size="md" disabled={busy !== null} onClick={find} data-telegram-find>
            {busy === "find" ? "Looking…" : senders === null ? "I sent it" : "Look again"}
          </Button>
          {senders !== null && senders.length === 0 ? (
            <p className="text-sm" role="status" style={MUTED} data-telegram-nobody>
              I don't see a message yet. Send your bot a message in Telegram, then tap “Look again”.
            </p>
          ) : null}
          {senders && senders.length > 0 ? (
            <div data-telegram-who>
              <div className="cz-kicker">Step 3 · Is this you?</div>
              <ul className="mt-1 space-y-2">
                {senders.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-sm text-pc-text">{personWords(p)}</span>
                    <Button variant="primary" size="md" disabled={busy !== null} onClick={() => p.id && bind(p.id)} data-telegram-bind>
                      {busy === "bind" ? "Connecting…" : "Yes, that's me"}
                    </Button>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs" style={MUTED}>
                Only the account you pick can talk to your agent. Not you? Don't tap it: send your bot a message and look again.
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      {pasteBox ? (
        <section className="mt-2" data-telegram-token>
          <div className="cz-kicker">{replacing ? "A different bot" : "Step 1 · Make a bot"}</div>
          <p className="text-sm" style={MUTED}>
            In Telegram, open BotFather, send <strong>/newbot</strong> and answer its two questions (a name, then a username ending in “bot”). It gives you a token: one long line of numbers and
            letters. Copy it and paste it here.
          </p>
          <a className="cz-link mt-1 inline-flex items-center gap-1 text-sm" href={BOTFATHER_URL} target="_blank" rel="noreferrer">
            Open BotFather in Telegram <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <label className="mt-2 block" htmlFor="key-telegram">
            <div className="cz-kicker">Paste your bot's token</div>
            <div className="cz-input-row">
              <input
                id="key-telegram"
                className="cz-input"
                type={shown ? "text" : "password"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    save();
                  }
                }}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                data-key-box
              />
              <button type="button" className="cz-icon-btn" aria-label={shown ? "Hide the token" : "Show the token"} onClick={() => setShown((v) => !v)}>
                {shown ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </label>
          {paste ? <p className="cz-note text-xs">{paste}</p> : null}
          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <Button variant="primary" size="md" disabled={!tg || busy !== null || !tokenOk(token)} onClick={save} data-save>
              {busy === "save" ? "Checking with Telegram…" : "Save"}
            </Button>
            {replacing ? (
              <Button variant="ghost" size="md" disabled={busy !== null} onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {stage === "connected" || stage === "off" ? (
        <div className="mt-2 flex items-center gap-2 flex-wrap">
          {stage === "connected" ? (
            <Button variant="primary" size="md" disabled={busy !== null} onClick={test} data-telegram-test>
              {busy === "test" ? "Sending…" : "Send me a test message"}
            </Button>
          ) : null}
          <Button variant="ghost" size="md" disabled={busy !== null} onClick={off} data-telegram-disconnect>
            {busy === "off" ? "Disconnecting…" : "Disconnect"}
          </Button>
          {link ? (
            <a className="cz-link inline-flex items-center gap-1 text-sm" href={link} target="_blank" rel="noreferrer">
              Open @{tg?.bot?.username} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ) : null}

      {note ? (
        <p className="mt-2 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? ERROR : MUTED} data-telegram-note={note.tone}>
          {note.text}
        </p>
      ) : null}
      <p className="mt-2 text-xs" style={MUTED}>
        The token stays encrypted on this device and is never shown again. Your agent can only answer on Telegram while Caelza is running here.
      </p>
    </Card>
  );
}
