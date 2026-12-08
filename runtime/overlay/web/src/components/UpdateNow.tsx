// Update now: the button beside "View release" in the upgrade dialog (run by
// the gateway on Windows, by the app inside the Android app), the lines that
// say where the update is, and the plain line for an install that updates
// another way. The state lives in useUpdateNow (lib/update.ts); the words are
// the `update_now.*` strings.
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { t } from '@/lib/i18n';
import type { UpdateNow } from '@/lib/update';
import { STAGES, manualLineKey, percent, stageIndex, stageKey } from '@/lib/update.logic';

/** How to update where the button cannot (Linux, macOS, Termux, a zip copy): plain words; the dialog's View release is the link. */
export function UpdateManualLine({ u }: { u: UpdateNow }) {
  if (u.supported) return null;
  const line = manualLineKey(u.report);
  return <div className="text-xs text-pc-text-muted">{line.key ? t(line.key) : line.text}</div>;
}

/** The button, in the dialog's footer. */
export function UpdateNowButton({ u }: { u: UpdateNow }) {
  if (!u.offered) return null;
  const busy = u.starting || u.phase === 'working' || u.phase === 'restarting' || u.phase === 'back';
  if (busy) return null;
  return (
    <Button variant="primary" onClick={u.start}>
      {u.phase === 'failed' || u.phase === 'timeout' ? t('update_now.try_again') : t('update_now.button')}
    </Button>
  );
}

/** Where the update is, in the dialog's body. Nothing until the button is pressed. */
export function UpdateNowProgress({ u }: { u: UpdateNow }) {
  if (!u.offered && u.phase === 'idle' && !u.starting) return null;

  if (u.phase === 'idle' && !u.starting) {
    return <div className="text-xs text-pc-text-muted">{t(u.via === 'app' ? 'update_now.note_app' : 'update_now.note')}</div>;
  }

  if (u.phase === 'failed') {
    const err = u.error ?? { key: 'update_now.err_other', detail: '' };
    return (
      <div className="text-xs text-pc-text-muted rounded-[var(--radius-md)] border border-pc-border bg-pc-surface px-3 py-2" role="alert">
        <div className="text-pc-text font-medium">{t('update_now.failed')}</div>
        <div className="mt-1">{t(err.key)}</div>
        {err.detail && (
          <details className="mt-1">
            <summary className="cursor-pointer">{t('update_now.details')}</summary>
            <div className="mt-1 font-mono break-words">{err.detail}</div>
          </details>
        )}
      </div>
    );
  }

  if (u.phase === 'back') {
    return (
      <div className="text-xs text-pc-text flex items-center gap-2" role="status">
        <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--pc-accent)' }} />
        {t('update_now.back').replace('{version}', u.target ? `v${u.target.replace(/^v/, '')}` : '')}
      </div>
    );
  }

  if (u.phase === 'timeout') {
    return (
      <div className="text-xs text-pc-text-muted" role="alert">
        {t(u.via === 'app' ? 'update_now.timeout_app' : 'update_now.timeout')}
      </div>
    );
  }

  // Working or restarting: the steps, the current one spinning.
  const stage = u.phase === 'restarting' ? 'restarting' : (u.report?.stage ?? '');
  const cur = u.starting ? 1 : Math.max(1, stageIndex(stage));
  const pct = stage === 'download' && u.report ? percent(u.report.done, u.report.total) : null;
  return (
    <div className="flex flex-col gap-2" role="status" aria-live="polite">
      <ol className="text-xs flex flex-col gap-1.5">
        {STAGES.map((s, i) => {
          const n = i + 1;
          const done = cur > n;
          const active = cur === n;
          return (
            <li key={s} className="flex items-center gap-2">
              {done ? (
                <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--pc-accent)' }} />
              ) : (
                <Loader2
                  className={`h-3.5 w-3.5 shrink-0 ${active ? 'animate-spin text-pc-text' : 'text-pc-text-muted opacity-30'}`}
                  aria-hidden="true"
                />
              )}
              <span className={done || active ? 'text-pc-text' : 'text-pc-text-muted'}>
                {t(stageKey(s, u.via))}
                {active && pct != null && <span className="text-pc-text-muted"> {pct}%</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {u.phase === 'restarting' && (
        <div className="text-[11px] text-pc-text-muted flex items-center gap-1.5">
          <Loader2 className="h-3 w-3 animate-spin" />
          {t('update_now.waiting')}
        </div>
      )}
    </div>
  );
}
