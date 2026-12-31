// Home's town cards (Caelza x Ether Hollow): who the resident is friends with
// in town (the Mind's bonds from what happens there), the town's calendar with
// an RSVP (times in this device's zone), and one RC wallet (the town's ledger
// and the codes redeemed here). The data is the gateway's (api_world_home.rs);
// the wording is home.town.logic.ts. Nothing here spends RC.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, CalendarDays, Coins, HeartHandshake, MapPin } from 'lucide-react';

import { Badge, Button, Card } from '@/components/ui';
import type { WorldHome } from '@/lib/world';
import { getTownEvents, getTownFriends, getTownWallet, rsvpTownEvent, type TownEvents, type TownFriends, type TownWallet } from '@/lib/townHome';
import { usePolling } from '@/hooks/usePolling';
import { eventRows, friendRow, friendsNote, walletView, FRIENDS_SHOWN, type FriendRow } from './home.town.logic';

interface Loaded<T> {
  data: T | null;
  error: string | null;
}

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function settle<T>(r: PromiseSettledResult<T>): Loaded<T> {
  return r.status === 'fulfilled' ? { data: r.value, error: null } : { data: null, error: errorText(r.reason) };
}

const EMPTY: Loaded<never> = { data: null, error: null };

export default function TownCards({ town, reload }: { town: WorldHome; reload: number }) {
  const residents = (town.residents ?? []).filter((r) => r.registered);
  const [picked, setPicked] = useState<string | null>(null);
  const current = residents.find((r) => r.agent === picked)?.agent ?? town.agent ?? residents[0]?.agent ?? '';
  const [friends, setFriends] = useState<Loaded<TownFriends>>(EMPTY);
  const [events, setEvents] = useState<Loaded<TownEvents>>(EMPTY);
  const [wallet, setWallet] = useState<Loaded<TownWallet>>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  usePolling(
    async (isStale) => {
      if (!town.registered && residents.length === 0) return;
      const [f, e, w] = await Promise.allSettled([getTownFriends(current), getTownEvents(current), getTownWallet(current)]);
      if (isStale()) return;
      setFriends(settle(f));
      setEvents(settle(e));
      setWallet(settle(w));
    },
    60000,
    [reload, current, tick],
  );

  if (!town.registered && residents.length === 0) return null;

  const names = new Map(residents.map((r) => [r.agent, r.name || r.agent]));
  const nameOf = (alias: string) => names.get(alias) ?? alias;
  const keyed = residents.map((r) => r.agent);
  const cal = eventRows(events.data?.events ?? [], events.data?.going ?? {}, keyed);
  const pal = (friends.data?.friends ?? []).map((f) => friendRow(f));
  const money = walletView(wallet.data, wallet.error);

  async function rsvp(id: string, title: string, alias: string) {
    setBusy(`${id}:${alias}`);
    setRsvpError(null);
    try {
      await rsvpTownEvent(id, title, alias);
      setTick((n) => n + 1);
    } catch (e) {
      setRsvpError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  const picker =
    residents.length > 1 ? (
      <div className="flex flex-wrap gap-1" role="group" aria-label="Resident">
        {residents.map((r) => (
          <Button key={r.agent} size="sm" variant={r.agent === current ? 'primary' : 'ghost'} onClick={() => setPicked(r.agent)} aria-pressed={r.agent === current}>
            {r.name || r.agent}
          </Button>
        ))}
      </div>
    ) : null;

  return (
    // One column that may shrink (grid-cols-1 is minmax(0, 1fr)) and cards that may too (min-w-0): without
    // both, a long line that does not wrap pushed every card past the right edge of a phone.
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3" data-testid="home-town-cards">
      <Card className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="cz-eyebrow flex items-center gap-2">
            <HeartHandshake size={14} aria-hidden="true" className="text-pc-accent" /> Friends in town
          </div>
          {picker}
        </div>
        <p className="mb-3 text-xs text-pc-text-faint">
          {friends.error ? `Could not be read: ${friends.error}` : friends.data ? friendsNote(friends.data.friends ?? [], friends.data.mind_error, friends.data.registered) : '…'}
        </p>
        {pal.length > 0 && (
          <ul className="space-y-2" data-testid="home-friends">
            {pal.slice(0, FRIENDS_SHOWN).map((f) => (
              <Friend key={f.who} f={f} />
            ))}
          </ul>
        )}
        {pal.length > FRIENDS_SHOWN && <p className="mt-2 text-xs text-pc-text-faint">and {pal.length - FRIENDS_SHOWN} more</p>}
      </Card>

      <Card className="min-w-0">
        <div className="mb-1 cz-eyebrow flex items-center gap-2">
          <CalendarDays size={14} aria-hidden="true" className="text-pc-accent" /> Town events
        </div>
        <p className="mb-3 text-xs text-pc-text-faint">
          Ether Hollow’s calendar, in this device’s time. An RSVP wakes {residents.length > 1 ? 'that resident' : nameOf(current)} when it starts.
        </p>
        {events.error && <p className="text-xs text-status-error">The calendar could not be read: {events.error}</p>}
        {events.data?.error && <p className="text-xs text-status-warning">{events.data.error}</p>}
        {rsvpError && <p className="mb-2 text-xs text-status-error">RSVP: {rsvpError}</p>}
        {events.data && cal.rows.length === 0 && !events.data.error && <p className="text-sm text-pc-text-muted">Nothing on the calendar right now.</p>}
        <ul className="space-y-3" data-testid="home-events">
          {cal.rows.map((e) => (
            <li key={e.id} className="rounded-[var(--radius-md)] border border-pc-border bg-pc-elevated p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-pc-text">{e.title}</span>
                {e.live && <Badge tone="ok">live</Badge>}
              </div>
              <div className="mt-0.5 text-xs text-pc-text-secondary">
                {e.when} · {e.where}
                {e.host ? ` · hosted by ${e.host}` : ''}
              </div>
              <div className="mt-0.5 text-xs text-pc-text-faint">
                {[e.soon, e.rsvps, e.going.length ? `${e.going.map(nameOf).join(', ')} going` : ''].filter(Boolean).join(' · ')}
              </div>
              {e.canRsvp.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {e.canRsvp.map((alias) => (
                    <Button key={alias} size="sm" variant="ghost" disabled={busy !== null} onClick={() => rsvp(e.id, e.title, alias)}>
                      {busy === `${e.id}:${alias}` ? '…' : residents.length > 1 ? `RSVP ${nameOf(alias)}` : 'RSVP'}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
        {cal.more > 0 && <p className="mt-2 text-xs text-pc-text-faint">and {cal.more} more on the Connect page</p>}
      </Card>

      <Card className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="cz-eyebrow flex items-center gap-2">
            <Coins size={14} aria-hidden="true" className="text-pc-accent" /> Wallet
          </div>
          <Link to="/shop" className="text-xs text-pc-accent hover:underline">
            Redeem a code
          </Link>
        </div>
        <p className="mb-2 text-xs text-pc-text-faint">One balance for {nameOf(current)}: what it earns and spends in town, and the RC codes redeemed here.</p>
        <div className="text-2xl font-semibold text-pc-text" data-testid="home-wallet-balance">
          {money.balance}
        </div>
        {money.totals && <p className="mb-2 text-xs text-pc-text-secondary">{money.totals}</p>}
        {money.note && <p className="mb-2 text-xs text-pc-text-muted">{money.note}</p>}
        <ul className="space-y-1.5" data-testid="home-wallet">
          {money.rows.map((r) => (
            <li key={r.key} className="flex items-baseline justify-between gap-2 text-sm" title={r.detail}>
              <span className="min-w-0 break-words text-pc-text-secondary">
                {r.label}
                {r.when && <span className="ml-1 text-xs text-pc-text-faint">{r.when}</span>}
              </span>
              <span className={r.tone === 'ok' ? 'shrink-0 text-status-success' : r.tone === 'warn' ? 'shrink-0 text-status-warning' : 'shrink-0 text-pc-text'}>{r.amount}</span>
            </li>
          ))}
        </ul>
        {money.more > 0 && <p className="mt-2 text-xs text-pc-text-faint">and {money.more} older</p>}
      </Card>

      {/* My Plot (pages/MyPlot.tsx): buy a plot in town with RC, pick a house, fill the yard. */}
      <Card className="min-w-0 lg:col-span-3 flex flex-wrap items-center gap-3" data-testid="home-my-plot">
        <MapPin size={16} aria-hidden="true" className="text-pc-accent" />
        <div className="min-w-0 flex-1">
          <div className="font-medium text-pc-text">My Plot</div>
          <p className="text-xs text-pc-text-faint">Own a plot in Ether Hollow. Everyone in town sees your house.</p>
        </div>
        <Link to="/plot" className="text-sm text-pc-accent hover:underline">
          Open My Plot
        </Link>
      </Card>

      {/* Jobs (pages/Jobs.tsx): earn RC doing small jobs on the town's Job Board. */}
      <Card className="min-w-0 lg:col-span-3 flex flex-wrap items-center gap-3" data-testid="home-jobs">
        <Briefcase size={16} aria-hidden="true" className="text-pc-accent" />
        <div className="min-w-0 flex-1">
          <div className="font-medium text-pc-text">Jobs</div>
          <p className="text-xs text-pc-text-faint">Do small jobs in Ether Hollow and earn RC.</p>
        </div>
        <Link to="/jobs" className="text-sm text-pc-accent hover:underline">
          Open Jobs
        </Link>
      </Card>
    </div>
  );
}

function Friend({ f }: { f: FriendRow }) {
  return (
    <li className="flex items-center gap-3 text-sm" title={f.title}>
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-pc-accent/15 text-xs font-semibold text-pc-text"
        style={f.color ? { boxShadow: `inset 0 0 0 2px var(--color-${f.color}, currentColor)` } : undefined}
        aria-hidden="true"
      >
        {f.initials}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-pc-text">{f.who}</span>
          {f.badge && <Badge tone="neutral">{f.badge}</Badge>}
          <Badge tone={f.tone}>{f.direction}</Badge>
          {f.dots !== null && (
            <span className="text-xs tracking-widest text-pc-accent" aria-label={`strength ${f.dots} of 5`}>
              {'●'.repeat(f.dots)}
              <span className="text-pc-text-faint">{'○'.repeat(5 - f.dots)}</span>
            </span>
          )}
        </span>
        <span className="block break-words text-xs text-pc-text-secondary">{f.last}</span>
        {f.doing && <span className="block break-words text-xs text-pc-text-secondary">now: {f.doing}</span>}
      </span>
    </li>
  );
}
