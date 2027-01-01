// Above the chat: what the agent wrote its person on its own (check-ins, the
// Runtime's check_in.rs), newest last, and one line saying when it may write.
// New notes show with a "Got it" button on the card itself; a note that was on
// screen on an earlier visit, or dismissed, is read, and read notes fold into
// one line ("3 earlier notes") that opens them again. The notes never take
// more than about a quarter of the screen's height: they scroll inside their
// own box, so the conversation stays in view on a phone.
// "When I message you" opens the settings: on/off for this agent, how often
// it looks around, quiet hours, an optional daily cap, the daily update, and
// where the messages go (the phone's notification, a channel as well). The
// settings are everyone's; the on/off is this agent's.
// On a phone the chat folds this card away with its other options
// (lib/chatOptions.logic.ts). Folded, the card stays mounted and tells the chat
// how many notes are still to read, so the chat can show the count on its
// options button; a note that was never on screen is not marked read.
import { useCallback, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui';
import { getCheckIn, getCheckInMessages, putCheckIn } from '@/lib/checkIn';
import {
  ago,
  earlierLabel,
  everyText,
  fromForm,
  isOn,
  newestId,
  readUpTo,
  splitNotes,
  summary,
  withAgent,
  type CheckInInfo,
  type CheckInNote,
  type CheckInSettings,
} from '@/lib/checkIn.logic';

const SEEN_PREFIX = 'caelza_checkin_seen';
const DISMISSED_PREFIX = 'caelza_checkin_dismissed';
const SHOWN = 3;

function storedId(prefix: string, alias: string): number {
  try {
    return Number(localStorage.getItem(`${prefix}.${alias}`) ?? 0) || 0;
  } catch {
    return 0;
  }
}

function storeId(prefix: string, alias: string, id: number): void {
  try {
    localStorage.setItem(`${prefix}.${alias}`, String(id));
  } catch {
    /* private mode: the card still works for this visit */
  }
}

function Note({ n, fresh, now }: { n: CheckInNote; fresh: boolean; now: number }) {
  return (
    <div
      className={`rounded-[var(--radius-md)] px-3 py-2 border ${fresh ? 'border-pc-accent/60 bg-pc-accent/10' : 'border-pc-border bg-pc-elevated'}`}
      data-check-in-note={fresh ? 'new' : 'earlier'}
    >
      <p className="text-pc-text whitespace-pre-wrap">{n.text}</p>
      <p className="mt-0.5 text-xs text-pc-text-faint">
        {ago(n.at, now)}
        {n.held ? ' · saved for your daily update' : ''}
        {n.kind === 'digest' ? ' · daily update' : ''}
      </p>
    </div>
  );
}

export default function CheckInNotes({
  alias,
  name,
  folded = false,
  onUnread,
}: {
  alias: string;
  name: string;
  /** The chat folded its options (a phone): nothing of the card is on screen. */
  folded?: boolean;
  /** How many notes are still to read, for the count on the chat's options button. */
  onUnread?: (count: number) => void;
}) {
  const [info, setInfo] = useState<CheckInInfo | null>(null);
  const [notes, setNotes] = useState<CheckInNote[]>([]);
  const [seen] = useState(() => storedId(SEEN_PREFIX, alias));
  const [dismissed, setDismissed] = useState(() => storedId(DISMISSED_PREFIX, alias));
  const [open, setOpen] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);

  const load = useCallback(() => {
    getCheckIn().then(setInfo).catch(() => setInfo(null));
    getCheckInMessages(alias, SHOWN)
      .then((r) => setNotes(r.messages ?? []))
      .catch(() => setNotes([]));
  }, [alias]);

  useEffect(() => {
    load();
    // A node test renders the chat with a stub window that has no timers.
    if (typeof window.setInterval !== "function") return;
    const id = window.setInterval(load, 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  // What is on screen now counts as read next time. Folded away, nothing is on screen.
  useEffect(() => {
    if (folded) return;
    const newest = newestId(notes);
    if (newest > 0) storeId(SEEN_PREFIX, alias, newest);
  }, [notes, alias, folded]);

  // The notes still to read, told to the chat (zero while the card has nothing to show).
  const known = !!info && info.agents.some((a) => a.alias === alias);
  const unread = known ? splitNotes(notes, readUpTo(seen, dismissed)).fresh.length : 0;
  useEffect(() => {
    onUnread?.(unread);
  }, [unread, onUnread]);

  if (!info) return null;
  const agent = info.agents.find((a) => a.alias === alias) ?? null;
  if (!agent) return null;
  const readId = readUpTo(seen, dismissed);
  const { fresh, earlier } = splitNotes(notes, readId);
  const earlierLine = earlierLabel(earlier.length);
  const now = Date.now();

  // The card's own dismiss: every note on it is read, here and on the next visit.
  const gotIt = () => {
    const newest = newestId(notes);
    storeId(DISMISSED_PREFIX, alias, newest);
    setDismissed(newest);
    setShowEarlier(false);
  };

  const listed = showEarlier ? [...earlier, ...fresh] : fresh;

  return (
    <div
      className={`px-4 py-2 border-b border-pc-border bg-pc-surface text-sm shrink-0 ${folded ? 'hidden' : ''}`}
      data-check-in
      data-chat-option
    >
      {listed.length > 0 && (
        <div className="mb-2" data-check-in-notes>
          {fresh.length > 0 && (
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs text-pc-text-faint">While you were away</span>
              <Button variant="primary" size="sm" onClick={gotIt} data-check-in-dismiss>
                <Check className="h-3 w-3" />
                Got it
              </Button>
            </div>
          )}
          {/* The notes scroll inside this box, so the conversation below keeps most of the screen. */}
          <div className="space-y-1.5 overflow-y-auto max-h-[26vh]" data-check-in-list>
            {listed.map((n) => (
              <Note key={n.id} n={n} fresh={n.id > readId} now={now} />
            ))}
          </div>
        </div>
      )}
      <p className={`text-xs text-pc-text-muted ${open ? '' : 'truncate'}`} data-check-in-summary>
        {summary(info.settings, { ...agent, name: agent.name || name })}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {earlierLine && (
          <Button variant="ghost" size="sm" onClick={() => setShowEarlier((v) => !v)} aria-expanded={showEarlier} data-check-in-earlier-toggle>
            {showEarlier ? 'Hide earlier notes' : earlierLine}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-check-in-settings-toggle>
          When I message you
        </Button>
      </div>
      {open && (
        <div className="overflow-y-auto max-h-[45vh]">
          <CheckInSettingsForm
            info={info}
            alias={alias}
            onSaved={(s) => {
              setInfo({ ...info, settings: s });
              load();
            }}
          />
        </div>
      )}
    </div>
  );
}

function CheckInSettingsForm({ info, alias, onSaved }: { info: CheckInInfo; alias: string; onSaved: (s: CheckInSettings) => void }) {
  const s = info.settings;
  const [on, setOn] = useState(isOn(s, alias));
  const [every, setEvery] = useState(s.every_minutes);
  const [cap, setCap] = useState(s.cap_per_day ? String(s.cap_per_day) : '');
  const [quiet, setQuiet] = useState(Boolean(s.quiet_from && s.quiet_to));
  const [quietFrom, setQuietFrom] = useState(s.quiet_from ?? '22:00');
  const [quietTo, setQuietTo] = useState(s.quiet_to ?? '08:00');
  const [digest, setDigest] = useState(Boolean(s.digest_at));
  const [digestAt, setDigestAt] = useState(s.digest_at ?? '19:00');
  const [app, setApp] = useState(s.app);
  const [channel, setChannel] = useState(s.channel ?? '');
  const [to, setTo] = useState(s.to ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = () => {
    const base = withAgent({ ...s, enabled: on ? true : s.enabled }, alias, on);
    const r = fromForm(base, { every, cap, quiet, quietFrom, quietTo, digest, digestAt, app, channel, to });
    if ('error' in r) {
      setMsg(r.error);
      return;
    }
    setSaving(true);
    putCheckIn(r.settings)
      .then((res) => {
        setMsg('Saved.');
        onSaved(res.settings);
      })
      .catch((e: unknown) => setMsg(e instanceof Error ? e.message : String(e)))
      .finally(() => setSaving(false));
  };

  const field = 'rounded-[var(--radius-md)] border border-pc-border bg-pc-elevated px-2 h-8 text-sm text-pc-text';
  return (
    <div className="mt-2 grid gap-2 text-sm text-pc-text" data-check-in-settings>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
        Let this agent check in and message me on its own
      </label>
      <label className="flex flex-wrap items-center gap-2">
        Look around
        <select className={field} value={every} onChange={(e) => setEvery(Number(e.target.value))}>
          {info.every_choices.map((m) => (
            <option key={m} value={m}>
              {everyText(m)}
            </option>
          ))}
        </select>
        <span className="text-xs text-pc-text-faint">Each look that finds something new is a model call. Caelza Free: at most every {info.free_min_every / 60} hours.</span>
      </label>
      <label className="flex flex-wrap items-center gap-2">
        <input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />
        Quiet hours
        <input className={`${field} w-20`} value={quietFrom} onChange={(e) => setQuietFrom(e.target.value)} disabled={!quiet} aria-label="Quiet from" />
        to
        <input className={`${field} w-20`} value={quietTo} onChange={(e) => setQuietTo(e.target.value)} disabled={!quiet} aria-label="Quiet until" />
      </label>
      <label className="flex flex-wrap items-center gap-2">
        At most
        <input className={`${field} w-16`} value={cap} onChange={(e) => setCap(e.target.value)} placeholder="no cap" inputMode="numeric" aria-label="Daily cap" />
        messages a day (empty: it decides)
      </label>
      <label className="flex flex-wrap items-center gap-2">
        <input type="checkbox" checked={digest} onChange={(e) => setDigest(e.target.checked)} />
        Save them all for one daily update at
        <input className={`${field} w-20`} value={digestAt} onChange={(e) => setDigestAt(e.target.value)} disabled={!digest} aria-label="Daily update at" />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={app} onChange={(e) => setApp(e.target.checked)} />
        Notify me on this phone (Caelza app)
      </label>
      <label className="flex flex-wrap items-center gap-2">
        Also send to
        <input className={`${field} w-28`} value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="telegram" aria-label="Channel" />
        <input className={`${field} w-40`} value={to} onChange={(e) => setTo(e.target.value)} placeholder="chat id or user" disabled={!channel.trim()} aria-label="Recipient" />
        <span className="text-xs text-pc-text-faint">A channel you've connected; leave empty for the app only.</span>
      </label>
      <div className="flex items-center gap-2">
        <button type="button" className="rounded-[var(--radius-md)] px-3 h-8 bg-pc-accent text-white text-sm disabled:opacity-50" onClick={save} disabled={saving}>
          Save
        </button>
        {msg && <span className="text-xs text-pc-text-muted" role="status">{msg}</span>}
      </div>
    </div>
  );
}
