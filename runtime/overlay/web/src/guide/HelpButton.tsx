// Help in the top bar of every page: what this screen is, the next step, and written answers to
// the questions nearly everyone asks (instant.logic.ts), at once and with no model. Anything else
// is a question for the owner's own agent, so the panel points there. It is nobody: no name and no
// face. The owner's agent is the only character in Caelza.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { CircleHelp, Send, X } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { useBackCloses } from "@/lib/backClose";
import { t } from "@/lib/i18n";
import { nextRoute, questionOk, screenKeys, screenOf } from "./guide.logic";
import { instantAnswer, type Instant } from "./instant.logic";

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

/**
 * Links in an answer: an app route (`/setup`) opens that screen here and closes the panel; any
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

export function HelpButton() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" className="cz-help-btn" aria-label={t("guide.open")} title={t("guide.open")} aria-expanded={open} onClick={() => setOpen(true)} data-help-open>
        <CircleHelp className="h-5 w-5" aria-hidden="true" />
      </button>
      {/* Into the body: the top bar's backdrop blur would otherwise be the
          containing block of this fixed panel and clip it to 56 px. */}
      {open && typeof document !== "undefined" ? createPortal(<HelpPanel onClose={close} />, document.body) : null}
    </>
  );
}

function HelpPanel({ onClose }: { onClose: () => void }) {
  const { pathname } = useLocation();
  const screen = screenOf(pathname);
  const keys = screenKeys(screen);
  const next = nextRoute(screen);
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<{ q: string; answer: Instant | null } | null>(null);
  const markdownComponents = useMemo(() => answerLinks(onClose), [onClose]);
  const askBox = useRef<HTMLInputElement>(null);
  // Android's Back closes the panel first, then goes back a page.
  useBackCloses(true, onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    askBox.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ask = () => {
    if (!questionOk(text)) return;
    setAsked({ q: text.trim(), answer: instantAnswer(text) });
    setText("");
  };

  // A question with no written answer goes to the owner's own agent.
  const link = asked ? (asked.answer ? asked.answer.link : { to: "/agents", label: t("guide.ask_agent") }) : undefined;

  return (
    <div className="cz-guide-backdrop" onClick={onClose} role="presentation">
      <div className="cz-guide-panel" role="dialog" aria-modal="true" aria-label={t("guide.title")} onClick={(e) => e.stopPropagation()}>
        <div className="cz-guide-head">
          <div className="min-w-0 flex-1">
            <div className="cz-kicker cz-kicker-violet">{t("guide.title")}</div>
            <div className="text-sm font-semibold text-pc-text truncate">
              {t("guide.this_screen")} {t(TITLE_KEYS[screen])}
            </div>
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
            <div className="cz-guide-q">{asked.q}</div>
            <div className="cz-guide-a chat-markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                {asked.answer?.text ?? t("guide.no_answer")}
              </ReactMarkdown>
              {link ? (
                <p>
                  <Link to={link.to} className="cz-btn cz-btn-primary" onClick={onClose} data-guide-answer-link>
                    {link.label}
                  </Link>
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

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
            maxLength={2000}
          />
          <button type="submit" className="cz-btn cz-btn-primary cz-guide-send" disabled={!questionOk(text)} aria-label={t("guide.send")}>
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{t("guide.send")}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
