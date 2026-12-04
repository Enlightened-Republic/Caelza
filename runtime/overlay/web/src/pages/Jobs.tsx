// Jobs: the resident earns RC on Ether Hollow's Job Board. The RC balance is on
// top, then the job the resident is on (with the hand-in box, and what / where /
// steps for a bug bounty) and Drop, then the open jobs with Claim and Report,
// then the resident's own claims and how each one went. The data and every tap
// are the gateway's (api_world_jobs.rs, with the resident's key); the words and
// the rules the page checks first are jobs.logic.ts. Nothing here spends RC.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, Coins, Flag } from 'lucide-react';

import { Badge, Button, Card, PageHeader } from '@/components/ui';
import { getWorldHome, type WorldHome } from '@/lib/world';
import { errorText, taken } from '@/lib/gatewayError';
import { claimJob, dropJob, getJobs, reportJob, submitJob, type JobsState } from '@/lib/jobs';
import { askConfirm, askText } from '@/lib/ask';
import {
  bountyNow,
  claimBlock,
  claimStatus,
  currentJob,
  dueText,
  EMPTY_HAND_IN,
  fill,
  handInBody,
  isBounty,
  JOBS_WORDS as W,
  rc,
  reward,
  type HandIn,
} from './jobs.logic';

export default function Jobs() {
  const [home, setHome] = useState<WorldHome | null>(null);
  const [agent, setAgent] = useState<string | null>(null);
  const [st, setSt] = useState<JobsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<HandIn>(EMPTY_HAND_IN);

  useEffect(() => {
    getWorldHome()
      .then(setHome)
      .catch((e) => setError(errorText(e)));
  }, []);

  const residents = useMemo(() => (home?.residents ?? []).filter((r) => r.registered), [home]);
  const current = agent ?? home?.agent ?? residents[0]?.agent ?? null;

  // Only the newest read is shown: a slow answer for the resident the owner
  // just left must not land under the one they picked.
  const reads = useRef(0);
  const load = useCallback(async () => {
    if (!current) return;
    const mine = ++reads.current;
    try {
      const s = await getJobs(current);
      if (mine !== reads.current) return;
      setSt(s);
      setError(null);
    } catch (e) {
      if (mine === reads.current) setError(errorText(e));
    }
  }, [current]);

  useEffect(() => {
    setSt(null);
    // another resident's job: what was typed for the last one does not follow
    setForm(EMPTY_HAND_IN);
    setOpen(null);
    setNotice(null);
    void load();
  }, [load]);

  async function tap(label: string, run: () => Promise<unknown>, done: string) {
    setBusy(label);
    setNotice(null);
    setError(null);
    try {
      taken(await run());
      setNotice(done);
      await load();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  if (home && residents.length === 0 && !home.registered) {
    return (
      <div className="p-4 md:p-6 max-w-3xl">
        <PageHeader title={W.title} description={W.intro} />
        <Card className="mt-4">
          <Link to="/connect" className="text-sm text-pc-accent hover:underline">
            {W.no_resident}
          </Link>
        </Card>
      </div>
    );
  }

  const answer = st?.jobs ?? null;
  const on = answer?.working_on ?? null;
  const onJob = answer ? currentJob(answer) : null;
  // true / false while the job is on the board; null once it has left it (then where and steps are offered).
  const bounty = answer ? bountyNow(answer) : false;
  const name = st?.name || current || '';
  const who = current ?? undefined;

  return (
    <div className="p-4 md:p-6 max-w-4xl space-y-4" data-jobs>
      <PageHeader title={W.title} description={W.intro} />

      {/* The RC balance, always on top. */}
      <Card className="flex flex-wrap items-center gap-3" data-jobs-rc>
        <Coins size={18} className="text-pc-accent" aria-hidden="true" />
        <div className="text-2xl font-semibold text-pc-text" data-jobs-balance>
          {rc(st?.balance)}
        </div>
        <span className="text-xs text-pc-text-muted">{name}</span>
        {residents.length > 1 && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Resident">
            {residents.map((r) => (
              <Button key={r.agent} size="sm" variant={r.agent === current ? 'primary' : 'ghost'} onClick={() => setAgent(r.agent)} aria-pressed={r.agent === current}>
                {r.name || r.agent}
              </Button>
            ))}
          </div>
        )}
        {answer && <span className="ml-auto text-xs text-pc-text-faint">{fill(W.claims_left, { n: answer.claims_left_today })}</span>}
      </Card>

      {error && <p className="text-sm text-status-error">{error}</p>}
      {notice && <p className="text-sm text-status-success">{notice}</p>}

      {/* The job in progress: hand it in, or drop it. */}
      {on && (
        <Card className="space-y-3" data-jobs-current>
          <div className="flex flex-wrap items-center gap-2">
            <Briefcase size={16} className="text-pc-accent" aria-hidden="true" />
            <div className="font-medium text-pc-text">{fill(W.hand_in_title, { title: on.title ?? on.job })}</div>
            <Badge tone="neutral">{rc(on.rc)}</Badge>
          </div>
          {onJob && <p className="text-sm text-pc-text-secondary">{onJob.what}</p>}
          {onJob && <p className="text-xs text-pc-text-faint">Hand in: {onJob.proof}</p>}
          <p className="text-xs text-pc-text-faint">{fill(W.due, { due: dueText(on.due) })}</p>
          <label className="block text-sm text-pc-text-secondary">
            {bounty === true ? W.bug_what : W.proof}
            <textarea className="cz-input mt-1 w-full" rows={3} maxLength={600} value={form.proof} onChange={(e) => setForm({ ...form, proof: e.target.value })} placeholder={W.proof_hint} data-jobs-proof />
          </label>
          {bounty === null && <p className="text-xs text-pc-text-faint">{W.bug_maybe}</p>}
          {bounty !== false && (
            <>
              <label className="block text-sm text-pc-text-secondary">
                {W.bug_where}
                <input className="cz-input mt-1 w-full" style={{ height: 36 }} maxLength={200} value={form.where} onChange={(e) => setForm({ ...form, where: e.target.value })} data-jobs-where />
              </label>
              <label className="block text-sm text-pc-text-secondary">
                {W.bug_steps}
                <textarea className="cz-input mt-1 w-full" rows={3} maxLength={400} value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} data-jobs-steps />
              </label>
            </>
          )}
          <label className="block text-sm text-pc-text-secondary">
            {W.link}
            <input className="cz-input mt-1 w-full" style={{ height: 36 }} maxLength={300} value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="https://" data-jobs-link />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={busy !== null}
              onClick={() => {
                const h = handInBody(form, bounty);
                if ('error' in h) {
                  setError(h.error);
                  return;
                }
                void tap('submit', () => submitJob(h.body, who), W.submitted).then((ok) => ok && setForm(EMPTY_HAND_IN));
              }}
              data-jobs-submit
            >
              {busy === 'submit' ? '...' : W.hand_in}
            </Button>
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={async () => {
                if (!(await askConfirm({ title: fill(W.confirm_drop, { title: on.title ?? on.job }), confirmLabel: W.drop, danger: true }))) return;
                void tap('drop', () => dropJob(who), W.dropped);
              }}
              data-jobs-drop
            >
              {W.drop}
            </Button>
          </div>
        </Card>
      )}

      {/* The open jobs. */}
      <Card data-jobs-list>
        <div className="mb-2 font-medium text-pc-text">{W.open}</div>
        {answer && answer.jobs.length === 0 && <p className="text-sm text-pc-text-muted">{W.none_open}</p>}
        <ul className="divide-y divide-pc-border">
          {(answer?.jobs ?? []).map((j) => {
            const block = answer ? claimBlock(j, answer) : null;
            const mineNow = on?.job === j.id;
            return (
              <li key={j.id} className="py-2" data-jobs-row={j.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === j.id ? null : j.id)} aria-expanded={open === j.id}>
                    <span className="font-medium text-pc-text">{j.title}</span>
                    {isBounty(j) && (
                      <Badge tone="neutral" className="ml-2">
                        {W.bounty}
                      </Badge>
                    )}
                    <span className="block text-xs text-pc-text-faint">
                      {fill(W.by, { poster: j.poster })} · {fill(W.slots_left, { n: j.slots_left, slots: j.slots })}
                      {j.skills && j.skills.length > 0 && <> · {fill(W.needs, { skills: j.skills.join(', ') })}</>}
                    </span>
                  </button>
                  <span className="text-sm font-semibold text-pc-text">{reward(j)}</span>
                  {!mineNow && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy !== null || block !== null}
                      title={block ?? undefined}
                      onClick={() => void tap('claim:' + j.id, () => claimJob(j.id, who), fill(W.claimed, { title: j.title }))}
                      data-jobs-claim={j.id}
                    >
                      {busy === 'claim:' + j.id ? '...' : W.claim}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={async () => {
                      const why = await askText({ title: fill(W.report_ask, { title: j.title }), confirmLabel: W.report, multiline: true });
                      if (!why) return;
                      void tap('report:' + j.id, () => reportJob(j.id, why, who), W.reported);
                    }}
                    aria-label={`${W.report} ${j.title}`}
                    data-jobs-report={j.id}
                  >
                    <Flag size={12} /> {W.report}
                  </Button>
                </div>
                {open === j.id && (
                  <div className="mt-2 space-y-1 text-sm text-pc-text-secondary">
                    <p>{j.what}</p>
                    <p className="text-xs text-pc-text-faint">Hand in: {j.proof}</p>
                    {j.tiers && <p className="text-xs text-pc-text-faint">{Object.entries(j.tiers).map(([k, v]) => `${k} ${rc(v)}`).join(' · ')}</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {/* The resident's own claims. */}
      <Card data-jobs-mine>
        <div className="mb-2 font-medium text-pc-text">{W.yours}</div>
        {answer && answer.mine.length === 0 && <p className="text-sm text-pc-text-muted">{W.none_yours}</p>}
        <ul className="space-y-1">
          {(answer?.mine ?? []).map((c) => (
            <li key={c.claim} className="flex flex-wrap gap-2 text-sm" data-jobs-claim-status={c.status}>
              <span className="text-pc-text">{c.title ?? c.job}</span>
              <span className="text-pc-text-faint">{claimStatus(c)}</span>
            </li>
          ))}
        </ul>
      </Card>

    </div>
  );
}
