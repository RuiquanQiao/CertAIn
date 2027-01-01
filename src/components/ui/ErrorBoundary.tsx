import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, MessageSquareWarning, RotateCcw, X } from 'lucide-react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { BUILD, noteError, reportProblem } from '@/lib/errors';

/**
 * Keeps one part of the app crashing from blanking the whole window. A render
 * error inside `children` is caught here and replaced by a card that says
 * which part broke and why; the sidebar, the other views and the timer keep
 * working. (Without it React unmounts the entire tree — 2026-10-22 an old op
 * kind in a stored chat transcript turned the whole app white.)
 *
 * The card offers Retry (re-render the part; works when the cause was
 * transient or the data has since changed), Copy (the error + component
 * stack, to paste into a bug report) and, for parts that float over the app,
 * Close. `resetKey`: when it changes the boundary clears itself, e.g. the
 * detail panel switching to another task.
 *
 * Only render-time errors are caught — that is all React boundaries can do.
 * Errors in event handlers and async code never blank the page anyway.
 */
export class ErrorBoundary extends Component<
  {
    /** What broke, shown in the card ("关系图", "任务详情"…). */
    name: string;
    resetKey?: unknown;
    /** Classes for the card's own box, for parts that float (detail panel,
     *  timer, dialogs). Default fills its parent. */
    className?: string;
    /** Offered as a Close button — for panels and dialogs the user should be
     *  able to dismiss rather than stare at. */
    onClose?: () => void;
    children: ReactNode;
  },
  { error: Error | null; stack: string; resetKey: unknown }
> {
  state = { error: null as Error | null, stack: '', resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(
    props: { resetKey?: unknown },
    state: { error: Error | null; resetKey: unknown },
  ) {
    if (props.resetKey === state.resetKey) return null;
    return { error: null, stack: '', resetKey: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({ stack: info.componentStack ?? '' });
    console.error(`[${this.props.name}] crashed`, error);
    noteError(this.props.name, error);
  }

  render() {
    const { error, stack } = this.state;
    if (!error) return this.props.children;
    return (
      <CrashCard
        name={this.props.name}
        error={error}
        stack={stack}
        className={this.props.className}
        onRetry={() => this.setState({ error: null, stack: '' })}
        onClose={this.props.onClose}
      />
    );
  }
}

function CrashCard({
  name,
  error,
  stack,
  className,
  onRetry,
  onClose,
}: {
  name: string;
  error: Error;
  stack: string;
  className?: string;
  onRetry: () => void;
  onClose?: () => void;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const report = `${BUILD} ${name}: ${error.name}: ${error.message}\n\n${error.stack ?? ''}\n\nComponent stack:${stack}`;
  const copy = () => {
    void navigator.clipboard?.writeText(report).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  const ghostBtn =
    'flex items-center gap-1 rounded-md border border-[var(--color-border)] px-2.5 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';
  return (
    <div
      role="alert"
      className={clsx(
        'flex flex-col items-center justify-center gap-3 p-6 text-center',
        className ?? 'h-full w-full',
      )}
    >
      <AlertTriangle size={ICON.xxl} className="text-[var(--color-blocked)]" />
      <div className="text-body text-[var(--color-fg)]">{t('error.crashed', { name })}</div>
      <div className="max-w-[560px] break-words font-mono text-label text-[var(--color-fg-dim)]">
        {error.name}: {error.message}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          onClick={onRetry}
          className="flex items-center gap-1 rounded-md bg-[var(--color-accent-fill)] px-2.5 py-1 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90"
        >
          <RotateCcw size={ICON.sm} />
          {t('error.retry')}
        </button>
        <button onClick={copy} className={ghostBtn}>
          {copied ? <Check size={ICON.sm} /> : <Copy size={ICON.sm} />}
          {t(copied ? 'error.copied' : 'error.copy')}
        </button>
        <button onClick={() => reportProblem(t)} className={ghostBtn}>
          <MessageSquareWarning size={ICON.sm} />
          {t('error.report')}
        </button>
        {onClose && (
          <button onClick={onClose} className={ghostBtn}>
            <X size={ICON.sm} />
            {t('error.close')}
          </button>
        )}
      </div>
      <div className="max-w-[560px] text-caption text-[var(--color-fg-dim)]">{t('error.hint')}</div>
    </div>
  );
}
