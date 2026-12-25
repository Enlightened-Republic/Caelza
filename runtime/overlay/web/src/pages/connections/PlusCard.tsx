// Caelza Plus / Pro in Connections (rules in lib/plus.logic.ts, reads and
// writes in lib/plus.ts). Paste the `cz_…` key from the email (Stripe, on the
// plans page, is the only way to pay), Test (the relay's /v1/me, asked by the Runtime),
// Save. The card then shows the plan, trial or active, the credits left as a
// bar, any credit packs and the refill date, with Get Caelza Plus, Manage
// billing and Remove. A saved key is never shown again. Saving moves no agent:
// each agent's Model list offers the plan's models (and "Use it for …" here is
// one tap for the owner's agent). Nothing switches by itself.
import { useEffect, useState } from "react";
import { ExternalLink, Eye, EyeOff, Sparkles } from "lucide-react";

import { Badge, Button, Card } from "@/components/ui";
import type { ConnectionsState } from "@/lib/connections";
import { pointAgent, syncCopies, tidyCopies } from "@/lib/ownBrain";
import { localRef } from "@/lib/connections.logic";
import { localBrain } from "@/lib/backupBrains.logic";
import { forgetFreePrevious } from "@/lib/freeTier";
import { FREE_REF, isFree } from "@/lib/freeTier.logic";
import { GUIDE, sourceFor } from "@/lib/modelPicker.logic";
import { checkSaved, lastSnapshot, removePlus, savePlus, testPastedKey } from "@/lib/plus";
import {
  PLANS_URL,
  PLUS_DEFAULT_MODEL,
  PLUS_REF,
  billingOf,
  creditFraction,
  creditLines,
  dateWords,
  isPlus,
  manageUrl,
  pasteWords,
  plusKey,
  statusWords,
  type PlusMe,
} from "@/lib/plus.logic";

const MUTED = { color: "var(--pc-text-muted)" } as const;
const ERROR = { color: "var(--color-status-error)" } as const;

