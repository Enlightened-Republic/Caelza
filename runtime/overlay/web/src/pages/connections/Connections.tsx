// Connections: every key in one spot (a Simple place, lib/simple.logic.ts).
// One card each: the brain (an own key, saved onto the agent that is here the
// way Set up does it), Maton, ElevenLabs. Each says what it does in plain
// words, links to where a key comes from, takes a paste, and has Save, Test
// ("✓ working" or a plain error) and Remove. A saved key is never shown again,
// not even part of it: the card only says that one is saved. Cael explains
// each card from words written here (no model call; Cael only explains).
// Telegram (TelegramCard.tsx): paste the bot's token, say hello to the bot,
// tap "that's me"; only that account can talk to the agent through it.
// Below them: Caelza Free (one tap, off by default, needs crash and error
// reports on), and ONE model picker over every saved brain (each key, Caelza
// Free, the local model), one list per agent. Caelza Plus / Pro (PlusCard.tsx):
// paste the key from the email, Test, Save, and see the plan's credits.
// Turning Caelza Free on or off, or picking a model,
// only moves the agent: every saved key stays saved. Last: Backup brains, the
// list the agent carries on with when its brain runs out of credit or can't be
// reached (BackupBrains.tsx).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Eye, EyeOff, KeyRound, MessageCircleQuestion } from "lucide-react";

import { Badge, Button, Card, PageHeader } from "@/components/ui";
import { keepFocusedFieldInView } from "@/lib/keyboard";
import {
  CONNECTIONS,
  canTest,
  keyRefFor,
  keyStatus,
  pastedLine,
  pasteOk,
  testLine,
  type Connection,
  type TestState,
} from "@/lib/connections.logic";
import { readConnections, removeKey, saveKey, testKey, type ConnectionsState } from "@/lib/connections";
import { errorReportsOn, setErrorReports } from "@/lib/errorReports";
import { REPORTS_LINE } from "@/lib/errorReports.logic";
import { freeAccepted, freeRelay, setFreeAccepted, setRelayOverride, turnOffFree, turnOnFree } from "@/lib/freeTier";
import { FREE_BLOCK_WORDS, FREE_DISCLAIMER, caelMayUseFree, freeBlock, isFree, relayUrl } from "@/lib/freeTier.logic";
import { friendlyModel, getKeyWords, type NameCatalog } from "@/lib/plainWords.logic";
import { useSimple } from "@/lib/simple";
import { defaultModel, modelRows, providerById, type Catalog } from "../setup/setup.logic";
import catalogJson from "../setup/models.json";
import ModelPicker from "./ModelPicker";
import BackupBrains from "./BackupBrains";
import PlusCard from "./PlusCard";
import TelegramCard from "./TelegramCard";
import { isPlus } from "@/lib/plus.logic";
import { baseOf } from "@/lib/ownBrain.logic";

const catalog = catalogJson as unknown as Catalog;
/** A model by its name from the catalog (`Claude Sonnet 5.5`), never its id. */
const brainName = (model: string) => friendlyModel(model, catalogJson as unknown as NameCatalog);
const MUTED = { color: "var(--pc-text-muted)" } as const;
const ERROR = { color: "var(--color-status-error)" } as const;

