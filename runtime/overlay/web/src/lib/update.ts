// Update now (Windows): `/api/update` (api_update.rs) and the hook the upgrade
// dialog uses. The hook lives as long as the dialog's owner (the sidebar), so
// closing the dialog does not stop the wait for Caelza to come back.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getStatus } from './api';
import {
  POLL_MS,
  RELOAD_AFTER_MS,
  RESTART_POLL_MS,
  OLD_BACK_POLLS,
  OLD_VERSION_BACK,
  RESTART_TIMEOUT_MS,
  isBack,
  isOldVersion,
  offerButton,
  phaseAfterPoll,
  plainError,
  rawError,
  type Phase,
  type UpdateReport,
} from './update.logic';

export function getUpdate(): Promise<UpdateReport> {
  return apiFetch<UpdateReport>('/api/update');
}

export function startUpdate(version: string | null): Promise<UpdateReport> {
  return apiFetch<UpdateReport>('/api/update', {
    method: 'POST',
    body: JSON.stringify(version ? { version } : {}),
  });
}

export interface UpdateNow {
  report: UpdateReport | null;
  phase: Phase;
  /** The POST is on its way (before the first stage). */
  starting: boolean;
  /** The `update_now.*` key and the gateway's words, when it failed. */
  error: { key: string; detail: string } | null;
  /** Whether the dialog shows the button. */
  offered: boolean;
  /** Whether this install updates through the button (hides upstream's in-place upgrade). */
  supported: boolean;
  target: string | null;
  start: () => void;
}

export function useUpdateNow(open: boolean, latest: string | null | undefined, isNewer: boolean): UpdateNow {
  const [report, setReport] = useState<UpdateReport | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<{ key: string; detail: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const baseline = useRef<string>('');
  const target = useRef<string | null>(null);

  // What this install can do, each time the dialog opens (and re-attach to a running job).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    getUpdate()
      .then((r) => {
        if (!alive) return;
        setReport(r);
        if (r.running && phase === 'idle') {
          baseline.current = r.current_version;
          target.current = r.target_version ?? null;
          setPhase(r.stage === 'restarting' ? 'restarting' : 'working');
        }
      })
      .catch(() => {
        /* an older gateway without /api/update: no button */
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The job's stages.
  useEffect(() => {
    if (phase !== 'working') return;
    let alive = true;
    const tick = async () => {
      let r: UpdateReport | null = null;
      let failed = false;
      try {
        r = await getUpdate();
      } catch {
        failed = true;
      }
      if (!alive) return;
      if (r) {
        setReport(r);
        if (r.target_version) target.current = r.target_version;
        if (r.error) setError(plainError(r.error));
      }
      setPhase((p) => phaseAfterPoll(p, r, failed));
    };
    const id = window.setInterval(() => void tick(), POLL_MS);
    void tick();
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [phase]);

  // Caelza closed for the installer: wait for the new version, then reload.
  useEffect(() => {
    if (phase !== 'restarting') return;
    let alive = true;
    const deadline = Date.now() + RESTART_TIMEOUT_MS;
    // Caelza was seen closed, and how many answers in a row the old version has given since.
    let closed = false;
    let old = 0;
    const tick = async () => {
      try {
        const s = await getStatus();
        if (!alive) return;
        if (isBack(s.version, baseline.current, target.current)) {
          alive = false;
          setPhase('back');
          window.setTimeout(() => window.location.reload(), RELOAD_AFTER_MS);
          return;
        }
        // The installer failed and the helper started the old Caelza again: say so now, not after the long wait.
        old = closed && isOldVersion(s.version, baseline.current, target.current) ? old + 1 : 0;
        if (old >= OLD_BACK_POLLS) {
          alive = false;
          setError(plainError(OLD_VERSION_BACK));
          setPhase('failed');
          return;
        }
      } catch {
        /* Caelza is down while the installer runs: keep waiting */
        closed = true;
        old = 0;
      }
      if (alive && Date.now() > deadline) {
        alive = false;
        setPhase('timeout');
      }
    };
    const id = window.setInterval(() => void tick(), RESTART_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [phase]);

  // The job's stages are polled only once the POST has started it, so an
  // earlier run's error is never read as this one's.
  const start = useCallback(() => {
    setError(null);
    setStarting(true);
    setPhase('idle');
    baseline.current = report?.current_version ?? '';
    target.current = latest ?? null;
    startUpdate(latest ?? null)
      .then((r) => {
        setReport(r);
        setPhase('working');
      })
      .catch((e) => {
        setError(plainError(rawError(e)));
        setPhase('failed');
      })
      .finally(() => setStarting(false));
  }, [latest, report]);

  return {
    report,
    phase,
    starting,
    error,
    offered: offerButton(report, isNewer),
    supported: report?.supported === true,
    target: target.current ?? latest ?? null,
    start,
  };
}
