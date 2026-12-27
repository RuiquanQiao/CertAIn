import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import { apiProvider } from '@/lib/ai';
import {
  canUseClaude, checkClaude, CLAUDE_EFFORTS, CLAUDE_MODELS, claudeEffort, claudeModel, claudeState, claudeUsage,
  setAiSource, setClaudeEffort, setClaudeModel, useAiSource,
} from '@/lib/ai/source';
import { Popover } from '@/components/ui/Popover';
import { useDateFmt, useT } from '@/lib/i18n';
import { format, isSameDay } from 'date-fns';

const NAMES: Record<string, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };

/** Which AI answers, which model, how hard it thinks, and what is left of the
 *  plan: one button in the composer. */
export function ModelMenu() {
  const t = useT();
  const { locale } = useDateFmt();
  const source = useAiSource();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    void checkClaude();
    const el = list.current;
    requestAnimationFrame(() => el?.querySelector<HTMLElement>('[aria-checked=true]')?.focus());
  }, [open]);

  const model = claudeModel();
  const effort = claudeEffort();
  const ready = claudeState() === 'ready' || claudeState() === 'unknown';
  const label = source === 'claude' ? (model ? NAMES[model] ?? model : 'Claude') : apiProvider.isAvailable() ? apiProvider.describe() : 'API';

  const row = (key: string, text: string, on: boolean, pick: () => void, note?: string, off?: boolean) => (
    <button
      key={key}
      role="menuitemradio"
      aria-checked={on}
      disabled={off}
      onClick={() => {
        pick();
        setOpen(false);
        btn.current?.focus();
      }}
      className="flex w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-body outline-none hover:bg-[var(--color-bg-hover)] focus-visible:bg-[var(--color-bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span className="shrink-0">{text}</span>
      <span className="min-w-0 flex-1 truncate text-right text-label text-[var(--color-fg-dim)]">{note}</span>
      <Check size={14} className={clsx('shrink-0 text-[var(--color-accent)]', !on && 'invisible')} />
    </button>
  );
  const head = (text: string, note?: string) => (
    <div className="flex items-baseline justify-between gap-3 px-2.5 pb-1 pt-1.5 text-label text-[var(--color-fg-dim)]">
      <span className="font-medium">{text}</span>
      {note && <span className="truncate">{note}</span>}
    </div>
  );
  const usage = claudeUsage();

  return (
    <>
      <button
        ref={btn}
        type="button"
        data-model-menu
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'flex h-8 min-w-0 items-center gap-1 rounded-lg px-2 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          open && 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]',
        )}
      >
        <span className="truncate">{label}</span>
        {source === 'claude' && effort && <span className="shrink-0 opacity-70">{t(`chat.effort.${effort}`)}</span>}
        <ChevronDown size={13} className="shrink-0 opacity-70" />
      </button>
      {open && (
        <Popover anchor={btn.current} side="top" align="end" onClose={() => setOpen(false)} className="w-72 p-1.5" role="menu">
          <div
            ref={list}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              e.preventDefault();
              const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];
              const i = all.indexOf(document.activeElement as HTMLElement);
              all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
            }}
          >
            {canUseClaude() && (
              <>
                {head('Claude Code', ready ? undefined : t(`ai.claude.${claudeState()}`))}
                {CLAUDE_MODELS.map((m) =>
                  row(m || 'default', m ? NAMES[m]! : t('ai.model.default'), source === 'claude' && model === m, () => {
                    setClaudeModel(m);
                    setAiSource('claude');
                  }, undefined, !ready),
                )}
                <div className="my-1.5 h-px bg-[var(--color-border)]" />
              </>
            )}
            {head('API')}
            {row('api', apiProvider.isAvailable() ? apiProvider.describe() : t('ai.api.none'), source === 'api', () => setAiSource('api'), undefined, !apiProvider.isAvailable())}
            {source === 'claude' && ready && (
              <>
                <div className="my-1.5 h-px bg-[var(--color-border)]" />
                {head(t('chat.effort'))}
                <div role="group" aria-label={t('chat.effort')} className="grid grid-cols-3 gap-1 px-1.5 pb-1.5">
                  {CLAUDE_EFFORTS.map((e) => (
                    <button
                      key={e || 'default'}
                      aria-pressed={effort === e}
                      onClick={() => setClaudeEffort(e)}
                      className={clsx(
                        'h-7 truncate rounded-md px-1 text-label transition-colors',
                        effort === e
                          ? 'bg-[var(--color-accent)]/15 font-medium text-[var(--color-accent)]'
                          : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                      )}
                    >
                      {t(`chat.effort.${e || 'default'}`)}
                    </button>
                  ))}
                </div>
              </>
            )}
            {source === 'claude' && usage.length > 0 && (
              <>
                <div className="my-1.5 h-px bg-[var(--color-border)]" />
                {head(t('chat.usage'))}
                {usage.map((w) => {
                  const name = t(`chat.usage.${w.id}`);
                  const pct = Math.round(w.used * 100);
                  return (
                    <div key={w.id} className="px-2.5 pb-2 pt-0.5 text-label">
                      <div className="flex justify-between gap-2">
                        <span>{name === `chat.usage.${w.id}` ? w.id : name}</span>
                        <span className="tabular-nums text-[var(--color-fg-dim)]">{t('chat.usage.used', { p: pct })}</span>
                      </div>
                      <div className="my-1 h-1 overflow-hidden rounded-full bg-[var(--color-bg-hover)]">
                        <div className={clsx('h-full rounded-full', pct >= 90 ? 'bg-[var(--color-blocked)]' : 'bg-[var(--color-accent)]')} style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      {w.resetsAt && (
                        <div className="text-caption tabular-nums text-[var(--color-fg-dim)]">
                          {t('chat.usage.resets', { d: format(w.resetsAt, isSameDay(w.resetsAt, Date.now()) ? 'HH:mm' : t('chat.fmt.dayTime'), { locale }) })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
