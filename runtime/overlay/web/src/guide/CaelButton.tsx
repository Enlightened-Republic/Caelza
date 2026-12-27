// Cael in the top bar of every page (vision §3.4: "explain this screen",
// answered by the Guide). The button is his look, blinking. The panel says
// what the screen is and the next step, in his words, with no model needed;
// below that the owner can ask him anything about it, and the answer streams
// from the `cael` agent over the gateway's chat socket in one guide
// conversation the browser keeps. Without Cael set up, the panel still
// explains the screen and points at the setup. The common questions (what is
// Caelza, how do I add a key, make a new agent...) are answered at once from
// instant.logic.ts with no model call, with a button that opens the right
// screen; Cael only explains, he never does it himself. A model's thinking
// (`<think>`, a stray `</think>`) never shows.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { Send, X } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { getQuickstartState } from "@/lib/api";
import { useBackCloses } from "@/lib/backClose";
import { t } from "@/lib/i18n";
import { stripThink } from "@/lib/think.logic";
import { WebSocketClient } from "@/lib/ws";
import { AgentLook } from "@/looks/Look";
import { TownLookSync } from "@/components/TownLookSync";
import {
  EMPTY_REPLY,
  caelReady,
  foldReply,
  guideSessionId,
  nextRoute,
  question,
  questionOk,
  screenKeys,
  screenOf,
  type Reply,
} from "./guide.logic";
import { instantAnswer, type InstantLink } from "./instant.logic";

/** The page's title string key per screen (the top bar's own table, by screen). */
const TITLE_KEYS: Record<ReturnType<typeof screenOf>, string> = {
  home: "nav.home",
  bodies: "nav.bodies",
  memory: "nav.memory",
  procedures: "nav.procedures",
  agents: "nav.agents",
  agent: "nav.agent",
  looks: "nav.looks",
  shop: "nav.shop",
  town: "nav.town",
  connect: "nav.connect",
  setup: "nav.setup",
  quickstart: "nav.quickstart",
  config: "nav.config",
  tools: "nav.tools",
  skills: "nav.skills",
  sops: "nav.sops",
  runs: "nav.runs",
  integrations: "nav.integrations",
  plugins: "nav.plugins",
  cron: "nav.cron",
  dashboard: "nav.dashboard",
  logs: "nav.logs",
  pairing: "nav.pairing",
  doctor: "nav.doctor",
  canvas: "nav.canvas",
  acp: "nav.acp",
  other: "sidebar.brand",
};

/** How long a question may wait for the whole answer: a phone's own model can take a few minutes. */
const ANSWER_TIMEOUT_MS = 300_000;

/**
 * Links in his answer: an app route (`/setup`) opens that screen here and closes the panel; any
 * other link opens a new tab, so the page under the panel stays; in-page anchors keep theirs.
 */
function answerLinks(onClose: () => void): Components {
  return {
    a: ({ node: _node, href, children, ...props }) =>
      href?.startsWith("/") && !href.startsWith("//") ? (
        <Link to={href} onClick={onClose} className="underline">
          {children}
        </Link>
      ) : href?.startsWith("#") ? (
        <a {...props} href={href}>
          {children}
        </a>
      ) : (
        <a {...props} href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      ),
  };
}

export function CaelButton() {
  const [open, setOpen] = useState(false);
  // One closer for the panel's life: a new one per top-bar render would re-run
  // the panel's effects and drop a streaming answer.
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        type="button"
        className="cz-cael-btn"
        aria-label={t("guide.open")}
        title={t("guide.open")}
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <AgentLook alias="cael" size={30} />
      </button>
      {/* One look everywhere: the residents' looks reach the town from whichever page is open. */}
      <TownLookSync />
      {/* Into the body: the top bar's backdrop blur would otherwise be the
          containing block of this fixed panel and clip it to 56 px. */}
      {open && typeof document !== "undefined" ? createPortal(<GuidePanel onClose={close} />, document.body) : null}
    </>
  );
}

