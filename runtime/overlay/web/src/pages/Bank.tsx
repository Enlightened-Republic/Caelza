// Bank: Caelza AI Credits, standalone packs, optional Plus, and town RC.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { PACKS, checkoutBody, relayCheckoutUrl, type PackKind } from "@/lib/brainScreen.logic";
import { freeRelay } from "@/lib/freeTier";
import { checkSaved, lastSnapshot } from "@/lib/plus";
import { getWorldHome, type WorldHome } from "@/lib/world";

export default function Bank() {
  const snap = lastSnapshot();
  const [left, setLeft] = useState<number | null>(snap ? snap.me.left + snap.me.pack : null);
  const [town, setTown] = useState<WorldHome | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void checkSaved(null).then((r) => {
      if (r.ok) setLeft(r.me.left + r.me.pack);
    });
    void getWorldHome()
      .then(setTown)
      .catch(() => undefined);
  }, []);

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

  const rc = town?.me?.passport?.rc;
  return (
    <div className="eh-page" data-bank-screen>
      <section className="eh-credit-card">
        <div className="eh-kicker">Caelza AI Credits</div>
        <div className="eh-credit-amount">
          {left === null ? "—" : `$${left.toFixed(2)}`} <span>left</span>
        </div>
        <p>Powers chats, calls, and tasks. Packs need no subscription.</p>
        <Link to="/settings?tab=brain" className="eh-inline-link">
          Choose a brain ›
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
        <p>One subscription that refills credits. Packs still work on their own.</p>
      </button>
      <section className="eh-card">
        <div className="eh-kicker">Town RC</div>
        <p className="eh-credit-amount">{typeof rc === "number" ? `${rc} RC` : "—"}</p>
        <p>The town's coin. 100 RC = $1.</p>
        <Link to="/town" className="eh-inline-link">
          Open Town ›
        </Link>
      </section>
      {note && <p className="eh-pet-role">{note}</p>}
    </div>
  );
}
