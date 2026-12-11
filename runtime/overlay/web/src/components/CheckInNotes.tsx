// Above the chat: what the agent wrote its person on its own (check-ins, the
// Runtime's check_in.rs), newest last, and one line saying when it may write.
// "When I message you" opens the settings: on/off for this agent, how often
// it looks around, quiet hours, an optional daily cap, the daily update, and
// where the messages go (the phone's notification, a channel as well). The
// settings are everyone's; the on/off is this agent's.
import { useCallback, useEffect, useState } from 'react';
import { getCheckIn, getCheckInMessages, putCheckIn } from '@/lib/checkIn';
import {
  ago,
  everyText,
  fromForm,
  isOn,
  summary,
  unseen,
  withAgent,
  type CheckInInfo,
  type CheckInNote,
  type CheckInSettings,
} from '@/lib/checkIn.logic';

const SEEN_PREFIX = 'caelza_checkin_seen';
const SHOWN = 3;

function seenId(alias: string): number {
  return Number(localStorage.getItem(`${SEEN_PREFIX}.${alias}`) ?? 0) || 0;
}

export default function CheckInNotes({ alias, name }: { alias: string; name: string }) {
  const [info, setInfo] = useState<CheckInInfo | null>(null);
  const [notes, setNotes] = useState<CheckInNote[]>([]);
  const [seen] = useState(() => seenId(alias));
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);

  const load = useCallback(() => {
    getCheckIn().then(setInfo).catch(() => setInfo(null));
    getCheckInMessages(alias, SHOWN)
      .then((r) => setNotes(r.messages ?? []))
      .catch(() => setNotes([]));
  }, [alias]);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  // What is on screen now counts as seen next time.
  useEffect(() => {
    const newest = notes.reduce((m, n) => Math.max(m, n.id), 0);
    if (newest > 0) localStorage.setItem(`${SEEN_PREFIX}.${alias}`, String(newest));
  }, [notes, alias]);

  if (!info || hidden) return null;
  const agent = info.agents.find((a) => a.alias === alias) ?? null;
  if (!agent) return null;
  const fresh = new Set(unseen(notes, seen).map((n) => n.id));
  const now = Date.now();

  return (
    <div className="px-4 py-2 border-b border-pc-border bg-pc-surface text-sm" data-check-in>
      {notes.length > 0 && (
        <div className="mb-2 space-y-1.5" data-check-in-notes>
          <div className="text-xs text-pc-text-faint">While you were away</div>
          {notes.map((n) => (
            <div
              key={n.id}
              className={`rounded-[var(--radius-md)] px-3 py-2 border ${fresh.has(n.id) ? 'border-pc-accent/60 bg-pc-accent/10' : 'border-pc-border bg-pc-elevated'}`}
              data-check-in-note
            >
              <p className="text-pc-text whitespace-pre-wrap">{n.text}</p>
              <p className="mt-0.5 text-xs text-pc-text-faint">
                {ago(n.at, now)}
                {n.held ? ' · saved for your daily update' : ''}
                {n.kind === 'digest' ? ' · daily update' : ''}
              </p>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-pc-text-muted">
        <span data-check-in-summary>{summary(info.settings, { ...agent, name: agent.name || name })}</span>
        <button type="button" className="underline hover:text-pc-text" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          When I message you
        </button>
        {notes.length > 0 && (
          <button type="button" className="underline hover:text-pc-text" onClick={() => setHidden(true)}>
            Hide
          </button>
        )}
      </div>
      {open && (
        <CheckInSettingsForm
          info={info}
          alias={alias}
          onSaved={(s) => {
            setInfo({ ...info, settings: s });
            load();
          }}
        />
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
