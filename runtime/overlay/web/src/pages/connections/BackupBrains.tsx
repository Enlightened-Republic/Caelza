// Backup brains (Connections): what the agent uses when its own brain runs out
// of credit, is busy or can't be reached. Simple: the list we recommend for
// this setup, with plain money-saving words and one button. Change the list:
// move, remove and add brains by hand. Rules in lib/backupBrains.logic.ts;
// the Runtime walks the list and the chat says when it switches and when it's back.
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";

import { Badge, Button, Card } from "@/components/ui";
import type { ConnectionsState } from "@/lib/connections";
import { freeOn, readChain, saveChain } from "@/lib/backupBrains";
import { FREE, brainLabel, chainLine, cleanChain, localBrain, move, neverSwitches, recommend, sameChain, usableBrains, type Setup } from "@/lib/backupBrains.logic";

const MUTED = { color: "var(--pc-text-muted)" } as const;
const ERROR = { color: "var(--color-status-error)" } as const;

export default function BackupBrains({
  st,
  freeTick,
  company,
  onChanged,
}: {
  st: ConnectionsState | null;
  /** Bumped when Caelza Free's switch changes, so the list and advice follow. */
  freeTick: number;
  /** The catalog's company names, by kind. */
  company: (kind: string) => string | undefined;
  onChanged: () => void;
}) {
  const primary = st?.provider ?? null;
  const [saved, setSaved] = useState<string[] | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const setup: Setup | null = useMemo(
    () => (st ? { keys: st.keys, free: freeOn(st.refs, FREE), local: localBrain(st.refs) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [st, freeTick],
  );
  const usable = setup ? usableBrains(primary, setup) : [];
  const rec = setup ? recommend(primary, setup) : null;
  const label = (r: string) => brainLabel(r, company);

  useEffect(() => {
    let cancelled = false;
    setSaved(null);
    if (!primary) return;
    readChain(primary).then((c) => {
      if (cancelled) return;
      setSaved(c);
      setDraft(c);
    });
    return () => {
      cancelled = true;
    };
  }, [primary, st]);

  if (!st || !primary) return null;
  const current = saved ? cleanChain(primary, saved, usable) : [];
  const onRecommended = rec !== null && saved !== null && sameChain(current, rec.chain) && rec.chain.length > 0;
  const draftClean = cleanChain(primary, draft, usable);
  const addable = usable.filter((r) => !draftClean.includes(r));

  const save = async (chain: string[], done: string) => {
    if (busy || saved === null) return;
    setBusy(true);
    setNote(null);
    try {
      await saveChain(primary, chain, saved.length > 0);
      setSaved(chain);
      setDraft(chain);
      setNote({ tone: "ok", text: done });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: `It wasn't saved. ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4" data-backup-brains>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-pc-text">Backup brains</h2>
        <Badge tone={current.length ? "ok" : "neutral"}>{current.length ? "On" : "Off"}</Badge>
      </div>
      <p className="mt-1 text-sm" style={MUTED}>
        If your agent's brain runs out of credit, is busy or can't be reached, it carries on with the next one in this list and tells you in the chat.
      </p>
      <p className="mt-2 text-sm text-pc-text" data-backup-now>
        {saved === null ? "Reading your list…" : current.length ? chainLine(primary, current, label) : `Only ${label(primary).replace(/^Your/, "your")}: no backup yet.`}
      </p>

      {rec ? (
        <section className="mt-3" data-backup-recommended>
          <div className="cz-kicker">Recommended for you</div>
          {rec.chain.length ? (
            <p className="text-sm text-pc-text">{chainLine(primary, rec.chain, label)}</p>
          ) : (
            <p className="text-sm" style={MUTED}>
              Nothing to add yet.
            </p>
          )}
          <ul className="mt-1 list-disc pl-5 text-sm" style={MUTED}>
            {rec.advice.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          {rec.chain.length && !onRecommended ? (
            <Button className="mt-2" variant="primary" size="md" disabled={busy || saved === null} onClick={() => void save(rec.chain, "Saved. Your agent will switch by itself when it needs to.")} data-backup-use>
              {busy ? "Saving…" : "Use recommended"}
            </Button>
          ) : null}
        </section>
      ) : null}

      {/* Caelza Plus never switches by itself (Hailey 2026-12-17): no list to change. */}
      {neverSwitches(primary) ? null : (
      <details className="mt-3 text-sm" data-backup-advanced>
        <summary>Change the list</summary>
        <ol className="mt-2 space-y-1">
          <li className="text-pc-text">1. {label(primary)} (first)</li>
          {draftClean.map((r, i) => (
            <li key={r} className="flex items-center gap-1" data-backup-row={r}>
              <span className="flex-1 text-pc-text">
                {i + 2}. {label(r)}
              </span>
              <Button variant="ghost" size="sm" aria-label={`Move ${label(r)} up`} disabled={i === 0} onClick={() => setDraft(move(draftClean, i, -1))}>
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="sm" aria-label={`Move ${label(r)} down`} disabled={i === draftClean.length - 1} onClick={() => setDraft(move(draftClean, i, 1))}>
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="sm" aria-label={`Take ${label(r)} out`} onClick={() => setDraft(draftClean.filter((x) => x !== r))}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ol>
        {addable.length ? (
          <label className="mt-2 block">
            <span className="cz-kicker">Add a backup</span>
            <select
              className="cz-input"
              value=""
              onChange={(e) => {
                if (e.target.value) setDraft([...draftClean, e.target.value]);
              }}
              data-backup-add
            >
              <option value="">Pick one…</option>
              {addable.map((r) => (
                <option key={r} value={r}>
                  {label(r)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p className="mt-2 text-xs" style={MUTED}>
          Only brains that can answer are here: your saved keys, Caelza Free once it's on, and the model on your device. The list belongs to {label(primary).replace(/^Your/, "your")}, so any agent using it gets the same backups.
        </p>
        <div className="mt-2 flex gap-2">
          <Button variant="primary" size="md" disabled={busy || saved === null || sameChain(draftClean, current)} onClick={() => void save(draftClean, draftClean.length ? "Saved." : "Backups off.")} data-backup-save>
            Save list
          </Button>
          <Button variant="ghost" size="md" disabled={busy || sameChain(draftClean, current)} onClick={() => setDraft(current)}>
            Undo changes
          </Button>
        </div>
      </details>
      )}

      {note ? (
        <p className="mt-2 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? ERROR : MUTED}>
          {note.text}
        </p>
      ) : null}
    </Card>
  );
}
