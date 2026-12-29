import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import { Modal } from './Modal';
import { ICON } from '@/lib/iconSize';

/**
 * In-app replacement for `window.confirm`.
 *
 * The native box is a Windows system dialog: OS chrome, system font, it steals
 * the whole window, and it renders the message as one unstyled blob — nothing
 * about it belongs to this app. `useConfirm()` returns a function with the same
 * shape (`await confirm(...) -> boolean`) so call sites stay one-liners, but the
 * question is drawn with the app's own <Modal>.
 *
 * Beyond looks it can do things `window.confirm` can't: a title distinct from
 * the body, an optional detail block (the exact rows about to be deleted), a
 * danger styling for destructive answers, and custom button labels.
 *
 * Resolution rules: confirm → true; cancel / Esc / backdrop-click → false. A
 * second call while one is open resolves the first as false, so no promise is
 * ever left hanging.
 */
export interface ConfirmOptions {
  /** Headline. Defaults to a neutral "Confirm" / 确认. */
  title?: string;
  /** The question itself. Newlines are preserved. */
  message: string;
  /** Secondary, smaller text — e.g. the record about to be deleted. */
  detail?: string;
  /** Label for the affirmative button. Defaults to OK / 确定. */
  confirmLabel?: string;
  /** Label for the negative button. Defaults to Cancel / 取消. */
  cancelLabel?: string;
  /** Paints the affirmative button red and shows a warning glyph. Use for
   *  anything that destroys data. */
  danger?: boolean;
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/**
 * Ask the user a yes/no question in the app's own dialog.
 *
 *     const confirm = useConfirm();
 *     if (!(await confirm({ message: t('…'), danger: true }))) return;
 */
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return ctx;
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [pending, setPending] = useState<ConfirmOptions | null>(null);
  // The resolver of the currently open question. Kept in a ref so settling it
  // never depends on a re-render having happened first.
  const resolveRef = useRef<((v: boolean) => void) | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  const settle = useCallback((value: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setPending(null);
    resolve?.(value);
  }, []);

  const confirm = useCallback<ConfirmFn>(
    (opts) => {
      // A previously open question can't stay pending — answer it "no".
      resolveRef.current?.(false);
      resolveRef.current = null;
      setPending(opts);
      return new Promise<boolean>((resolve) => {
        resolveRef.current = resolve;
      });
    },
    [],
  );

  // Enter answers yes, so the keyboard path is as short as the native box's.
  // (Escape is already handled by <Modal>, which routes through onClose.)
  useEffect(() => {
    if (!pending) return;
    confirmBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // The Enter that made the question appear is still on its way up here
      // (already used, so default-prevented); it must not answer it too.
      if (e.key === 'Enter' && !e.defaultPrevented) {
        e.preventDefault();
        settle(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pending, settle]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={pending !== null}
        title={pending?.title ?? t(pending?.danger ? 'confirm.deleteTitle' : 'confirm.title')}
        onClose={() => settle(false)}
        widthClass="w-[420px]"
      >
        {pending && (
          <div className="flex flex-col gap-3 px-5 py-4">
            <div className="flex gap-3">
              {pending.danger && (
                <AlertTriangle
                  size={ICON.xl}
                  className="mt-0.5 shrink-0 text-[var(--color-blocked)]"
                />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="text-body whitespace-pre-line">{pending.message}</div>
                {pending.detail && (
                  <div className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-label text-[var(--color-fg-dim)] whitespace-pre-line break-words">
                    {pending.detail}
                  </div>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => settle(false)}
                className="rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              >
                {pending.cancelLabel ?? t('common.cancel')}
              </button>
              <button
                ref={confirmBtnRef}
                onClick={() => settle(true)}
                className={clsx(
                  'rounded-md px-3 py-1.5 text-label font-medium text-white transition-opacity hover:opacity-90',
                  'outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-bg-elev)]',
                  pending.danger
                    ? 'bg-[var(--color-blocked)] focus-visible:ring-[var(--color-blocked)]'
                    : 'bg-[var(--color-accent)] focus-visible:ring-[var(--color-accent)]',
                )}
              >
                {pending.confirmLabel ?? t('common.confirm')}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </ConfirmContext.Provider>
  );
}
