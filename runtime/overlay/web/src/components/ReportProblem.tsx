// "Report a problem": the top bar's life-ring button and the dialog it opens
// (also opened from the settings dialog's Help tab and the chat's footer link
// through openReportProblem()). The form says exactly what leaves the device,
// diagnostics are opt-in and shown before sending, the ticket id is shown on
// success, and when sending fails the same report is offered as an email (or
// copied, with the contact page, when no support address is set).
//
// The dialog is drawn on the page itself (a portal to <body>), not inside the
// top bar that holds its button: the bar is its own layer, so a "whole screen"
// box inside it was measured against the bar and came out squeezed under it,
// with the bar's buttons on top. On a phone it is a full-height sheet; from a
// tablet up it is the centred box it was. Android's Back closes it first
// (lib/backClose.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LifeBuoy, X, Check, Copy, Mail } from 'lucide-react';
import { t } from '@/lib/i18n';
import { Button } from '@/components/ui';
import { getSupportInfo, OPEN_EVENT, recentErrors, sendTicket, type SupportInfo } from '@/lib/support';
import { useBackCloses } from '@/lib/backClose';
import {
  CATEGORIES,
  MAX_DETAILS,
  MAX_SUMMARY,
  buildDiagnostics,
  buildTicket,
  endpointHost,
  formProblems,
  mailtoFor,
  platformLine,
  reportText,
  type Category,
  type Diagnostics,
  type Ticket,
} from '@/lib/support.logic';

// Above the top bar and the menu (z-50) and level with the dashboard's own dialogs. On a phone
// the box fills the screen edge to edge (100dvh: the keyboard and the browser bar do not hide
// its Send button); from `sm` up it is centred with a margin.
const REPORT_BACKDROP = 'fixed inset-0 z-[100] flex items-stretch justify-center sm:items-center';
const REPORT_PANEL =
  'relative flex flex-col w-full h-[100dvh] max-h-[100dvh] bg-pc-base animate-fade-in '
  + 'sm:h-auto sm:max-h-[90vh] sm:max-w-lg sm:mx-4 sm:rounded-[var(--radius-xl)] sm:border sm:border-pc-border sm:shadow-[var(--pc-shadow-md)]';

type Phase = { kind: 'form' } | { kind: 'sending' } | { kind: 'sent'; ticket: string } | { kind: 'failed'; reason: string; ticket: Ticket };

export function ReportProblemButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);
  return (
    <>
      <Button
        variant="ghost"
        onClick={() => setOpen(true)}
        className="h-9 w-9 border-transparent px-0"
        aria-label={t('support.open')}
        title={t('support.open')}
      >
        <LifeBuoy className="h-[20px] w-[20px] shrink-0" />
      </Button>
      {open && typeof document !== 'undefined'
        ? createPortal(<ReportProblemDialog onClose={() => setOpen(false)} />, document.body)
        : null}
    </>
  );
}