function words(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function CreditBar({ me }: { me: PlusMe }) {
  const pct = Math.round(creditFraction(me) * 100);
  return (
    <div className="mt-2" data-plus-credits>
      <div
        className="h-2 w-full overflow-hidden rounded-full"
        style={{ background: "var(--pc-border, rgba(127,127,127,.25))" }}
        role="progressbar"
        aria-label="Credits left this month"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: pct > 15 ? "var(--pc-accent, #8b5cf6)" : "var(--color-status-error)" }} />
      </div>
      <ul className="mt-1 text-sm" style={MUTED}>
        {creditLines(me).map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

export default function PlusCard({ st, onChanged }: { st: ConnectionsState | null; onChanged: () => void }) {
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<"test" | "save" | "remove" | "use" | null>(null);
  const [me, setMe] = useState<PlusMe | null>(() => lastSnapshot()?.me ?? null);
  const [asOf, setAsOf] = useState<number | null>(() => lastSnapshot()?.at ?? null);
  const [tested, setTested] = useState<PlusMe | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const saved = st?.plus ?? null;
  const onPlus = st ? st.agents.filter((a) => isPlus(a.provider)).map((a) => a.name) : [];
  const ownerOn = isPlus(st?.provider);

  // The saved key's numbers, fresh from the relay each time the page reads.
  useEffect(() => {
    if (!saved) return;
    let cancelled = false;
    checkSaved(me?.billing ?? null).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setMe(r.me);
        setAsOf(Date.now());
      } else {
        setNote({ tone: "error", text: r.message });
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, st]);

  const test = async () => {
    if (busy || !plusKey(key)) return;
    setBusy("test");
    setNote(null);
    setTested(null);
    const r = await testPastedKey(key, billingOf(key));
    if (r.ok) {
      setTested(r.me);
      setNote({ tone: "ok", text: `✓ ${r.me.name} works${r.me.status === "trialing" ? " (free trial)" : ""}. Tap Save to keep it.` });
    } else {
      setNote({ tone: "error", text: r.message });
    }
    setBusy(null);
  };

  const save = async () => {
    if (!st || busy || !plusKey(key)) return;
    const k = key;
    // The box empties at once: the key is not kept in the page past this call.
    setKey("");
    setShown(false);
    setBusy("save");
    setNote(null);
    try {
      await savePlus(k);
      // A new key reaches every agent's own copy of Caelza Plus too.
      await syncCopies(PLUS_REF).catch(() => undefined);
      if (tested) setMe(tested);
      setTested(null);
      setNote({ tone: "ok", text: "Saved. Pick a Caelza Plus model for any agent in the Model list, or tap “Use it for your agent”." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: `It wasn't saved. ${words(e).split(k).join("[key]")}` });
    } finally {
      setBusy(null);
    }
  };

  const useForOwner = async () => {
    if (!st || busy) return;
    setBusy("use");
    setNote(null);
    try {
      const was = st.provider;
      await pointAgent(st.agent, PLUS_REF, st.models[PLUS_REF] ?? PLUS_DEFAULT_MODEL, "key", st);
      if (isFree(was)) forgetFreePrevious(st.agent);
      setNote({ tone: "ok", text: "Done. Your agent's next chat uses Caelza Plus." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: words(e) });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!st || busy) return;
    setBusy("remove");
    setNote(null);
    try {
      // Agents on it go back to the model on this device first (Cael to his own, when he has one).
      await removePlus(onPlus, (agent) => {
        const refs = st.refs;
        if (agent === GUIDE) {
          const guide = refs.find((r) => r.endsWith(".guide") && sourceFor(r, FREE_REF) === "local");
          if (guide) return guide;
        }
        return localBrain(refs) ?? localRef(refs);
      });
      // Every agent's own copy of Caelza Plus goes with it, key and all.
      await tidyCopies();
      setMe(null);
      setAsOf(null);
      setNote({ tone: "ok", text: onPlus.length ? "Removed. Your agent is back on the model on this device." : "Removed." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: words(e) });
    } finally {
      setBusy(null);
    }
  };

  const show = tested ?? (saved ? me : null);
  const paste = pasteWords(key);

  return (
    <Card id="plus" data-connection="plus" data-key-set={saved ? "yes" : "no"} data-plus-tier={show?.tier ?? ""}>
      <div className="flex items-center gap-2 flex-wrap">
        <Sparkles className="h-5 w-5" aria-hidden="true" />
        <h2 className="text-base font-semibold text-pc-text">{show?.name ?? "Caelza Plus"}</h2>
        {saved === null ? null : saved ? (
          <Badge tone={show && !show.active ? "neutral" : "ok"}>{show ? statusWords(show) : "A key is saved."}</Badge>
        ) : (
          <Badge tone="neutral">No key yet.</Badge>
        )}
      </div>
      <p className="mt-1 text-sm" style={MUTED}>
        Better cloud models without a key of your own: a monthly plan with model credits, paid through us. Plus has fast everyday models; Pro adds Claude Sonnet and more.
      </p>

      {show ? (
        <section className="mt-2" data-plus-summary>
          {!show.active && show.message ? (
            <p className="text-sm" role="alert" style={ERROR}>
              {show.message}
            </p>
          ) : null}
          <CreditBar me={show} />
          {asOf && !tested ? (
            <p className="mt-1 text-xs" style={MUTED}>
              Checked {new Date(asOf).toLocaleString()}.
            </p>
          ) : null}
        </section>
      ) : null}

      {saved && st ? (
        <p className="mt-2 text-sm text-pc-text" data-plus-now>
          {ownerOn
            ? "Your agent thinks with Caelza Plus."
            : onPlus.length
              ? `On Caelza Plus: ${onPlus.join(", ")}.`
              : "Saved. No agent uses it yet: pick a Caelza Plus model in the Model list."}
        </p>
      ) : null}

      <div className="mt-2 flex items-center gap-2 flex-wrap">
        <a className="cz-link inline-flex items-center gap-1 text-sm" href={PLANS_URL} target="_blank" rel="noreferrer" data-plus-get>
          {saved ? "Plans and credit packs" : "Get Caelza Plus"} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
        {saved ? (
          <a className="cz-link inline-flex items-center gap-1 text-sm" href={manageUrl()} target="_blank" rel="noreferrer" data-plus-manage>
            Manage billing <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>

      <label className="mt-2 block" htmlFor="key-plus">
        <div className="cz-kicker">{saved ? "Paste a new cz_ key to replace it" : "Paste the cz_ key from your email"}</div>
        <div className="cz-input-row">
          <input
            id="key-plus"
            className="cz-input"
            type={shown ? "text" : "password"}
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setTested(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void test();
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
      {paste ? <p className="cz-note text-xs">{paste}</p> : null}

      <div className="mt-2 flex items-center gap-2 flex-wrap">
        <Button variant={tested ? "ghost" : "primary"} size="md" disabled={!st || busy !== null || !plusKey(key)} onClick={() => void test()} data-test>
          {busy === "test" ? "Testing…" : "Test"}
        </Button>
        <Button variant={tested ? "primary" : "ghost"} size="md" disabled={!st || busy !== null || !plusKey(key)} onClick={() => void save()} data-save>
          {busy === "save" ? "Saving…" : "Save"}
        </Button>
        {saved && !ownerOn ? (
          <Button variant="ghost" size="md" disabled={!st || busy !== null || (show !== null && !show.active)} onClick={() => void useForOwner()} data-plus-use>
            {busy === "use" ? "Switching…" : "Use it for your agent"}
          </Button>
        ) : null}
        <Button variant="ghost" size="md" disabled={!saved || busy !== null} onClick={() => void remove()} data-remove>
          {busy === "remove" ? "Removing…" : "Remove"}
        </Button>
      </div>
      {saved && onPlus.length ? <p className="mt-1 text-xs" style={MUTED}>Remove puts agents on Caelza Plus back on the model on this device.</p> : null}
      {note ? (
        <p className="mt-1 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? ERROR : MUTED} data-plus-note={note.tone}>
          {note.text}
        </p>
      ) : null}
      <p className="mt-2 text-xs" style={MUTED}>
        One key works on up to 3 devices. When the month's credits run out, the chat tells you{show?.renews ? ` (they refill on ${dateWords(show.renews)})` : ""}; nothing switches by
        itself, so you pick another model or get a credit pack.
      </p>
    </Card>
  );
}
