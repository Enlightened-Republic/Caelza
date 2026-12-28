// The Ether Hollow card on the Connect page: the agent as a resident of the
// town. Register once (the gateway keeps the key; the page never sees it),
// then send the agent to town for a while and bring it back; the spending
// switch is the one config write the card makes itself. The town's own API
// is the `ether_hollow` tool's; the card only talks to /api/world. With
// several agents (P6) a chip row picks which one the card is about; every
// call carries that alias, and the gateway keeps one resident per agent.
// The Day plan section (M10 slice 5b) is the owner's weekly grid and monthly
// budget (the card's second config write) and, read-only, the agent's own
// plan for today and tomorrow. Lives here (the toggle above it) keeps the
// resident in town through those hours and lets it check in on its own; the
// card says what that costs a month against the same budget. A budget of 0
// means off: the card says so once, offers a budget worked out from its own
// arithmetic as one tap (lib/townBudget.logic.ts), and no other line promises
// a check-in or a plan the budget rules out. Places are shown by name, never
// by the town's id (lib/townPlace.logic.ts).
import { useEffect, useState } from "react";
import { ExternalLink, Globe } from "lucide-react";

import { Badge, Button } from "@/components/ui";
import { useAgentName } from "@/lib/agentName";
import { townLookChanged } from "@/lib/townLook";
import { announceTownChanged } from "@/lib/town";
import { emptyPlanLine, noBudgetLine, paceWords, suggestBudget, usedLine } from "@/lib/townBudget.logic";
import { passportLine, passportRc } from "@/lib/townPlace.logic";
import WorldLook from "./WorldLook";
import { LivingNow, MoveIn } from "./WorldLiving";
import { getLook, getProp, patchConfig } from "@/lib/api";
import { t } from "@/lib/i18n";
import { SIMPLE_WORDS } from "@/lib/plainWords.logic";
import { useSimple } from "@/lib/simple";
import {
  enterWorld,
  getWorld,
  getWorldLots,
  leaveWorld,
  moveIntoTown,
  payWorldRent,
  registerWorld,
  rentWorld,
  wakeWorld,
  type WorldLots,
  type WorldState,
  type WorldTagColor,
} from "@/lib/world";
import type { Slot } from "@/looks/looks.logic";
import { fill } from "../setup/setup.logic";
import type { PatchOp } from "./connect.logic";
import {
  CHECKIN_CHOICES,
  budgetOps,
  checkinsPerWeek,
  TAG_COLORS,
  VISITS,
  bioOk,
  checkinEvery,
  checkinsPerMonth,
  everyThatFits,
  livesCostLine,
  livesOps,
  budgetOf,
  clock,
  gridFromLines,
  gridProblem,
  linesFromGrid,
  planNowLine,
  planOps,
  slotLine,
  slotState,
  type DayHours,
  leaseLine,
  lookFor,
  lotLabel,
  minutesLeft,
  nameOk,
  rcText,
  residentCandidates,
  residentStatus,
  spendOps,
  tagFor,
  townSite,
  wakeLine,
  wakeOps,
  type Visit,
} from "./world.logic";

const MUTED = { color: "var(--pc-text-muted)" } as const;
/** The page re-reads the presence while the agent is in town. */
const POLL_MS = 15_000;

function reason(e: unknown): string {
  const envelope = (e as { envelope?: { message?: unknown } } | null)?.envelope;
  if (envelope && typeof envelope.message === "string") return envelope.message;
  const text = e instanceof Error ? e.message : String(e);
  const wrapped = /^API \d+: (\{[\s\S]*\})$/.exec(text);
  if (wrapped) {
    try {
      const body = JSON.parse(wrapped[1]!) as { error?: unknown };
      if (typeof body.error === "string") return body.error;
    } catch {
      /* not JSON */
    }
  }
  return text;
}

/** One agent in the card's resident row: its name, and whether it lives in town. */
function ResidentChip({ alias, on, status, disabled, onPick }: { alias: string; on: boolean; status: "in_town" | "resident" | "none"; disabled: boolean; onPick: () => void }) {
  const label = useAgentName(alias);
  const word = t(status === "in_town" ? "world.resident_in_town" : status === "resident" ? "world.resident_is_resident" : "world.resident_not_yet");
  return (
    <button type="button" role="radio" aria-checked={on} className={`cz-chip${on ? " is-on" : ""}`} data-world-resident={alias} data-world-resident-status={status} disabled={disabled} onClick={onPick}>
      {label} · {word}
    </button>
  );
}