function words(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function CaelHelp({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="cz-link inline-flex items-center gap-1 text-sm" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-cael-help>
        <MessageCircleQuestion className="h-4 w-4" aria-hidden="true" /> {open ? "Thanks, Cael" : "What's this? Ask Cael"}
      </button>
      {open ? (
        <section className="cz-bubble mt-2" aria-label="Cael says">
          <div className="cz-kicker cz-kicker-violet">Cael says</div>
          <div className="cz-bubble-text text-sm">{text.replace(/\*\*/g, "")}</div>
        </section>
      ) : null}
    </div>
  );
}

function KeyCard({
  c,
  st,
  onChanged,
  extra,
  saveExtra,
  removeNote,
  isSetOverride,
  target,
}: {
  c: Connection;
  st: ConnectionsState | null;
  onChanged: () => void;
  extra?: ReactNode;
  saveExtra?: () => { kind: string; model: string } | undefined;
  removeNote?: string | null;
  /** The brain card: whether the chosen company's key is saved (not just the brain the agent is on). */
  isSetOverride?: boolean;
  /** The brain card: which saved key Test and Remove act on. */
  target?: string | null;
}) {
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const isSet = st ? (isSetOverride ?? st.set[c.id]) : null;

  const save = async () => {
    if (!st || busy || !pasteOk(key)) return;
    const k = key;
    // The box empties at once: the key is not kept in the page past this call.
    setKey("");
    setShown(false);
    setBusy("save");
    setNote(null);
    setTest({ kind: "idle" });
    try {
      await saveKey(c.id, k, st, saveExtra?.());
      setNote({ tone: "ok", text: "Saved. Tap Test to check it works." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: `It wasn't saved. ${words(e).replace(k, "[key]")}` });
    } finally {
      setBusy(null);
    }
  };

  const runTest = async () => {
    if (!st || !canTest(isSet, test)) return;
    setTest({ kind: "testing" });
    try {
      await testKey(c.id, st, target);
      setTest({ kind: "ok" });
    } catch (e) {
      setTest({ kind: "error", message: words(e) });
    }
  };

  const remove = async () => {
    if (!st || busy) return;
    setBusy("remove");
    setNote(null);
    setTest({ kind: "idle" });
    try {
      await removeKey(c.id, st, target);
      setNote({ tone: "ok", text: "Removed." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: words(e) });
    } finally {
      setBusy(null);
    }
  };

  const line = testLine(test);
  return (
    <Card data-connection={c.id} data-key-set={isSet ? "yes" : "no"}>
      <div className="flex items-center gap-2 flex-wrap">
        <KeyRound className="h-5 w-5" aria-hidden="true" />
        <h2 className="text-base font-semibold text-pc-text">{c.title}</h2>
        <Badge tone={isSet ? "ok" : "neutral"}>{keyStatus(isSet)}</Badge>
      </div>
      <p className="mt-1 text-sm" style={MUTED}>
        {c.what}
      </p>
      <CaelHelp text={c.cael} />
      {extra}
      <a className="cz-link mt-2 inline-flex items-center gap-1 text-sm" href={c.keyUrl} target="_blank" rel="noreferrer">
        {c.keyLink} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
      <label className="mt-2 block" htmlFor={`key-${c.id}`}>
        <div className="cz-kicker">{isSet ? "Paste a new key to replace it" : "Paste your key"}</div>
        <div className="cz-input-row">
          <input
            id={`key-${c.id}`}
            className="cz-input"
            type={shown ? "text" : "password"}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void save();
              }
            }}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            data-key-box
          />
          <button type="button" className="cz-icon-btn" aria-label={shown ? "Hide the key" : "Show the key"} onClick={() => setShown((v) => !v)}>
            {shown ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </button>
        </div>
      </label>
      {pastedLine(key) ? <p className="cz-note text-xs">{pasteOk(key) ? pastedLine(key) : "That doesn't look like a whole key. Copy it again."}</p> : null}
      <div className="mt-2 flex items-center gap-2 flex-wrap">
        <Button variant="primary" size="md" disabled={!st || busy !== null || !pasteOk(key)} onClick={() => void save()} data-save>
          {busy === "save" ? "Saving…" : "Save"}
        </Button>
        <Button variant="ghost" size="md" disabled={!canTest(isSet, test)} onClick={() => void runTest()} data-test>
          Test
        </Button>
        {/* Remove is only there when there is a key to remove. */}
        {isSet ? (
          <Button variant="ghost" size="md" disabled={busy !== null} onClick={() => void remove()} data-remove>
            {busy === "remove" ? "Removing…" : "Remove"}
          </Button>
        ) : null}
      </div>
      {line ? (
        <p className="mt-1 text-sm" role={test.kind === "error" ? "alert" : "status"} style={test.kind === "error" ? ERROR : MUTED} data-test-line={test.kind}>
          {line}
        </p>
      ) : null}
      {removeNote && isSet ? <p className="mt-1 text-xs" style={MUTED}>{removeNote}</p> : null}
      {note ? (
        <p className="mt-1 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? ERROR : MUTED}>
          {note.text}
        </p>
      ) : null}
    </Card>
  );
}

