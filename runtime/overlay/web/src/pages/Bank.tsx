// Bank: Caelza AI credits and the town's RC balance, in the warm phone look.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { checkSaved, lastSnapshot } from "@/lib/plus";
import { getWorldHome, type WorldHome } from "@/lib/world";

export default function Bank() {
  const snap = lastSnapshot();
  const [left, setLeft] = useState<number | null>(snap?.me.left ?? null);
  const [active, setActive] = useState(!!snap?.me.active);
  const [town, setTown] = useState<WorldHome | null>(null);

  useEffect(() => {
    void checkSaved(null).then((r) => {
      if (r.ok) {
        setLeft(r.me.left);
        setActive(r.me.active);
      }
    });
    void getWorldHome()
      .then(setTown)
      .catch(() => undefined);
  }, []);

  const rc = town?.me?.passport?.rc;
  return (
    <div className="eh-page">
      <section className="eh-credit-card">
        <div className="eh-kicker">Caelza AI Credits</div>
        <div className="eh-credit-amount">
          {left === null ? "—" : `$${left.toFixed(2)}`} <span>left</span>
        </div>
        <div className="eh-credit-status">{active ? "Active" : "No plan saved"}</div>
        <p>Powers chats, calls, and tasks</p>
        <Link to="/connections" className="eh-inline-link">
          History ›
        </Link>
      </section>
      <section className="eh-card">
        <div className="eh-kicker">Town RC</div>
        <p className="eh-credit-amount">{typeof rc === "number" ? `${rc} RC` : "—"}</p>
        <p>The town's coin. 100 RC = $1.</p>
        <Link to="/town" className="eh-inline-link">
          Open Town ›
        </Link>
      </section>
      <Link to="/settings?tab=brain" className="eh-primary-btn">
        Add credits
      </Link>
    </div>
  );
}
