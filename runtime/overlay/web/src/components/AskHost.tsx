import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui';
import { FOCUSABLE_SELECTOR_FORM, useFocusTrap } from '@/hooks/useFocusTrap';
import { t } from '@/lib/i18n';
import { askQueue } from '@/lib/ask';
import { canConfirm, cancelled, confirmed, type Pending } from '@/lib/ask.logic';

/**
 * The dashboard's own dialog for askConfirm / askText / tell (lib/ask.ts), in
 * place of the browser's confirm / prompt / alert, which the phone's WebView
 * does not show. Mounted once at the app's root (patch 0045); shows the
 * first question waiting. Esc, Cancel or a tap outside cancels; Enter (or
 * Ctrl+Enter in a several-line box) confirms. Buttons are 44 px tall on a
 * touch screen and stack full width on a narrow one.
 */
export function AskHost() {
  const pending = useSyncExternalStore(askQueue.subscribe, askQueue.current, askQueue.current);
  useEffect(() => () => askQueue.clear(), []);
  if (!pending) return null;
  // Keyed by the question, so each one starts with its own text and focus.
  return <AskDialog key={pending.id} pending={pending} />;
}

function AskDialog({ pending }: { pending: Pending }) {
  const { id, request } = pending;
  const isText = request.kind === 'text';
  const [text, setText] = useState(isText ? request.initial ?? '' : '');
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const cancel = () => askQueue.answer(id, cancelled(request));
  const ok = () => {
    if (!canConfirm(request, text)) return;
    askQueue.answer(id, confirmed(request, text));
  };
  useFocusTrap(panelRef, { onClose: cancel, focusableSelector: FOCUSABLE_SELECTOR_FORM, preventDefaultOnEscape: true });

  // Focus: the text box; else Cancel on a destructive question; else the confirm button.
  useEffect(() => {
    if (isText) {
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    const pick = request.danger && request.cancelLabel !== '' ? '[data-ask-cancel]' : '[data-ask-ok]';
    panelRef.current?.querySelector<HTMLButtonElement>(pick)?.focus();
  }, [isText, request.danger, request.cancelLabel]);

  const showCancel = request.cancelLabel !== '';
  const big = 'min-h-11 sm:min-h-9 w-full sm:w-auto';
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={request.body ? bodyId : undefined}
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-3 sm:p-0"
      onClick={cancel}
      data-ask-dialog={request.kind}
    >
      <div className="absolute inset-0 bg-pc-base/70 backdrop-blur-sm" />
      <div
        ref={panelRef}
        className="relative w-full max-w-sm sm:mx-4 rounded-[var(--radius-xl)] border border-pc-border bg-pc-base shadow-[var(--pc-shadow-md)] animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ok();
          }}
        >
          <div className="px-5 pt-5 pb-4 flex flex-col gap-2">
            <h2 id={titleId} className="text-sm font-semibold text-pc-text break-words">
              {request.title}
            </h2>
            {request.body && (
              <p id={bodyId} className="text-xs leading-relaxed text-pc-text-muted whitespace-pre-line break-words">
                {request.body}
              </p>
            )}
            {request.kind === 'text' &&
              (request.multiline ? (
                <textarea
                  ref={inputRef}
                  value={text}
                  rows={3}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      ok();
                    }
                  }}
                  placeholder={request.placeholder}
                  aria-labelledby={titleId}
                  className="input-electric w-full px-3 py-2 text-sm"
                  data-ask-input
                />
              ) : (
                <input
                  ref={inputRef}
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={request.placeholder}
                  aria-labelledby={titleId}
                  className="input-electric w-full px-3 py-2 text-sm"
                  enterKeyHint="done"
                  data-ask-input
                />
              ))}
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 border-t border-pc-border">
            {showCancel && (
              <Button type="button" variant="ghost" className={big} onClick={cancel} data-ask-cancel>
                {request.cancelLabel ?? t('common.cancel')}
              </Button>
            )}
            <Button
              type="submit"
              variant={request.danger ? 'danger' : 'primary'}
              className={big}
              disabled={!canConfirm(request, text)}
              data-ask-ok
            >
              {request.confirmLabel ?? t('common.confirm')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default AskHost;
