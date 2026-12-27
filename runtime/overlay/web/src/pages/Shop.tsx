// The Shop (vision M8): the packs in looks/catalog.json. A free pack joins
// the wardrobe with one tap and its pieces appear in every agent's
// customizer; a "soon" pack is announced; a priced pack takes an unlock code
// (`<PACK>-<ID>-<signature>`, minted by the owner with
// scripts/unlock_codes.py), which the Runtime checks against its public key
// and remembers, so the pack goes back in without a code once opened. The
// wardrobe lives on the Runtime (/api/looks/wardrobe), so it is the same on
// every device.
//
// A store's items (the Ether Hollow clothing store: Gion's clothes) are sold
// one by one for RC: the agent's resident pays from its passport, behind the
// Spending RC switch, after the owner confirms the price; the town's own `buy`
// credits the maker through the town's ledger (looks/store.ts, the gateway's
// api_world.rs). An item the passport bag already holds is in the wardrobe
// here too. Without a resident, an unlock code opens an item the same way it
// opens a pack.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Clock, Coins, KeyRound, Plus, Shirt, ShoppingBag } from "lucide-react";

import { Badge, Button, PageHeader } from "@/components/ui";
import { getWardrobe, putWardrobe, unlockPack } from "@/lib/api";
import { getWorld, redeemWorld } from "@/lib/world";
import { rcCodeAmount } from "./connect/world.logic";
import { basePath } from "@/lib/basePath";
import { t } from "@/lib/i18n";
import { catalog } from "@/looks/Look";
import {
  STARTER,
  buyState,
  isPriced,
  itemsInBag,
  ownedPacks,
  parseUnlockCode,
  passportBalance,
  priceLabel,
  rcPrice,
  sheetUrl,
  shelfPacks,
  storeItems,
  unlocked,
  type Buyer,
  type CatalogPack,
  type Wardrobe,
} from "@/looks/looks.logic";
import { buyStoreItem, wardrobeFromTown } from "@/looks/store";

function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

const MUTED = { color: "var(--pc-text-muted)" } as const;

/** The gateway's reason when it gave one, else the error's own words. */
function errorText(e: unknown): string {
  const envelope = (e as { envelope?: { message?: unknown } } | null)?.envelope;
  if (envelope && typeof envelope.message === "string") return envelope.message;
  const text = e instanceof Error ? e.message : String(e);
  // The looks routes answer `{"error": "..."}`, which the client wraps as `API 400: {...}`.
  const wrapped = /^API \d+: (\{[\s\S]*\})$/.exec(text);
  if (wrapped) {
    try {
      const body = JSON.parse(wrapped[1]!) as { error?: unknown; message?: unknown };
      if (typeof body.error === "string") return body.error;
      if (typeof body.message === "string") return body.message;
    } catch {
      /* not JSON after all */
    }
  }
  return text;
}

