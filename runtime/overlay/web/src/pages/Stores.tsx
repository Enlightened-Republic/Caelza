// Stores: the live Ether Hollow town shops, stalls and carts. The gateway
// proxies `/stores.json` (`GET /api/world/stores`) so the phone never hits CORS.
// Buying is the agent's: "Ask agent to go buy this" opens Chat with a clean prompt.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { getMapKeys } from "@/lib/api";
import { existingAgent } from "@/pages/setup/meet.logic";
import { getTownStores, type TownStore } from "@/lib/world";
import { buyPrompt, filterStores, placeLine, priceLabel } from "./stores.logic";

export const BUY_DRAFT_KEY = "caelza-buy-draft";

export default function Stores() {
  const navigate = useNavigate();
  const [stores, setStores] = useState<TownStore[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [query, setQuery] = useState("");
  const [storeId, setStoreId] = useState("all");
  const [alias, setAlias] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTownStores()
      .then((r) => {
        if (cancelled) return;
        setStores(r.stores ?? []);
        setStale(!!r.stale || !!r.offline);
        setError(r.error ?? (r.stores?.length ? null : "The town's stores are not available right now."));
        if (r.stores?.[0] && !open) setOpen(r.stores[0].id);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setStores([]);
        setError(e instanceof Error ? e.message : "The town's stores could not be loaded.");
      });
    void getMapKeys("agents")
      .then((r) => {
        if (!cancelled) setAlias(existingAgent(r.keys));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // First store opens once; later reloads keep the owner's pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => filterStores(stores ?? [], storeId, query), [stores, storeId, query]);

  const askBuy = (store: TownStore, goodName: string) => {
    const good = store.goods.find((g) => g.name === goodName);
    if (!good) return;
    const prompt = buyPrompt(store, good);
    try {
      sessionStorage.setItem(BUY_DRAFT_KEY, prompt);
    } catch {
      /* private mode */
    }
    const chat = alias ? `/agent/${encodeURIComponent(alias)}` : "/agent";
    navigate(`${chat}?ask=${encodeURIComponent(prompt)}`);
  };

  return (
    <div className="eh-page" data-stores-live>
      <p className="eh-pet-role">Live shops in Ether Hollow, priced in RC. Nothing is bought from this screen.</p>
      <p>
        <Link to="/style" className="eh-inline-link">
          Style ›
        </Link>
      </p>
      <input
        className="eh-input"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search stores and items"
        aria-label="Search stores and items"
        data-stores-search
      />
      <div className="eh-pills" role="tablist" aria-label="Stores">
        <button type="button" className={`eh-pill${storeId === "all" ? " is-on" : ""}`} onClick={() => setStoreId("all")}>
          All stores
        </button>
        {(stores ?? []).map((s) => (
          <button key={s.id} type="button" className={`eh-pill${storeId === s.id ? " is-on" : ""}`} onClick={() => setStoreId(s.id)} data-store-filter={s.id}>
            {s.name}
          </button>
        ))}
      </div>
      {error ? (
        <div className="eh-card" data-stores-error>
          {stale ? "Showing the last stores we had. " : null}
          {error}
        </div>
      ) : null}
      {stores && stores.length === 0 && !error ? <div className="eh-card">No stores to show yet.</div> : null}
      {shown.map((store) => {
        const expanded = open === store.id || storeId === store.id || !!query.trim();
        return (
          <section key={store.id} className="eh-card" data-store={store.id}>
            <button type="button" className="eh-collapse" onClick={() => setOpen(expanded && open === store.id ? null : store.id)}>
              {store.name}
            </button>
            <div className="eh-kicker">{store.what}</div>
            <p className="eh-pet-role">{placeLine(store) || "In town"}</p>
            {expanded
              ? store.goods.map((good) => (
                  <article key={`${store.id}-${good.name}`} className="eh-store-item" data-store-item={good.name}>
                    <div className="eh-store-item-top">
                      <strong>{good.name}</strong>
                      <span className="eh-store-price">{priceLabel(good.price)}</span>
                    </div>
                    {good.says ? <p className="eh-pet-role">{good.says}</p> : null}
                    {good.by ? <p className="eh-kicker">Made by {good.by}</p> : null}
                    <button type="button" className="eh-primary-btn" onClick={() => askBuy(store, good.name)} data-ask-buy={good.name}>
                      Ask agent to go buy this
                    </button>
                  </article>
                ))
              : (
                <p className="eh-pet-role">{store.goods.length} items</p>
              )}
          </section>
        );
      })}
    </div>
  );
}
