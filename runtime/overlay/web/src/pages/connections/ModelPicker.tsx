// The model picker: a scrollable list of the models the agent's brain can use
// now, labelled fast / smart / free / on this phone (modelPicker.logic.ts).
// The list comes from the Runtime, which asks the provider the agent is on with
// the key it saved (a local runner lists what is on this device; Caelza Free
// lists the relay's models). Choosing one writes the agent's model through
// lib/brain.ts giveBrain, the path Set up uses, with no key in the write.
import { useEffect, useState } from "react";

import { Button, Card } from "@/components/ui";
import { getCatalogModels } from "@/lib/api";
import { giveBrain } from "@/lib/brain";
import type { ConnectionsState } from "@/lib/connections";
import { plainError, statusOf } from "@/lib/connections.logic";
import { FREE_REF } from "@/lib/freeTier.logic";
import { labelLine, modelStaged, pickerOptions, sourceFor, type ModelOption } from "@/lib/modelPicker.logic";

const MUTED = { color: "var(--pc-text-muted)" } as const;

function onPhone(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { caelzaShell?: unknown }).caelzaShell === "object";
}

export default function ModelPicker({ st, onChanged }: { st: ConnectionsState | null; onChanged: () => void }) {
  const [options, setOptions] = useState<ModelOption[] | null>(null);
  const [picked, setPicked] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const provider = st?.provider ?? null;
  const source = sourceFor(provider, FREE_REF);

  useEffect(() => {
    if (!provider || !source) return;
    let cancelled = false;
    setOptions(null);
    setPicked(st?.model ?? "");
    const dot = provider.indexOf(".");
    getCatalogModels(provider.slice(0, dot), provider.slice(dot + 1))
      .then((r) => {
        if (!cancelled) setOptions(pickerOptions(r.models ?? [], source, onPhone(), st?.model ?? null));
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setOptions(pickerOptions([], source, onPhone(), st?.model ?? null));
        setNote({ tone: "error", text: `Couldn't list the models: ${plainError(statusOf(e), e instanceof Error ? e.message : String(e))}` });
      });
    return () => {
      cancelled = true;
    };
  }, [provider, source, st?.model]);

  if (!st || !provider || !source) return null;

  const choose = async () => {
    if (busy || picked === "" || picked === st.model) return;
    setBusy(true);
    setNote(null);
    try {
      await giveBrain(st.agent, source === "local" ? "local" : "key", modelStaged(provider, picked));
      setNote({ tone: "ok", text: "Done. The next chat uses it." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-model-picker data-source={source}>
      <h2 className="text-base font-semibold text-pc-text">Model</h2>
      <p className="mt-1 text-sm" style={MUTED}>
        Which model your agent's brain uses. Fast ones answer quickly; smart ones think harder.
      </p>
      {options === null ? (
        <p className="mt-2 text-sm" style={MUTED}>
          Looking…
        </p>
      ) : (
        <label className="mt-2 block text-sm">
          <span className="cz-kicker">Choose a model</span>
          {/* A native list: it scrolls on a phone and needs no keyboard. */}
          <select className="cz-input" value={picked} onChange={(e) => setPicked(e.target.value)} data-model-select>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.labels.length ? ` · ${labelLine(o.labels)}` : ""}
                {o.id === st.model ? " (now)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="mt-2">
        <Button variant="primary" size="md" disabled={busy || picked === "" || picked === st.model} onClick={() => void choose()} data-model-use>
          {busy ? "Switching…" : "Use this model"}
        </Button>
      </div>
      {note ? (
        <p className="mt-1 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? { color: "var(--color-status-error)" } : MUTED}>
          {note.text}
        </p>
      ) : null}
    </Card>
  );
}