export function ReportProblemDialog({ onClose }: { onClose: () => void }) {
  const [category, setCategory] = useState<Category>('bug');
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [includeDiagnostics, setIncludeDiagnostics] = useState(false);
  const [info, setInfo] = useState<SupportInfo | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [showDiag, setShowDiag] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [copied, setCopied] = useState(false);
  const [touched, setTouched] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useBackCloses(true, onClose);

  useEffect(() => {
    getSupportInfo().then(setInfo).catch(() => setInfo(null));
  }, []);

  // Diagnostics are read only once the owner ticks the box.
  useEffect(() => {
    if (!includeDiagnostics || diagnostics) return;
    let live = true;
    recentErrors().then((events) => {
      if (!live) return;
      setDiagnostics(buildDiagnostics({
        version: info?.version ?? 'unknown',
        os: info?.os ?? 'unknown',
        arch: info?.arch,
        browser: navigator.userAgent,
        page: window.location.pathname,
      }, events));
    });
    return () => { live = false; };
  }, [includeDiagnostics, diagnostics, info]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLElement>('select, input, textarea')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const form = { category, summary, details, contactEmail, includeDiagnostics };
  const problems = formProblems(form);
  const facts = useMemo(() => ({
    version: info?.version ?? 'unknown',
    platform: platformLine(info?.os ?? '', info?.arch ?? '', navigator.userAgent),
  }), [info]);

  const send = useCallback(async () => {
    setTouched(true);
    if (problems.length) return;
    const ticket = buildTicket(form, facts, diagnostics ?? undefined);
    setPhase({ kind: 'sending' });
    try {
      setPhase({ kind: 'sent', ticket: await sendTicket(ticket) });
    } catch (e) {
      setPhase({ kind: 'failed', reason: e instanceof Error ? e.message : String(e), ticket });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problems.length, category, summary, details, contactEmail, includeDiagnostics, diagnostics, facts]);

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
  };

  const host = info ? endpointHost(info.endpoint) : '';

  return (
    <div role="dialog" aria-modal="true" aria-label={t('support.title')} className={REPORT_BACKDROP} onClick={onClose} data-report-problem>
      <div className="absolute inset-0 bg-pc-base/70 backdrop-blur-sm" />
      <div
        ref={panelRef}
        className={REPORT_PANEL}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-pc-border">
          <div className="flex items-center gap-2.5">
            <LifeBuoy size={18} className="text-pc-accent-light" />
            <h2 className="text-sm font-semibold text-pc-text">{t('support.title')}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="h-11 w-11 -mr-2 rounded-[var(--radius-md)] flex items-center justify-center text-pc-text-muted hover:bg-[var(--pc-hover)] hover:text-pc-text">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 px-6 py-4 overflow-y-auto text-sm space-y-3">
          {phase.kind === 'sent' ? (
            <div className="space-y-3" data-support-sent>
              <p className="flex items-center gap-2 text-pc-text"><Check size={16} className="text-status-success" />{t('support.sent')}</p>
              <p className="text-2xl font-mono font-semibold tracking-wider text-pc-text" data-ticket>{phase.ticket}</p>
              <p className="text-pc-text-secondary">{contactEmail.trim() ? t('support.sent_reply') : t('support.sent_no_reply')}</p>
              <Button variant="ghost" onClick={() => copy(phase.ticket)}><Copy size={14} />{copied ? t('support.copied') : t('support.copy_id')}</Button>
            </div>
          ) : phase.kind === 'failed' ? (
            <div className="space-y-3" data-support-failed>
              <p className="text-status-error">{t('support.failed').replace('{reason}', phase.reason)}</p>
              {info?.email ? (
                <a className="inline-flex items-center gap-2 underline text-pc-accent-light" href={mailtoFor(phase.ticket, info.email)}>
                  <Mail size={14} />{t('support.email_us').replace('{email}', info.email)}
                </a>
              ) : (
                <p className="text-pc-text-secondary">
                  {t('support.no_email')}{' '}
                  <a className="underline text-pc-accent-light" href={info?.contact_page ?? 'https://www.enlightenedrepublic.tech/#start'} target="_blank" rel="noreferrer">{t('support.contact_page')}</a>
                </p>
              )}
              <Button variant="ghost" onClick={() => copy(reportText(phase.ticket))}><Copy size={14} />{copied ? t('support.copied') : t('support.copy_report')}</Button>
              <div><Button variant="ghost" onClick={() => setPhase({ kind: 'form' })}>{t('support.try_again')}</Button></div>
            </div>
          ) : (
            <>
              <p className="text-pc-text-secondary">{t('support.intro')}</p>
              <label className="block">
                <span className="text-xs text-pc-text-secondary">{t('support.category')}</span>
                <select className="cz-input w-full" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{t(`support.category_${c}`)}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-pc-text-secondary">{t('support.summary')} ({[...summary].length}/{MAX_SUMMARY})</span>
                <input className="cz-input w-full" value={summary} maxLength={MAX_SUMMARY} onChange={(e) => setSummary(e.target.value)} placeholder={t('support.summary_hint')} />
              </label>
              <label className="block">
                <span className="text-xs text-pc-text-secondary">{t('support.details')} ({[...details].length}/{MAX_DETAILS})</span>
                <textarea className="cz-input w-full min-h-[120px]" value={details} maxLength={MAX_DETAILS} onChange={(e) => setDetails(e.target.value)} placeholder={t('support.details_hint')} />
              </label>
              <label className="block">
                <span className="text-xs text-pc-text-secondary">{t('support.contact')}</span>
                <input className="cz-input w-full" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder={t('support.contact_hint')} />
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={includeDiagnostics} onChange={(e) => setIncludeDiagnostics(e.target.checked)} />
                <span>
                  <span className="text-pc-text">{t('support.diagnostics')}</span>
                  <span className="block text-xs text-pc-text-secondary">{t('support.diagnostics_help')}</span>
                </span>
              </label>
              {includeDiagnostics && (
                <div>
                  <button type="button" className="text-xs underline text-pc-accent-light" onClick={() => setShowDiag(!showDiag)}>
                    {showDiag ? t('support.hide_diagnostics') : t('support.show_diagnostics')}
                  </button>
                  {showDiag && (
                    <pre className="mt-2 max-h-48 overflow-auto rounded-[var(--radius-md)] border border-pc-border p-2 text-[11px] font-mono whitespace-pre-wrap" data-diagnostics>
                      {diagnostics ? JSON.stringify(diagnostics, null, 2) : t('support.reading')}
                    </pre>
                  )}
                </div>
              )}
              <p className="text-xs text-pc-text-secondary" data-what-is-sent>
                {t('support.what_is_sent').replace('{host}', host || t('support.the_desk'))}
              </p>
              {touched && problems.length > 0 && (
                <ul className="text-xs text-status-error list-disc pl-5">{problems.map((p) => <li key={p}>{t(p)}</li>)}</ul>
              )}
            </>
          )}
        </div>

        {(phase.kind === 'form' || phase.kind === 'sending') && (
          <div className="flex-shrink-0 flex justify-end gap-2 px-6 py-3 border-t border-pc-border">
            <Button variant="ghost" onClick={onClose}>{t('support.cancel')}</Button>
            <Button variant="primary" onClick={send} disabled={phase.kind === 'sending' || (includeDiagnostics && !diagnostics)}>
              {phase.kind === 'sending' ? t('support.sending') : t('support.send')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
