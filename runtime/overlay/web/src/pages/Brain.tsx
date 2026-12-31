// Brain: Caelza AI Credits first, a 3-pill picker, Free, and optional own-account login.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { getMapKeys } from "@/lib/api";
import { BRAIN_PILLS, FREE_BRAIN, PACKS, checkoutBody, pillForModel, relayCheckoutUrl, type BrainPillId, type PackKind } from "@/lib/brainScreen.logic";
import { ownerAgent, readConnections } from "@/lib/connections";
import { errorReportsOn } from "@/lib/errorReports";
import { freeAccepted, freeRelay, setFreeAccepted, turnOnFree } from "@/lib/freeTier";
import { finishOpenRouterLogin, saveOpenRouterKey, startOpenRouterLogin } from "@/lib/openrouterOauth";
import { looksLikeOpenRouterKey } from "@/lib/openrouterOauth.logic";
import { pointAgent } from "@/lib/ownBrain";
import { checkSaved, lastSnapshot, savePlus } from "@/lib/plus";
import { plusKey } from "@/lib/plus.logic";
import { isFree } from "@/lib/freeTier.logic";
import { isPlus } from "@/lib/plus.logic";
import { existingAgent } from "@/pages/setup/meet.logic";

export default function Brain() {
  const [params, setParams] = useSearchParams();
  const snap = lastSnapshot();
  const [left, setLeft] = useState<number | null>(snap ? snap.me.left + snap.me.pack : null);
  const [agent, setAgent] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [ownOpen, setOwnOpen] = useState(false);
  const [manual, setManual] = useState("");
  const [creditKey, setCreditKey] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const r = await checkSaved(null);
    if (r.ok) setLeft(r.me.left + r.me.pack);
    try {
      const st = await readConnections();
      setAgent(st.agent);
      setProvider(st.provider);
      setModel(st.model);
    } catch {
      const keys = await getMapKeys("agents").catch(() => null);
      setAgent(existingAgent(keys?.keys ?? []) ?? ownerAgent(keys?.keys ?? []));
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    const search = window.location.search;
    if (!search.includes("code=")) return;
    void (async () => {
      try {
        const key = await finishOpenRouterLogin(search);
        if (!key || !agent) return;
        await saveOpenRouterKey(agent, key);
        setNote("OpenRouter is connected. Your agent can use your own account.");
        setParams({ tab: "brain" }, { replace: true });
        await refresh();
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [agent, setParams]);

  const buy = async (kind: PackKind | "plus") => {
    const relay = freeRelay();
    if (!relay) {
      setNote("Checkout isn't available until the relay address is set.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(relayCheckoutUrl(relay), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(checkoutBody(kind)),
      });
      const body = (await res.json()) as { url?: string; error?: { message?: string } };
      if (!res.ok || !body.url) throw new Error(body.error?.message ?? "Couldn't open checkout.");
      window.location.assign(body.url);
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickPaid = async (id: BrainPillId) => {
    if (!agent) return;
    const pill = BRAIN_PILLS.find((p) => p.id === id);
    if (!pill) return;
    setBusy(true);
    try {
      const st = await readConnections();
      await pointAgent(agent, "custom.caelza_plus", pill.model, "key", st);
      setModel(pill.model);
      setProvider("custom.caelza_plus");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickFree = async (local: boolean) => {
    if (!agent) return;
    setBusy(true);
    try {
      if (local) {
        window.location.assign("/setup?brain=local");
        return;
      }
      if (!errorReportsOn()) {
        setNote("Turn on crash and error reports in Connections before Caelza Free.");
        return;
      }
      if (!freeAccepted()) setFreeAccepted(true);
      await turnOnFree(agent, provider);
      setProvider("custom.caelza_free");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveCreditKey = async () => {
    const k = plusKey(creditKey);
    if (!k) {
      setNote("Paste the cz_ key from checkout.");
      return;
    }
    setBusy(true);
    try {
      await savePlus(k);
      setCreditKey("");
      await refresh();
      setNote("Credit key saved.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveManual = async () => {
    if (!agent || !looksLikeOpenRouterKey(manual)) {
      setNote("Paste an OpenRouter key that starts with sk-or-.");
      return;
    }
    setBusy(true);
    try {
      await saveOpenRouterKey(agent, manual.trim());
      setManual("");
      setNote("Your OpenRouter key is saved.");
      await refresh();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onFree = isFree(provider);
  const onPlus = isPlus(provider);
  const current = onFree ? "free" : pillForModel(model);

  return (
    <div className="eh-page" data-brain-screen>
      <section className="eh-credit-card">
        <div className="eh-kicker">Caelza AI Credits</div>
        <div className="eh-credit-amount">
          {left === null ? "—" : `$${left.toFixed(2)}`} <span>left</span>
        </div>
        <p>The 1-tap default. Packs work with no subscription.</p>
        <Link to="/bank" className="eh-inline-link">
          Open Bank ›
        </Link>
      </section>

      <div className="eh-pack-grid">
        {PACKS.map((p) => (
          <button key={p.kind} type="button" className="eh-pack" disabled={busy} onClick={() => void buy(p.kind)} data-pack={p.kind}>
            <strong>{p.name}</strong>
            <span className="eh-pack-price">{p.price}</span>
            <span>{p.line}</span>
          </button>
        ))}
      </div>

      <button type="button" className="eh-card eh-plus-card" disabled={busy} onClick={() => void buy("plus")} data-plus-card>
        <div className="eh-kicker">Optional monthly</div>
        <strong>Caelza Plus</strong>
        <p>Refills credits each month. Packs still work without it.</p>
      </button>

      <section className="eh-card">
        <div className="eh-kicker">Brain</div>
        <div className="eh-pills" role="group" aria-label="Brain">
          {BRAIN_PILLS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={current === p.id && onPlus ? "eh-pill is-on" : "eh-pill"}
              disabled={busy}
              onClick={() => void pickPaid(p.id)}
              data-brain-pill={p.id}
            >
              {p.label}
            </button>
          ))}
          <button type="button" className={onFree ? "eh-pill is-on" : "eh-pill"} disabled={busy} onClick={() => void pickFree(false)} data-brain-pill="free">
            {FREE_BRAIN.label}
          </button>
        </div>
        <p className="eh-pet-role">
          {onFree ? FREE_BRAIN.line : BRAIN_PILLS.find((p) => p.id === current)?.line ?? "Pick how your agent thinks."}
        </p>
        <button type="button" className="eh-inline-link" onClick={() => void pickFree(true)}>
          Use the model on this device
        </button>
      </section>

      <section className="eh-card">
        <div className="eh-kicker">Credit key</div>
        <p className="eh-pet-role">After checkout, paste the cz_ key here.</p>
        <input className="eh-input" value={creditKey} onChange={(e) => setCreditKey(e.target.value)} placeholder="cz_…" autoComplete="off" />
        <button type="button" className="eh-primary-btn" disabled={busy} onClick={() => void saveCreditKey()}>
          Save credit key
        </button>
      </section>

      <section className="eh-card">
        <button type="button" className="eh-collapse" onClick={() => setOwnOpen((v) => !v)} aria-expanded={ownOpen} data-own-account>
          Use my own account {ownOpen ? "▾" : "▸"}
        </button>
        {ownOpen && (
          <div className="eh-own">
            <button
              type="button"
              className="eh-primary-btn"
              onClick={() => void startOpenRouterLogin(`${window.location.origin}/settings?tab=brain`)}
              data-openrouter-oauth
            >
              Connect OpenRouter
            </button>
            <p className="eh-pet-role">Or paste a key yourself.</p>
            <input className="eh-input" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="sk-or-…" autoComplete="off" />
            <button type="button" className="eh-primary-btn" disabled={busy} onClick={() => void saveManual()}>
              Save key
            </button>
          </div>
        )}
      </section>
      {note && <p className="eh-pet-role">{note}</p>}
      {params.get("code") ? <p className="eh-pet-role">Finishing OpenRouter login…</p> : null}
    </div>
  );
}