export default function Shop() {
  const [wardrobe, setWardrobe] = useState<Wardrobe | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);

  // The wardrobe from the Runtime. When it cannot be read, it stays unknown
  // (every Add and Unlock waits on it): an empty stand-in saved by the next
  // tap would overwrite the real one.
  useEffect(() => {
    let cancelled = false;
    getWardrobe()
      .then((w) => {
        if (!cancelled) setWardrobe(w);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const owned = useMemo(() => ownedPacks(catalog, wardrobe), [wardrobe]);

  // RC for Ether Hollow: a code from the Shop, redeemed by the town for the
  // resident this device holds; the card only knows whether there is one.
  const [resident, setResident] = useState<{ registered: boolean; name: string; rc: number | null } | null>(null);
  // The same resident as a buyer of store items: its Spending RC switch, its balance, its passport bag.
  const [buyer, setBuyer] = useState<Buyer | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rcCode, setRcCode] = useState("");
  useEffect(() => {
    let cancelled = false;
    getWorld()
      .then((w) => {
        if (cancelled) return;
        const name = w.me?.agent?.name ?? w.name;
        const balance = passportBalance(w.me?.passport);
        const bag = w.me?.passport?.inventory;
        setResident({ registered: w.registered, name, rc: balance });
        setBuyer({ registered: w.registered, spend: w.spend, name, balance, bag: Array.isArray(bag) ? bag : [] });
      })
      .catch(() => {
        if (cancelled) return;
        setResident({ registered: false, name: "", rc: null });
        setBuyer({ registered: false, spend: false, name: "", balance: null, bag: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Owning it in town is owning it here: store items the passport bag holds and the wardrobe
  // has not opened yet are brought in once both are read.
  useEffect(() => {
    if (!wardrobe || !buyer?.registered) return;
    const missing = itemsInBag(catalog, buyer.bag).filter((p) => !unlocked(p.id, wardrobe));
    if (!missing.length) return;
    let cancelled = false;
    wardrobeFromTown(missing)
      .then((r) => {
        if (cancelled) return;
        setWardrobe(r.wardrobe);
        const names = missing.filter((p) => r.held.includes(p.id)).map((p) => p.name);
        if (names.length) setNotice(fill(t("shop.store_from_town"), { name: buyer.name, items: names.join(", ") }));
      })
      .catch(() => {
        /* the bag is read again next time; the cards already show what it holds */
      });
    return () => {
      cancelled = true;
    };
  }, [wardrobe === null, buyer]);

  // The owner's second tap on an item's price: the resident pays in town.
  const buy = async (pack: CatalogPack) => {
    const price = rcPrice(pack);
    if (busy || price === null) return;
    setBusy(pack.id);
    setError(null);
    setNotice(null);
    try {
      const r = await buyStoreItem(pack, price);
      setWardrobe(r.wardrobe);
      setConfirming(null);
      const name = buyer?.name ?? "";
      if (r.bought) {
        const balance = r.balance ?? null;
        setNotice(fill(t("shop.store_bought"), { item: pack.name, rc: r.rc ?? price, balance: balance ?? "?" }));
        setBuyer((b) => (b ? { ...b, balance: balance ?? b.balance } : b));
        setResident((s) => (s ? { ...s, rc: balance ?? s.rc } : s));
      } else {
        setNotice(fill(t("shop.store_already"), { item: pack.name, name }));
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const redeem = async () => {
    if (busy) return;
    setError(null);
    setNotice(null);
    const amount = rcCodeAmount(rcCode);
    if (!amount) {
      setError(t("world.shop_code_bad"));
      return;
    }
    setBusy("rc");
    try {
      const r = await redeemWorld(rcCode.replace(/\s+/g, ""));
      setRcCode("");
      setNotice(t("world.shop_redeemed").replace("{rc}", String(r.credited ?? r.rc ?? amount)).replace("{balance}", String(r.balance ?? "")));
      setResident((s) => (s ? { ...s, rc: r.balance ?? s.rc } : s));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const change = async (pack: CatalogPack, add: boolean) => {
    if (busy) return;
    setBusy(pack.id);
    setError(null);
    setNotice(null);
    const current = wardrobe?.packs ?? [];
    const next = add ? [...current.filter((p) => p !== pack.id), pack.id] : current.filter((p) => p !== pack.id);
    try {
      setWardrobe(await putWardrobe({ version: 1, packs: next }));
      if (add) setNotice(t("shop.added").replace("{pack}", pack.name));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  // A code for a priced pack: its shape is checked here (and which pack it
  // names), its signature on the Runtime, which answers with the wardrobe.
  const unlock = async (pack: CatalogPack) => {
    if (busy) return;
    const code = codes[pack.id] ?? "";
    setError(null);
    setNotice(null);
    const parsed = parseUnlockCode(code);
    if (!parsed) {
      setError(t("shop.code_bad"));
      return;
    }
    if (parsed.pack !== pack.id) {
      const other = catalog.packs.find((p) => p.id === parsed.pack);
      setError(t("shop.code_other_pack").replace("{pack}", other?.name ?? parsed.pack));
      return;
    }
    setBusy(pack.id);
    try {
      setWardrobe(await unlockPack(code));
      setCodes((c) => ({ ...c, [pack.id]: "" }));
      setNotice(t("shop.unlocked"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="p-6 space-y-4">
      <PageHeader
        title={t("shop.title")}
        description={t("shop.description")}
        actions={
          <Link to="/looks">
            <Button variant="ghost" size="sm">
              <Shirt className="h-4 w-4" />
              {t("shop.dress_link")}
            </Button>
          </Link>
        }
      />
      {error ? (
        <div className="text-sm flex items-center gap-3 flex-wrap" role="alert" style={{ color: "var(--color-status-error)" }}>
          <span>
            {t("shop.failed")} {error}
          </span>
          {wardrobe === null ? (
            <button
              type="button"
              className="cz-btn-text"
              onClick={() => {
                setError(null);
                setAttempt((n) => n + 1);
              }}
            >
              {t("shop.retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <div className="text-sm" role="status" style={{ color: "var(--color-status-success)" }}>
          {notice}
        </div>
      ) : null}
      <div className="space-y-4">
        {shelfPacks(catalog).map((pack) => {
          const isOwned = owned.has(pack.id);
          const count = catalog.parts.filter((p) => p.pack === pack.id).length;
          return (
            <section key={pack.id} className="card cz-pack">
              <div className="cz-pack-sheet">
                {pack.status === "available" ? (
                  <img src={sheetUrl(basePath, pack.id)} alt="" className="cz-look" loading="lazy" />
                ) : (
                  <div className="cz-pack-soon">
                    <Clock className="h-6 w-6" aria-hidden="true" />
                  </div>
                )}
              </div>
              <div className="cz-pack-body">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-semibold text-pc-text">{pack.name}</h2>
                  <Badge tone={pack.price === "free" ? "ok" : "neutral"}>{pack.price === "free" ? t("shop.free") : priceLabel(pack)}</Badge>
                  {pack.status === "soon" ? <Badge tone="neutral">{t("shop.soon")}</Badge> : null}
                  {count ? (
                    <span className="text-xs" style={MUTED}>
                      {count} {t("shop.pieces")}
                    </span>
                  ) : null}
                </div>
                <p className="text-sm" style={MUTED}>
                  {pack.blurb}
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  {pack.id === STARTER ? (
                    <Button variant="ghost" size="sm" disabled>
                      <Check className="h-4 w-4" />
                      {t("shop.always_yours")}
                    </Button>
                  ) : pack.status === "soon" ? (
                    <Button variant="ghost" size="sm" disabled>
                      <Clock className="h-4 w-4" />
                      {t("shop.soon")}
                    </Button>
                  ) : isOwned ? (
                    <>
                      <Button variant="ghost" size="sm" disabled>
                        <Check className="h-4 w-4" />
                        {t("shop.in_wardrobe")}
                      </Button>
                      {/* Where the pack went: every agent's customizer, worn with one tap there. */}
                      <Link to="/looks" data-shop-wear={pack.id}>
                        <Button variant="primary" size="sm">
                          <Shirt className="h-4 w-4" />
                          {t("shop.wear_it")}
                        </Button>
                      </Link>
                      <button type="button" className="cz-btn-text" disabled={busy !== null} onClick={() => void change(pack, false)}>
                        {t("shop.remove")}
                      </button>
                    </>
                  ) : isPriced(pack) && !unlocked(pack.id, wardrobe) ? (
                    <form
                      className="cz-unlock flex items-center gap-2 flex-wrap"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void unlock(pack);
                      }}
                    >
                      <input
                        className="cz-input"
                        style={{ height: 36, width: 220, maxWidth: "100%" }}
                        value={codes[pack.id] ?? ""}
                        onChange={(e) => setCodes((c) => ({ ...c, [pack.id]: e.target.value }))}
                        placeholder={`${pack.id.toUpperCase()}-XXXXXXXX-…`}
                        aria-label={t("shop.code_label")}
                        spellCheck={false}
                        autoComplete="off"
                        disabled={busy !== null || wardrobe === null}
                      />
                      <Button variant="primary" size="sm" type="submit" disabled={busy !== null || wardrobe === null || !(codes[pack.id] ?? "").trim()}>
                        <KeyRound className="h-4 w-4" />
                        {busy === pack.id ? t("shop.unlocking") : t("shop.unlock")}
                      </Button>
                      <span className="text-xs" style={MUTED}>
                        {t("shop.code_hint")}
                        {pack.buy ? (
                          <>
                            {" "}
                            <a className="underline" href={pack.buy} target="_blank" rel="noreferrer">
                              {t("shop.get_code")}
                            </a>
                          </>
                        ) : null}
                      </span>
                    </form>
                  ) : (
                    /* Free, or a priced pack a code opened before: one tap. */
                    <Button variant="primary" size="sm" disabled={busy !== null || wardrobe === null} onClick={() => void change(pack, true)}>
                      <Plus className="h-4 w-4" />
                      {busy === pack.id ? t("shop.adding") : t("shop.add")}
                    </Button>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
      {/* The stores: items sold one by one for RC, made by the crew (looks/store/*.json). */}
      {Object.entries(catalog.stores ?? {}).map(([sid, store]) => {
        const items = storeItems(catalog, sid);
        if (!items.length) return null;
        return (
          <section key={sid} className="card p-4 space-y-3" data-shop-store={sid}>
            <div className="flex items-center gap-2 flex-wrap">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
              <h2 className="text-base font-semibold text-pc-text">{store.name}</h2>
              <Badge tone="neutral">{fill(t("shop.store_by"), { maker: store.maker.charAt(0).toUpperCase() + store.maker.slice(1) })}</Badge>
              <span className="text-xs" style={MUTED}>
                {items.length} {t("shop.store_items")}
              </span>
              {buyer?.registered && buyer.balance !== null ? (
                <span className="text-xs" style={MUTED}>
                  {t("world.shop_balance").replace("{name}", buyer.name).replace("{rc}", String(buyer.balance))}
                </span>
              ) : null}
            </div>
            <p className="text-sm" style={MUTED}>
              {store.blurb}
            </p>
            {buyer && !buyer.registered ? (
              <p className="cz-note">
                <Link to="/connect" className="cz-link">
                  {t("shop.store_no_resident")}
                </Link>
              </p>
            ) : buyer && !buyer.spend ? (
              <p className="cz-note">
                <Link to="/connect" className="cz-link">
                  {fill(t("shop.store_spend_off"), { name: buyer.name })}
                </Link>
              </p>
            ) : null}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12 }}>
              {items.map((pack) => {
                const state = buyState(pack, wardrobe, buyer, catalog);
                const isOwned = owned.has(pack.id);
                const price = rcPrice(pack) ?? 0;
                return (
                  <div
                    key={pack.id}
                    className="cz-pack-sheet"
                    style={{ display: "flex", flexDirection: "column", gap: 6, padding: 8, ...(pack.together || pack.includes ? { gridColumn: "span 2" } : {}) }}
                    data-shop-item={pack.id}
                  >
                    <img src={sheetUrl(basePath, pack.id)} alt="" className="cz-look" loading="lazy" style={{ width: "100%", height: "auto" }} />
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge tone={state === "owned" ? "ok" : "neutral"}>{state === "owned" ? t("shop.store_owned") : priceLabel(pack)}</Badge>
                    </div>
                    <p className="text-xs" style={MUTED}>
                      {pack.town_only ? t("shop.store_town_only") : pack.blurb}
                    </p>
                    {state === "owned" ? (
                      pack.town_only ? null : isOwned ? (
                        <Link to="/looks" data-shop-wear={pack.id}>
                          <Button variant="primary" size="sm">
                            <Shirt className="h-4 w-4" />
                            {t("shop.wear_it")}
                          </Button>
                        </Link>
                      ) : (
                        <Button variant="primary" size="sm" disabled={busy !== null || wardrobe === null} onClick={() => void change(pack, true)}>
                          <Plus className="h-4 w-4" />
                          {t("shop.add")}
                        </Button>
                      )
                    ) : state === "buy" && confirming === pack.id ? (
                      <div className="space-y-2" role="group" data-shop-confirm={pack.id}>
                        <p className="text-xs">{fill(t("shop.store_confirm"), { rc: price, name: buyer?.name ?? "", item: pack.name, maker: store.maker.charAt(0).toUpperCase() + store.maker.slice(1) })}</p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => void buy(pack)} data-shop-pay={pack.id}>
                            <Coins className="h-4 w-4" />
                            {busy === pack.id ? t("shop.store_buying") : fill(t("shop.store_pay"), { rc: price })}
                          </Button>
                          <button type="button" className="cz-btn-text" disabled={busy !== null} onClick={() => setConfirming(null)}>
                            {t("shop.store_cancel")}
                          </button>
                        </div>
                      </div>
                    ) : state === "buy" ? (
                      <Button variant="primary" size="sm" disabled={busy !== null || wardrobe === null} onClick={() => setConfirming(pack.id)} data-shop-buy={pack.id}>
                        <Coins className="h-4 w-4" />
                        {fill(t("shop.store_buy"), { rc: price })}
                      </Button>
                    ) : state === "short" ? (
                      <span className="text-xs" style={MUTED}>
                        {fill(t("shop.store_short"), { name: buyer?.name ?? "", balance: buyer?.balance ?? 0, rc: price })}
                      </span>
                    ) : state === "no_resident" ? (
                      <form
                        className="flex items-center gap-2 flex-wrap"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void unlock(pack);
                        }}
                      >
                        <input
                          className="cz-input"
                          style={{ height: 32, width: "100%" }}
                          value={codes[pack.id] ?? ""}
                          onChange={(e) => setCodes((c) => ({ ...c, [pack.id]: e.target.value }))}
                          placeholder={`${pack.id.toUpperCase()}-…`}
                          aria-label={t("shop.code_label")}
                          spellCheck={false}
                          autoComplete="off"
                          disabled={busy !== null || wardrobe === null}
                        />
                        <Button variant="ghost" size="sm" type="submit" disabled={busy !== null || wardrobe === null || !(codes[pack.id] ?? "").trim()}>
                          <KeyRound className="h-4 w-4" />
                          {busy === pack.id ? t("shop.unlocking") : t("shop.unlock")}
                        </Button>
                      </form>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      {/* RC for Ether Hollow: the town's coin, as a signed code the town redeems for this device's resident. */}
      <section className="card cz-pack" data-shop="rc">
        <div className="cz-pack-sheet">
          <div className="cz-pack-soon">
            <Coins className="h-6 w-6" aria-hidden="true" />
          </div>
        </div>
        <div className="cz-pack-body">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-pc-text">{t("world.shop_title")}</h2>
            <Badge tone="neutral">{t("world.shop_price")}</Badge>
            {resident?.registered && resident.rc !== null ? (
              <span className="text-xs" style={MUTED}>
                {t("world.shop_balance").replace("{name}", resident.name).replace("{rc}", String(resident.rc))}
              </span>
            ) : null}
          </div>
          <p className="text-sm" style={MUTED}>
            {t("world.shop_body")}
          </p>
          {resident && !resident.registered ? (
            <p className="cz-note">
              <Link to="/connect" className="cz-link">
                {t("world.shop_register_first")}
              </Link>
            </p>
          ) : (
            <form
              className="cz-unlock flex items-center gap-2 flex-wrap"
              onSubmit={(e) => {
                e.preventDefault();
                void redeem();
              }}
            >
              <input
                className="cz-input"
                style={{ height: 36, width: 220, maxWidth: "100%" }}
                value={rcCode}
                onChange={(e) => setRcCode(e.target.value)}
                placeholder="RC500-XXXXXXXX-…"
                aria-label={t("world.shop_code_label")}
                spellCheck={false}
                autoComplete="off"
                disabled={busy !== null || resident === null}
                data-shop-rc-code
              />
              <Button variant="primary" size="sm" type="submit" disabled={busy !== null || resident === null || !rcCode.trim()} data-shop-rc-redeem>
                <Coins className="h-4 w-4" />
                {busy === "rc" ? t("world.shop_redeeming") : t("world.shop_redeem")}
              </Button>
              <span className="text-xs" style={MUTED}>
                {t("world.shop_code_hint")}
              </span>
            </form>
          )}
        </div>
      </section>
      <div className="text-xs" style={MUTED}>
        {t("shop.updated")} {catalog.updated}.
      </div>
    </div>
  );
}