function GuidePanel({ onClose }: { onClose: () => void }) {
  const { pathname } = useLocation();
  const screen = screenOf(pathname);
  const keys = screenKeys(screen);
  const title = t(TITLE_KEYS[screen]);
  const next = nextRoute(screen);
  const [agents, setAgents] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [reply, setReply] = useState<Reply | null>(null);
  const [busy, setBusy] = useState(false);
  // The screen an instant answer points at, shown as a button under it.
  const [answerLink, setAnswerLink] = useState<InstantLink | null>(null);
  const markdownComponents = useMemo(() => answerLinks(onClose), [onClose]);
  const client = useRef<WebSocketClient | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const askBox = useRef<HTMLInputElement>(null);
  // The latest closer, read by the Escape listener: the listener itself is
  // bound once, so a re-rendered parent never re-binds or tears anything down.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Android's Back closes Cael's panel first, then goes back a page.
  useBackCloses(true, onClose);

  useEffect(() => {
    let cancelled = false;
    getQuickstartState()
      .then((s) => {
        if (!cancelled) setAgents(s.agents);
      })
      .catch(() => {
        if (!cancelled) setAgents([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Escape closes; the socket and the timer go with the panel, and only with
  // it (the effect runs once: a mid-answer re-render must not disconnect).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      client.current?.disconnect();
      client.current = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // Focus: the ask box once Cael is known to be there (it mounts disabled, so
  // autoFocus would not take), the panel itself until then.
  useEffect(() => {
    if (agents !== null && caelReady(agents)) askBox.current?.focus();
    else panel.current?.focus();
  }, [agents]);

  const finish = () => {
    setBusy(false);
    client.current?.disconnect();
    client.current = null;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  const ask = () => {
    if (busy || !questionOk(text)) return;
    const q = text.trim();
    setAsked(q);
    setText("");
    // A common question: the written answer, at once, no model call.
    const instant = instantAnswer(q);
    if (instant) {
      setReply({ text: instant.text, done: true, error: null });
      setAnswerLink(instant.link ?? null);
      return;
    }
    setAnswerLink(null);
    setReply(EMPTY_REPLY);
    setBusy(true);
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
    const ws = new WebSocketClient({ agentAlias: "cael", sessionId: guideSessionId(storage), autoReconnect: false });
    client.current = ws;
    let current: Reply = EMPTY_REPLY;
    ws.onMessage = (msg) => {
      // Session bookkeeping messages carry no text; the fold ignores them.
      current = foldReply(current, msg);
      setReply(current);
      if (current.done) finish();
    };
    ws.onOpen = () => {
      try {
        ws.sendMessage(question(title, pathname, q));
      } catch (e) {
        current = { ...current, done: true, error: e instanceof Error ? e.message : String(e) };
        setReply(current);
        finish();
      }
    };
    ws.onClose = () => {
      if (!current.done) {
        current = { ...current, done: true, error: current.text ? null : t("guide.closed") };
        setReply(current);
        finish();
      }
    };
    ws.onError = () => {
      if (!current.done) {
        current = { ...current, done: true, error: t("guide.closed") };
        setReply(current);
        finish();
      }
    };
    timer.current = setTimeout(() => {
      if (!current.done) {
        current = { ...current, done: true, error: current.text ? null : t("guide.timeout") };
        setReply(current);
        finish();
      }
    }, ANSWER_TIMEOUT_MS);
    ws.connect();
  };

  const ready = agents === null ? null : caelReady(agents);
  // What the owner reads: the answer, never the model's thinking.
  const shown = reply ? stripThink(reply.text) : "";

  return (
    <div className="cz-guide-backdrop" onClick={onClose} role="presentation">
      <div
        ref={panel}
        className="cz-guide-panel"
        role="dialog"
        aria-modal="true"
        aria-label={t("guide.title")}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cz-guide-head">
          <AgentLook alias="cael" size={56} talking={busy} />
          <div className="min-w-0 flex-1">
            <div className="cz-kicker cz-kicker-violet">{t("guide.title")}</div>
            <div className="text-sm font-semibold text-pc-text truncate">{t("guide.this_screen")} {title}</div>
          </div>
          <button type="button" className="cz-icon-btn cz-guide-close" aria-label={t("guide.close")} onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="cz-bubble cz-guide-bubble">
          <div className="cz-bubble-text">
            <p>{t(keys.text)}</p>
            <p className="cz-note">
              {t(keys.next)}{" "}
              {next ? (
                <Link to={next} className="underline" onClick={onClose}>
                  {t("guide.go")}
                </Link>
              ) : null}
            </p>
          </div>
        </div>

        {asked ? (
          <div className="cz-guide-thread" aria-live="polite">
            <div className="cz-guide-q">{asked}</div>
            <div className={`cz-guide-a${reply?.done && shown ? " chat-markdown" : ""}`}>
              {shown ? (
                reply?.done ? (
                  /* Whole: his answer as markdown, in the chat's styles. While it streams, the words as they come. */
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{shown}</ReactMarkdown>
                ) : (
                  shown
                )
              ) : busy ? (
                t("guide.thinking")
              ) : null}
              {reply?.done && answerLink ? (
                <p>
                  <Link to={answerLink.to} className="cz-btn cz-btn-primary" onClick={onClose} data-guide-answer-link>
                    {answerLink.label}
                  </Link>
                </p>
              ) : null}
              {reply?.error ? <div className="cz-guide-err">{reply.error}</div> : null}
            </div>
          </div>
        ) : null}

        {ready === false ? (
          <p className="cz-note">
            {t("guide.not_set_up")}{" "}
            <Link to="/setup" className="underline" onClick={onClose}>
              {t("guide.set_up")}
            </Link>
          </p>
        ) : (
          <form
            className="cz-guide-ask"
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
          >
            <input
              ref={askBox}
              className="cz-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("guide.ask_placeholder")}
              aria-label={t("guide.ask_placeholder")}
              disabled={busy || ready === null}
              maxLength={2000}
            />
            <button type="submit" className="cz-btn cz-btn-primary cz-guide-send" disabled={busy || ready !== true || !questionOk(text)} aria-label={t("guide.send")}>
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>{t("guide.send")}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