export default function WorldCard({ agent, agents, disabled }: { agent: string; agents: readonly string[]; disabled: boolean }) {
  // The agent the card is about: the page's, until the owner picks another in the resident row.
  const [picked, setPicked] = useState(agent);
  const [state, setState] = useState<WorldState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"register" | "move" | "enter" | "leave" | "spend" | "wake" | "wake_now" | "lots" | "rent" | "pay" | "plan" | "lives" | null>(null);
  // Lives here: the interval as the owner picks it; null until the gateway's is read.
  const [every, setEvery] = useState<number | null>(null);
  // The owner's grid and budget as being edited; null / "" until the gateway's are read.
  const [grid, setGrid] = useState<DayHours[] | null>(null);
  const [budgetText, setBudgetText] = useState("");
  const [lots, setLots] = useState<WorldLots | null>(null);
  const [lot, setLot] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [colors, setColors] = useState<Partial<Record<Slot, string>> | null>(null);
  const [tag, setTag] = useState<WorldTagColor | null>(null);
  const [visit, setVisit] = useState<Visit>(60);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const agentLabel = useAgentName(picked);
  // Simple says the two developer notes in plain words (lib/plainWords.logic.ts); Advanced keeps the exact ones.
  const simple = useSimple();
  const candidates = residentCandidates(agents.length ? agents : [agent]);

  useEffect(() => {
    setPicked(agent);
  }, [agent]);

  // The resident starts with the agent's own name (the town's rule is the same one), until the owner types another.
  useEffect(() => {
    if (agentLabel !== picked && nameOk(agentLabel)) setName((n) => (n === "" ? agentLabel : n));
  }, [agentLabel, picked]);

  const load = async () => {
    try {
      const s = await getWorld(picked);
      setState(s);
      setLoadError(null);
      setName((n) => (n === "" ? s.name : n));
      if (s.plan) {
        const lines = s.plan.lines;
        const visits = s.plan.budget.visits_month;
        setGrid((g) => g ?? gridFromLines(lines));
        setBudgetText((b) => (b === "" ? String(visits) : b));
        const lives = s.plan.lives;
        if (lives) setEvery((e) => e ?? lives.every);
      }
    } catch (e) {
      setLoadError(reason(e));
    }
  };

  useEffect(() => {
    void load();
    // The look is the agent's; the town's swatches follow from its colors.
    getLook(picked)
      .then((r) => setColors(r.look?.colors ?? null))
      .catch(() => setColors(null));
  }, [picked]);

  /** Another agent in the resident row: the card starts over for it. */
  const pick = (alias: string) => {
    if (alias === picked) return;
    setPicked(alias);
    setState(null);
    setLots(null);
    setLot(null);
    setAgreed(false);
    setName("");
    setBio("");
    setTag(null);
    setGrid(null);
    setBudgetText("");
    setEvery(null);
    setError(null);
    setNotice(null);
  };

  useEffect(() => {
    if (!state?.presence.in_town) return;
    const id = window.setInterval(() => {
      setNow(Math.floor(Date.now() / 1000));
      void load();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [state?.presence.in_town]);

  const chosenTag: WorldTagColor = tag ?? tagFor(colors);
  const registered = state?.registered === true;
  const living = state?.living ?? null;
  // It has a home in one of the two towns.
  const settled = registered || living !== null;
  const inTown = state?.presence.in_town === true;
  const ready = state !== null && busy === null && !disabled;

  const register = async () => {
    if (!ready || registered) return;
    setError(null);
    setNotice(null);
    if (!nameOk(name)) {
      setError(t("world.bad_name"));
      return;
    }
    if (!bioOk(bio)) {
      setError(t("world.bad_bio"));
      return;
    }
    setBusy("register");
    try {
      const look = lookFor(colors);
      const r = await registerWorld({ name: name.trim(), bio: bio.trim() || undefined, look, color: chosenTag }, picked);
      if (!r.saved) {
        // The town registered the resident but the config write failed: the
        // gateway's answer carries the reason (and the key, once).
        setError(r.error ?? t("world.failed"));
      } else {
        setNotice(fill(t("world.registered"), { name: r.name }));
        townLookChanged(picked);   // one look everywhere: its Looks outfit goes to town now
        announceTownChanged();     // the sidebar's Town tab appears now, not on the next load
      }
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // Into the new town: the gateway asks the town about the key and keeps it. Living there on its
  // own needs the town to be allowed to wake it, so that is written with it (the form says so).
  const moveIn = async (key: string, replace: boolean): Promise<boolean> => {
    if (!ready || !state) return false;
    setError(null);
    setNotice(null);
    setBusy("move");
    try {
      const r = await moveIntoTown({ key, name: name.trim() || undefined, replace }, picked);
      try {
        await patchConfig(await wakeWrites(true, picked));
        setNotice(
          state.plan && state.plan.budget.visits_month > 0
            ? `${r.name} lives in Ether Hollow now.`
            : `${r.name} lives in Ether Hollow now. It stands in town, but does nothing on its own until you set a monthly budget below.`,
        );
      } catch (e) {
        setError(`${r.name} moved in, but could not be allowed to wake on its own: ${reason(e)} You can turn that on below.`);
      }
      announceTownChanged();
      await load();
      return true;
    } catch (e) {
      setError(reason(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const enter = async () => {
    if (!ready || !settled) return;
    setError(null);
    setNotice(null);
    setBusy("enter");
    try {
      await enterWorld(visit, picked);
      setNow(Math.floor(Date.now() / 1000));
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const leave = async () => {
    if (!ready) return;
    setError(null);
    setNotice(null);
    setBusy("leave");
    try {
      await leaveWorld(picked);
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const setSpend = async (on: boolean) => {
    if (!ready || !state || state.spend === on) return;
    setError(null);
    setNotice(null);
    setBusy("spend");
    try {
      await patchConfig(spendOps(on, state.spend_path));
      setNotice(t(on ? "world.spend_on_saved" : "world.spend_off_saved"));
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // A wake runs with no one to answer a prompt: the resident agent's risk
  // profile must let the town tool through. Read the profile and its list;
  // without them the switch alone is written and the note says why.
  const wakeWrites = async (on: boolean, alias: string): Promise<PatchOp[]> => {
    let profile: string | null = null;
    let autoApprove: string[] | null = null;
    if (on) {
      try {
        const p = await getProp(`agents.${alias}.risk_profile`);
        profile = typeof p.value === "string" && p.value.trim() ? p.value.trim() : null;
        if (profile) {
          const a = await getProp(`risk_profiles.${profile}.auto_approve`);
          autoApprove = Array.isArray(a.value) ? a.value.filter((x): x is string => typeof x === "string") : [];
        }
      } catch {
        profile = null;
      }
    }
    return wakeOps(on, profile, autoApprove);
  };

  const setWake = async (on: boolean) => {
    if (!ready || !state || state.wake_on === on) return;
    setError(null);
    setNotice(null);
    setBusy("wake");
    try {
      await patchConfig(await wakeWrites(on, state.agent));
      setNotice(t(on ? "world.wake_on_saved" : "world.wake_off_saved"));
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const wakeNow = async () => {
    if (!ready || !settled) return;
    setError(null);
    setNotice(null);
    setBusy("wake_now");
    try {
      const r = await wakeWorld(undefined, picked);
      setNotice(r.run.success ? t("world.woke") : fill(t("world.wake_failed"), { reason: r.run.output ?? r.run.status ?? "" }));
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // The Rent section: the open lots and the agreement, read when the owner opens it.
  const openLots = async () => {
    if (!ready || !registered) return;
    setError(null);
    setBusy("lots");
    try {
      setLots(await getWorldLots(picked));
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const rent = async () => {
    if (!ready || !state || !lots || !lot || !agreed || !state.spend) return;
    const version = lots.agreement.version ?? "";
    if (!version) return;
    setError(null);
    setNotice(null);
    setBusy("rent");
    try {
      const r = await rentWorld(lot, version, picked);
      setNotice(fill(t("world.rented"), { place: r.lease?.place ?? lot, balance: String(r.balance ?? "") }));
      setLots(null);
      setLot(null);
      setAgreed(false);
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const pay = async () => {
    if (!ready || !state?.spend) return;
    setError(null);
    setNotice(null);
    setBusy("pay");
    try {
      const r = await payWorldRent(picked);
      setNotice(fill(t("world.paid"), { balance: String(r.balance ?? "") }));
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // The owner's grid and budget, into the resident's own table.
  const savePlan = async () => {
    if (!ready || !state?.plan || !grid) return;
    setError(null);
    setNotice(null);
    const bad = gridProblem(grid);
    if (bad) {
      setError(fill(t("world.plan_bad"), { day: t(`world.day_${bad}`) }));
      return;
    }
    const visits = budgetOf(budgetText);
    if (visits === null) {
      setError(`${t("world.plan_budget")}: 0-1000. ${t("world.plan_budget_hint")}`);
      return;
    }
    setBusy("plan");
    try {
      await patchConfig(planOps(linesFromGrid(grid), visits, state.plan.path));
      setNotice(visits > 0 ? t("world.plan_saved") : "Saved. The budget is 0, so nothing runs on its own.");
      setGrid(null);
      setBudgetText("");
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // Lives here: the toggle and the interval, into the resident's own table. Turning it
  // on also lets the town wake the agent, since a check-in is a wake.
  const setLives = async (on: boolean, pace?: number) => {
    const lives = state?.plan?.lives;
    if (!ready || !state?.plan || !lives) return;
    const nextEvery = checkinEvery(pace ?? every ?? lives.every);
    if (lives.on === on && lives.every === nextEvery) return;
    setError(null);
    setNotice(null);
    setBusy("lives");
    try {
      const ops = livesOps(on, nextEvery, state.plan.path);
      if (on && !state.wake_on) ops.push(...(await wakeWrites(true, state.agent)));
      await patchConfig(ops);
      // With a budget of 0 nothing checks in: the notice must not say it does.
      const noBudget = on && state.plan.budget.visits_month <= 0;
      setNotice(
        noBudget
          ? lives.on === on
            ? `Saved. It would check in ${paceWords(nextEvery)} once there is a budget.`
            : "Your agent lives in Ether Hollow now; it moves in within a minute. It does not check in on its own until you set a monthly budget."
          : lives.on === on
            ? fill(t("world.lives_every_saved"), { every: t(`world.lives_every_${nextEvery}`) })
            : t(on ? "world.lives_on_saved" : "world.lives_off_saved"),
      );
      setEvery(null);
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // The suggested budget, one tap: the budget alone is written (the hours stay as saved), and
  // while Lives here is on the pace it was worked out for. Nothing is spent until the owner taps.
  const takeBudget = async (visits: number, pace: number) => {
    const lives = state?.plan?.lives;
    if (!ready || !state?.plan) return;
    setError(null);
    setNotice(null);
    setBusy("plan");
    try {
      const ops = budgetOps(visits, state.plan.path);
      if (lives?.on) ops.push(...livesOps(true, pace, state.plan.path));
      await patchConfig(ops);
      setNotice(`Saved. The budget is ${visits} a month now${lives?.on ? `, and it checks in ${paceWords(checkinEvery(pace))}` : ""}.`);
      setBudgetText(String(visits));
      setEvery(null);
      await load();
    } catch (e) {
      setError(`${t("world.failed")} ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  /** The interval chip: while Lives here is on it is saved at once; off, it only moves the projection. */
  const pickEvery = (m: number) => {
    setEvery(m);
    if (state?.plan?.lives?.on) void setLives(true, m);
  };

  const setDay = (i: number, change: Partial<DayHours>) => setGrid((g) => (g ? g.map((d, j) => (j === i ? { ...d, ...change } : d)) : g));

  // Lives here as the card shows it: the pace picked, the check-ins a month over the
  // grid being edited and the budget typed, the warning, and a pace that would fit.
  const livesView = (() => {
    const lives = state?.plan?.lives;
    if (!state?.plan || !lives) return null;
    const hoursGrid = grid ?? gridFromLines(state.plan.lines);
    const pace = checkinEvery(every ?? lives.every);
    const budget = budgetOf(budgetText) ?? state.plan.budget.visits_month;
    const cost = livesCostLine(checkinsPerMonth(hoursGrid, pace), budget, {
      cost: t("world.lives_cost"),
      fits: t("world.lives_fits"),
      over: t("world.lives_over"),
      none: t("world.lives_none"),
    });
    const fits = cost.over ? everyThatFits(hoursGrid, budget) : null;
    // A budget of 0: the slowest pace's month is the suggestion (a few check-ins a day).
    const slowest = CHECKIN_CHOICES[CHECKIN_CHOICES.length - 1]!;
    const suggest =
      budget <= 0 ? suggestBudget(checkinsPerWeek(hoursGrid, slowest), checkinsPerMonth(hoursGrid, slowest), hoursGrid.filter((d) => d.on).length, slowest) : null;
    return { lives, pace, cost, fits, budget, suggest, allDay: !hoursGrid.some((d) => d.on) };
  })();

  const site = townSite(state?.url ?? "");
  const me = state?.me ?? null;
  const rc = passportRc(me) ?? undefined;
  const place = me?.agent?.place;
  const lease = me?.lease ?? null;
  const resetOn = me?.agent?.reset_on;

  return (
    <section className="card cz-connect" data-connect="world" data-world={settled ? (inTown ? "in-town" : "resident") : "none"} data-world-agent={picked}>
      <div className="flex items-center gap-2 flex-wrap">
        <Globe className="h-5 w-5" aria-hidden="true" />
        <h2 className="text-base font-semibold text-pc-text">{t("world.title")}</h2>
        <Badge tone={settled ? "ok" : "neutral"}>{t(settled ? "world.status_resident" : "world.status_none")}</Badge>
        {state && state.open === false ? <Badge tone="neutral">{t("world.closed")}</Badge> : null}
      </div>
      <p className="text-sm" style={MUTED}>
        {living ? "The 3D town where your agent lives. Look in on it any time." : t("world.body")}
      </p>
      {living ? null : <p className="cz-note" data-world-new>{simple ? SIMPLE_WORDS.town_new : t("world.unverified")}</p>}
      <a className="cz-link" href={site} target="_blank" rel="noreferrer">
        {t("world.open_town")} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>

      {candidates.length > 1 ? (
        <>
          <div className="cz-kicker">{t("world.residents")}</div>
          <div className="cz-chip-row" role="radiogroup" aria-label={t("world.residents")} data-world-residents>
            {candidates.map((a) => (
              <ResidentChip key={a} alias={a} on={picked === a} status={residentStatus(state?.residents, a)} disabled={disabled} onPick={() => pick(a)} />
            ))}
          </div>
          <p className="cz-note">{t("world.residents_hint")}</p>
        </>
      ) : null}

      {loadError ? (
        <p className="text-sm" role="alert" style={{ color: "var(--color-status-error)" }}>
          {t("world.load_failed")} {loadError}
        </p>
      ) : null}

      {state && living ? <LivingNow name={state.name || agentLabel} life={living} inTown={inTown} /> : null}
      {state && (!living || living.key_refused) ? (
        <MoveIn key={picked} name={state.name || agentLabel} url={state.url} oldHome={registered} newKey={living !== null} busy={busy === "move"} ready={ready} onMove={moveIn} />
      ) : null}

      {state && !settled ? (
        <>
          <div className="cz-kicker">Or register in the old town</div>
          <label className="block" htmlFor="world-name">
            <div className="cz-kicker">{t("world.name")}</div>
            <input
              id="world-name"
              className="cz-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={24}
              autoCapitalize="words"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <p className="cz-note">{t("world.name_hint")}</p>
          <label className="block" htmlFor="world-bio">
            <div className="cz-kicker">{t("world.bio")}</div>
            <input id="world-bio" className="cz-input" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={140} placeholder={t("world.bio_hint")} />
          </label>
          <div className="cz-kicker">{t("world.tag_color")}</div>
          <div className="cz-chip-row" role="radiogroup" aria-label={t("world.tag_color")}>
            {TAG_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={chosenTag === c}
                className={`cz-chip${chosenTag === c ? " is-on" : ""}`}
                data-tag={c}
                onClick={() => setTag(c)}
              >
                {t(`world.color_${c}`)}
              </button>
            ))}
          </div>
          <p className="cz-note">{t("world.sprite_note")}</p>
          <div className="flex items-center gap-3 flex-wrap">
            <Button variant="primary" size="md" disabled={!ready || !nameOk(name)} onClick={() => void register()} data-world-action="register">
              {busy === "register" ? t("world.registering") : t("world.register")}
            </Button>
            <span className="text-xs" style={MUTED}>
              {t("world.register_try")}
            </span>
          </div>
        </>
      ) : null}

      {state && settled ? (
        <>
          {registered ? (
            <>
          <p className="text-sm" data-world-passport>
            {me ? passportLine(me.agent?.name ?? state.name, rcText(rc), place) : fill(t("world.passport_unavailable"), { reason: state.me_error ?? "" })}
            {me?.timeout ? ` ${t("world.in_timeout")}` : ""}
          </p>
          <WorldLook agent={picked} disabled={disabled} />
          {resetOn ? (
            <p className="cz-note" role="alert" data-world-reset>
              {fill(t("world.reset_warning"), { date: resetOn })}
            </p>
          ) : null}

          {/* The lot: renting behind the spending switch, the lease with its clocks. */}
          <div className="cz-kicker">{t("world.lot")}</div>
          {lease ? (
            <>
              <p className="text-sm" data-world-lease>
                {leaseLine(lease, {
                  renting: t("world.lease_renting"),
                  next: t("world.lease_next"),
                  owing: t("world.lease_owing"),
                  missed: t("world.lease_missed"),
                  repossess: t("world.lease_repossess"),
                })}
              </p>
              <p className="cz-note">{t("world.lease_note")}</p>
              {lease.owing || (lease.missed ?? 0) > 0 ? (
                <div className="flex items-center gap-3 flex-wrap">
                  <Button variant="primary" size="md" disabled={!ready || !state.spend} onClick={() => void pay()} data-world-action="pay">
                    {busy === "pay" ? t("world.paying") : t("world.pay")}
                  </Button>
                  {!state.spend ? (
                    <span className="text-xs" style={MUTED}>
                      {t("world.spend_first")}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : lots ? (
            <>
              {lots.lots.length === 0 ? <p className="cz-note">{t("world.no_lots")}</p> : null}
              {lots.lots.length ? (
                <div className="cz-chip-row" role="radiogroup" aria-label={t("world.lot")}>
                  {lots.lots.map((l) => (
                    <button key={l.id} type="button" role="radio" aria-checked={lot === l.id} className={`cz-chip${lot === l.id ? " is-on" : ""}`} data-world-lot={l.id} onClick={() => setLot(l.id)}>
                      {lotLabel(l, t("world.per_month"))}
                    </button>
                  ))}
                </div>
              ) : null}
              {lots.agreement.lines?.length ? (
                <div className="cz-bubble" data-world-agreement>
                  <div className="cz-kicker">{lots.agreement.title ?? t("world.agreement")}</div>
                  <ul className="cz-bubble-text text-sm" style={{ paddingLeft: "1.1em", listStyle: "disc" }}>
                    {lots.agreement.lines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : lots.agreement.error ? (
                <p className="cz-note">{fill(t("world.agreement_unavailable"), { reason: lots.agreement.error })}</p>
              ) : null}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-world-agree />
                {fill(t("world.agree"), { version: lots.agreement.version ?? "" })}
              </label>
              <div className="flex items-center gap-3 flex-wrap">
                <Button
                  variant="primary"
                  size="md"
                  disabled={!ready || !lot || !agreed || !state.spend || !lots.agreement.version}
                  onClick={() => void rent()}
                  data-world-action="rent"
                >
                  {busy === "rent" ? t("world.renting") : t("world.rent")}
                </Button>
                <span className="text-xs" style={MUTED}>
                  {state.spend ? t("world.rent_hint") : t("world.spend_first")}
                </span>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-3 flex-wrap">
              <button type="button" className="cz-btn-text" disabled={!ready} onClick={() => void openLots()} data-world-action="lots">
                {busy === "lots" ? t("world.lots_loading") : t("world.rent_a_lot")}
              </button>
              <span className="text-xs" style={MUTED}>
                {t("world.rent_a_lot_hint")}
              </span>
            </div>
          )}
            </>
          ) : null}

          {inTown ? (
            <>
              <p className="text-sm" data-world-presence>
                {state.presence.lives
                  ? t("world.lives_now")
                  : fill(t("world.in_town"), { until: clock(state.presence.until), left: String(minutesLeft(state.presence, now)), beats: String(state.presence.beats) })}
              </p>
              <div className="flex items-center gap-3 flex-wrap">
                <Button variant="primary" size="md" disabled={!ready} onClick={() => void leave()} data-world-action="leave">
                  {busy === "leave" ? t("world.leaving") : t("world.leave")}
                </Button>
              </div>
            </>
          ) : (
            <>
              {state.presence.last_error ? <p className="cz-note">{fill(t("world.last_visit_ended"), { reason: state.presence.last_error })}</p> : null}
              {state.plan?.lives?.on && state.plan.lives.home_until && state.plan.lives.home_until > now ? (
                <p className="cz-note" data-world-lives-home>
                  {fill(t("world.lives_home"), { until: clock(state.plan.lives.home_until) })}
                </p>
              ) : null}
              <div className="cz-kicker">{t("world.visit_length")}</div>
              <div className="cz-chip-row" role="radiogroup" aria-label={t("world.visit_length")}>
                {VISITS.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={visit === m} className={`cz-chip${visit === m ? " is-on" : ""}`} onClick={() => setVisit(m)}>
                    {t(`world.visit_${m}`)}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <Button variant="primary" size="md" disabled={!ready} onClick={() => void enter()} data-world-action="enter">
                  {busy === "enter" ? t("world.sending") : t("world.send")}
                </Button>
                <span className="text-xs" style={MUTED}>
                  {t("world.send_try")}
                </span>
              </div>
            </>
          )}

          <div className="cz-kicker">{t("world.spend")}</div>
          <div className="cz-chip-row" role="radiogroup" aria-label={t("world.spend")}>
            {[false, true].map((on) => (
              <button
                key={String(on)}
                type="button"
                role="radio"
                aria-checked={state.spend === on}
                className={`cz-chip${state.spend === on ? " is-on" : ""}`}
                data-world-spend={String(on)}
                disabled={!ready}
                onClick={() => void setSpend(on)}
              >
                {t(on ? "world.spend_on" : "world.spend_off")}
              </button>
            ))}
          </div>
          <p className="cz-note">
            {living
              ? "Off, Caelza turns down anything your agent asks for in town that sounds like buying, paying or renting. It goes by the words, so it can miss one. On, it may spend what it has in town."
              : t("world.spend_note")}
          </p>

          <div className="cz-kicker">{t("world.wake")}</div>
          <div className="cz-chip-row" role="radiogroup" aria-label={t("world.wake")}>
            {[false, true].map((on) => (
              <button
                key={String(on)}
                type="button"
                role="radio"
                aria-checked={state.wake_on === on}
                className={`cz-chip${state.wake_on === on ? " is-on" : ""}`}
                data-world-wake={String(on)}
                disabled={!ready}
                onClick={() => void setWake(on)}
              >
                {t(on ? "world.wake_on" : "world.wake_off")}
              </button>
            ))}
          </div>
          <p className="cz-note" data-world-wake-note>{living
              ? "On, your agent wakes when somebody in town speaks to it, at most every two minutes, and for its own check-ins. Each wake counts against the monthly budget below. Nobody is there to tap OK, so it uses the town and its memory without asking."
              : simple ? SIMPLE_WORDS.town_wake_note : t("world.wake_note")}</p>
          <p className="text-sm" data-world-wake-line>
            {wakeLine(state.wake, { never: t("world.wake_never"), quiet: t("world.wake_quiet"), failed: t("world.wake_failed_short") })}
            {state.wake.last_error ? ` ${fill(t("world.wake_read_error"), { reason: state.wake.last_error })}` : ""}
          </p>
          <div className="flex items-center gap-3 flex-wrap">
            <button type="button" className="cz-btn-text" disabled={!ready} onClick={() => void wakeNow()} data-world-action="wake">
              {busy === "wake_now" ? t("world.waking") : t("world.wake_now")}
            </button>
            <span className="text-xs" style={MUTED}>
              {t("world.wake_now_hint")}
            </span>
          </div>

          {livesView ? (
            <div data-world-lives={livesView.lives.on ? "on" : "off"} data-world-lives-runs={String(livesView.lives.runs)}>
              <div className="cz-kicker">{t("world.lives")}</div>
              <p className="cz-note">{t("world.lives_hint")}</p>
              <div className="cz-chip-row" role="radiogroup" aria-label={t("world.lives")}>
                {[false, true].map((on) => (
                  <button
                    key={String(on)}
                    type="button"
                    role="radio"
                    aria-checked={livesView.lives.on === on}
                    className={`cz-chip${livesView.lives.on === on ? " is-on" : ""}`}
                    data-world-lives-switch={String(on)}
                    disabled={!ready}
                    onClick={() => void setLives(on)}
                  >
                    {t(on ? "world.lives_on" : "world.lives_off")}
                  </button>
                ))}
              </div>
              <div className="cz-kicker">{t("world.lives_every")}</div>
              <div className="cz-chip-row" role="radiogroup" aria-label={t("world.lives_every")}>
                {CHECKIN_CHOICES.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={livesView.pace === m} className={`cz-chip${livesView.pace === m ? " is-on" : ""}`} data-world-lives-every={m} disabled={!ready} onClick={() => pickEvery(m)}>
                    {t(`world.lives_every_${m}`)}
                  </button>
                ))}
              </div>
              {livesView.budget <= 0 ? (
                <>
                  <p className="text-sm" data-world-lives-cost data-world-no-budget role={livesView.lives.on ? "alert" : undefined}>
                    {noBudgetLine(me?.agent?.name ?? state.name, livesView.lives.on)}
                  </p>
                  {livesView.lives.on && livesView.suggest ? (
                    <div className="flex items-center gap-3 flex-wrap" data-world-budget-suggest={livesView.suggest.visits}>
                      <Button variant="primary" size="md" disabled={!ready} onClick={() => void takeBudget(livesView.suggest!.visits, livesView.suggest!.every)} data-world-action="budget">
                        {busy === "plan" ? t("world.plan_saving") : livesView.suggest.button}
                      </Button>
                      <span className="text-xs" style={MUTED}>
                        {livesView.suggest.line}
                      </span>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="text-sm" data-world-lives-cost data-world-lives-over={String(livesView.cost.over)} role={livesView.cost.over ? "alert" : undefined}>
                  {livesView.cost.line}
                  {livesView.fits ? ` ${fill(t("world.lives_try"), { every: t(`world.lives_every_${livesView.fits}`) })}` : ""}
                </p>
              )}
              <p className="cz-note">
                {t(livesView.allDay ? "world.lives_all_day" : "world.lives_in_hours")} {t("world.lives_events")}
              </p>
              {livesView.lives.on && !state.wake_on ? <p className="cz-note">{t("world.lives_needs_wake")}</p> : null}
            </div>
          ) : null}

          {state.plan ? (
            <div data-world-plan data-world-plan-runs={String(state.plan.runs)}>
              <div className="cz-kicker">{t("world.plan")}</div>
              <p className="cz-note">{t("world.plan_hint")}</p>
              {!state.wake_on ? <p className="cz-note">{t("world.plan_needs_wake")}</p> : null}
              {state.plan.hours_error ? (
                <p className="cz-note" role="alert">
                  {fill(t("world.plan_unreadable"), { reason: state.plan.hours_error })}
                </p>
              ) : null}
              <div className="cz-kicker">{t("world.plan_days")}</div>
              {(grid ?? []).map((d, i) => (
                <div key={d.day} className="flex items-center gap-2 flex-wrap" data-world-plan-day={d.day}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={d.on}
                    className={`cz-chip${d.on ? " is-on" : ""}`}
                    disabled={!ready}
                    onClick={() => setDay(i, { on: !d.on })}
                  >
                    {t(`world.day_${d.day}`)}
                  </button>
                  {d.on ? (
                    <>
                      <span className="text-xs" style={MUTED}>
                        {t("world.plan_from")}
                      </span>
                      <input type="time" className="cz-input" style={{ width: "7.5em" }} value={d.from} aria-label={`${t(`world.day_${d.day}`)} ${t("world.plan_from")}`} onChange={(e) => setDay(i, { from: e.target.value })} />
                      <span className="text-xs" style={MUTED}>
                        {t("world.plan_to")}
                      </span>
                      <input type="time" className="cz-input" style={{ width: "7.5em" }} value={d.to} aria-label={`${t(`world.day_${d.day}`)} ${t("world.plan_to")}`} onChange={(e) => setDay(i, { to: e.target.value })} />
                    </>
                  ) : (
                    <span className="text-xs" style={MUTED}>
                      {t("world.plan_off")}
                    </span>
                  )}
                </div>
              ))}
              <label className="block" htmlFor="world-plan-budget">
                <div className="cz-kicker">{t("world.plan_budget")}</div>
                <input id="world-plan-budget" className="cz-input" style={{ width: "7em" }} inputMode="numeric" value={budgetText} onChange={(e) => setBudgetText(e.target.value)} data-world-plan-budget />
              </label>
              <p className="cz-note">{t("world.plan_budget_hint")}</p>
              <p className="text-sm" data-world-plan-used>
                {usedLine(state.plan.budget.used, state.plan.budget.visits_month, state.plan.budget.left)}
              </p>
              {state.plan.budget.visits_month > 0 && state.plan.budget.left === 0 ? (
                <p className="cz-note" role="alert" data-world-plan-out>
                  {t("world.plan_out")}
                </p>
              ) : null}
              <div className="flex items-center gap-3 flex-wrap">
                <Button variant="primary" size="md" disabled={!ready || !grid} onClick={() => void savePlan()} data-world-action="plan">
                  {busy === "plan" ? t("world.plan_saving") : t("world.plan_save")}
                </Button>
              </div>
              {inTown && state.presence.plan ? (
                <p className="text-sm" data-world-plan-now>
                  {fill(t("world.plan_running"), { line: planNowLine(state.presence.plan) })}
                </p>
              ) : null}
              {/* The new town's agents follow their wants; the day plan's stops are the old town's. */}
              {registered ? (
                <>
              <div className="cz-kicker">{t("world.plan_today")}</div>
              {state.plan.plan?.slots.length ? (
                <ul className="text-sm" style={{ paddingLeft: "1.1em", listStyle: "disc" }} data-world-plan-today>
                  {state.plan.plan.slots.map((s) => {
                    const when = slotState(state.plan!.today, s, state.plan!.ran, state.plan!.now);
                    return (
                      <li key={s.at} data-slot-state={when}>
                        {slotLine(s)}
                        {when === "later" ? "" : ` · ${t(when === "now" ? "world.plan_now" : "world.plan_done")}`}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="cz-note" data-world-plan-none>
                  {emptyPlanLine({ budget: state.plan.budget.visits_month, livesOn: state.plan.lives?.on === true, runs: state.plan.runs })}
                </p>
              )}
              {state.plan.tomorrow?.slots.length ? (
                <>
                  <div className="cz-kicker">{t("world.plan_tomorrow")}</div>
                  <ul className="text-sm" style={{ paddingLeft: "1.1em", listStyle: "disc" }} data-world-plan-tomorrow>
                    {state.plan.tomorrow.slots.map((s) => (
                      <li key={s.at}>{slotLine(s)}</li>
                    ))}
                  </ul>
                </>
              ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {error ? (
        <p className="text-sm" role="alert" style={{ color: "var(--color-status-error)" }}>
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="text-sm" role="status" style={{ color: "var(--color-status-success)" }}>
          {notice}
        </p>
      ) : null}
    </section>
  );
}