function FreeCard({ st, onChanged, onGate }: { st: ConnectionsState | null; onChanged: () => void; onGate: () => void }) {
  const [reports, setReports] = useState(errorReportsOn());
  const [accepted, setAccepted] = useState(freeAccepted());
  const [relay, setRelay] = useState(freeRelay());
  const [tryRelay, setTryRelay] = useState("");
  const [busy, setBusy] = useState(false);
  const [cael, setCael] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const on = isFree(st?.provider);
  const block = freeBlock({ relay, errorReports: reports, accepted });
  // The relay's address is a tester's setting: Advanced only.
  const simple = useSimple();

  const toggleReports = (v: boolean) => {
    setErrorReports(v);
    setReports(v);
    onGate();
  };

  const turnOn = async () => {
    if (!st || busy || block) return;
    setBusy(true);
    setNote(null);
    try {
      await turnOnFree(st.agent, st.provider, undefined, st);
      if (caelMayUseFree(true, cael)) await turnOnFree("cael", null, undefined, st).catch(() => undefined);
      setNote({ tone: "ok", text: "Caelza Free is on." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: words(e) });
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (!st || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const back = await turnOffFree(st.agent);
      await turnOffFree("cael").catch(() => false);
      setNote(back ? { tone: "ok", text: "Back on the brain it had before." } : { tone: "error", text: "There was no brain to go back to. Pick one in the Model list below." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: words(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-connection="free" data-free={on ? "on" : "off"}>
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-base font-semibold text-pc-text">Caelza Free</h2>
        <Badge tone={on ? "ok" : "neutral"}>{on ? "On" : "Off"}</Badge>
      </div>
      <p className="mt-1 text-sm" style={MUTED}>
        {on
          ? "A cloud brain we pay for, while we test it. Your agent is thinking with it now."
          : "A cloud brain we pay for, while we test it. It stays off until you turn it on, and your agent keeps the brain it has now."}
      </p>
      <CaelHelp text="Caelza Free lends your agent a free cloud brain, run by Enlightened Republic. No key and no account. It's a shared pool for everyone while we test, so some days it may run out; your agent then goes back to thinking on your device. To use it, you turn on crash and error reports, so we can see what breaks." />
      <label className="mt-2 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={reports} onChange={(e) => toggleReports(e.target.checked)} data-error-reports />
        <span>{REPORTS_LINE}</span>
      </label>
      <p className="mt-2 text-sm text-pc-text" data-free-disclaimer>
        {FREE_DISCLAIMER}
      </p>
      <label className="mt-1 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => {
            setFreeAccepted(e.target.checked);
            setAccepted(e.target.checked);
            onGate();
          }}
          data-free-accept
        />
        <span>I understand</span>
      </label>
      {on ? null : block ? (
        <p className="mt-2 text-sm" style={MUTED} data-free-block={block}>
          {block === "needs_accept" ? "Tick “I understand” to turn it on." : FREE_BLOCK_WORDS[block]}
        </p>
      ) : null}
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cael} onChange={(e) => setCael(e.target.checked)} disabled={!on && block !== null} data-free-cael />
        <span>Let Cael use it too (his answers get quicker)</span>
      </label>
      <div className="mt-2 flex items-center gap-2 flex-wrap">
        {on ? (
          <Button variant="ghost" size="md" disabled={busy} onClick={() => void turnOff()} data-free-off>
            Turn off
          </Button>
        ) : (
          <Button variant="primary" size="md" disabled={busy || block !== null || !st} onClick={() => void turnOn()} data-free-on>
            {busy ? "Turning on…" : "Turn on Caelza Free"}
          </Button>
        )}
      </div>
      {note ? (
        <p className="mt-1 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? ERROR : MUTED}>
          {note.text}
        </p>
      ) : null}
      {simple ? null : (
      <details className="mt-3 text-xs" style={MUTED} data-free-relay>
        <summary>Where Caelza Free is reached (only change this if we asked you to)</summary>
        <div className="cz-input-row mt-1">
          <input className="cz-input" value={tryRelay} placeholder={relay ?? "https://…/v1"} onChange={(e) => setTryRelay(e.target.value)} autoCapitalize="none" spellCheck={false} />
          <Button
            variant="ghost"
            size="sm"
            disabled={tryRelay.trim() !== "" && relayUrl(tryRelay) === null}
            onClick={() => {
              setRelayOverride(tryRelay.trim() === "" ? null : relayUrl(tryRelay));
              setRelay(freeRelay());
              setTryRelay("");
              onGate();
            }}
          >
            {tryRelay.trim() === "" ? "Clear" : "Use"}
          </Button>
        </div>
      </details>
      )}
    </Card>
  );
}

export default function Connections() {
  const [st, setSt] = useState<ConnectionsState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [freeTick, setFreeTick] = useState(0);
  const [company, setCompany] = useState(catalog.providers[0]?.id ?? "openrouter");

  useEffect(() => keepFocusedFieldInView(), []);
  useEffect(() => {
    let cancelled = false;
    readConnections()
      .then((s) => {
        if (!cancelled) {
          setSt(s);
          setFailed(null);
          // The company of the key the agent is on, else of the first saved key (on Caelza Free, the key it had).
          const kind = (s.provider && s.keys.includes(s.provider) ? s.provider : s.keys[0])?.split(".")[0];
          if (kind && providerById(catalog, kind)) setCompany(kind);
        }
      })
      .catch((e) => {
        if (!cancelled) setFailed(words(e));
      });
    return () => {
      cancelled = true;
    };
  }, [round]);

  // `/connections#plus` (the Simple dashboard's "Faster" card): bring the Caelza Plus card into view once it's there.
  useEffect(() => {
    if (!st || typeof window === "undefined" || window.location.hash !== "#plus") return;
    document.getElementById("plus")?.scrollIntoView({ block: "start" });
  }, [st]);

  const refresh = () => setRound((n) => n + 1);
  const provider = providerById(catalog, company);
  const brainCard = useMemo(() => {
    const c = CONNECTIONS.find((x) => x.id === "brain")!;
    return provider ? { ...c, keyUrl: provider.key_page || c.keyUrl, keyLink: getKeyWords(provider.label) } : c;
  }, [provider]);

  // The brain the owner's agent is on: its own copy of a brain counts as that brain (ownBrain.logic).
  const onBrain = st?.provider ? baseOf(st.provider) : null;
  const companyRef = st ? keyRefFor(company, st.keys, onBrain) : null;
  const label = (ref: string) => {
    const kind = ref.split(".")[0] ?? ref;
    return providerById(catalog, kind)?.label ?? kind;
  };
  const brainNow = st?.provider
    ? isFree(st.provider)
      ? `Your agent is on Caelza Free${st.model ? ` (${brainName(st.model)})` : ""}.`
      : isPlus(st.provider)
        ? `Your agent is on Caelza Plus${st.model ? ` (${brainName(st.model)})` : ""}.`
      : onBrain && st.keys.includes(onBrain)
        ? `Your agent thinks with your ${label(onBrain)} key${st.model ? ` (${brainName(st.model)})` : ""}.`
        : `Your agent thinks on this device${st.model ? ` with ${brainName(st.model)}` : ""}.`
    : null;
  // Keys saved but not in use right now: still there, one pick away in the Model list.
  const idle = st ? st.keys.filter((r) => r !== onBrain) : [];
  const keptLine = idle.length
    ? `Still saved: your ${idle.map(label).join(", ")} key${idle.length > 1 ? "s" : ""}. Pick ${idle.length > 1 ? "one" : "it"} in the Model list to switch back.`
    : null;

  return (
    <div className="space-y-4 p-4" data-connections>
      <PageHeader title="Connections" description="Every key your agent uses, in one place. Keys stay encrypted on this device and are never shown again." />
      {failed ? (
        <p className="text-sm" role="alert" style={ERROR}>
          Couldn't read your connections: {failed}{" "}
          <button type="button" className="cz-link" onClick={refresh}>
            Try again
          </button>
        </p>
      ) : null}
      {st && st.provider === null ? (
        <p className="text-sm" style={MUTED}>
          Your agent has no brain yet. <Link className="cz-link" to="/setup">Set it up first</Link>.
        </p>
      ) : null}
      {/* One list of every brain, first: what the agent thinks with is the first thing to change here. */}
      <ModelPicker st={st} onChanged={refresh} freeTick={freeTick} />
      {CONNECTIONS.map((c) =>
        c.id === "brain" ? (
          <KeyCard
            key={c.id}
            c={brainCard}
            st={st}
            onChanged={refresh}
            removeNote={companyRef && companyRef === st?.provider ? "Remove puts your agent back on the free brain on this device." : "Remove deletes only this company's key."}
            isSetOverride={st ? companyRef !== null : undefined}
            target={companyRef}
            saveExtra={() => (provider ? { kind: provider.id, model: defaultModel(modelRows(provider, null)) } : undefined)}
            extra={
              <div className="mt-2 space-y-2">
                {brainNow ? <p className="text-sm text-pc-text" data-brain-now>{brainNow}</p> : null}
                {keptLine ? (
                  <p className="text-sm" style={MUTED} data-brain-kept>
                    {keptLine}
                  </p>
                ) : null}
                <label className="block text-sm">
                  <span className="cz-kicker">Company</span>
                  <select className="cz-input" value={company} onChange={(e) => setCompany(e.target.value)} data-brain-company>
                    {catalog.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            }
          />
        ) : (
          <KeyCard key={c.id} c={c} st={st} onChanged={refresh} />
        ),
      )}
      {/* Talking to the agent from Telegram: the bot's token, and the one account it answers. */}
      <TelegramCard st={st} />
      <PlusCard st={st} onChanged={refresh} />
      <FreeCard st={st} onChanged={refresh} onGate={() => setFreeTick((n) => n + 1)} />
      {/* What the agent carries on with when its brain runs out of credit or can't be reached. */}
      <BackupBrains st={st} freeTick={freeTick} company={(kind) => providerById(catalog, kind)?.label} onChanged={refresh} />
    </div>
  );
}
