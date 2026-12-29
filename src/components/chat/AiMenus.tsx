import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Cloud, SquareTerminal } from 'lucide-react';
import clsx from 'clsx';
import { apiEffort, apiPick, providers, shortName } from '@/lib/ai/api';
import { loadClaudeModels } from '@/lib/ai/claudeCode';
import { canUseClaude, claudeEffort, claudeModel, claudeState, useAiSource } from '@/lib/ai/source';
import { onOpenSettings } from '@/lib/openSettings';
import { ModelSettings, RUN_NAMES, RunModes } from '@/components/AiConfig';
import { Popover } from '@/components/ui/Popover';
import { useT } from '@/lib/i18n';

/**
 * The composer's bar is one line at any width. What does not fit steps back in
 * order of how little it is missed: the arrows (1), the effort (2, it is in the
 * menu and the tip), then "Code" (3), then the run button
 * keeps only its icon (4). `data-fit` on the bar says how far.
 */
function useBarFit(ref: React.RefObject<HTMLElement | null>) {
  const fit = useCallback(() => {
    const bar = ref.current?.closest<HTMLElement>('[data-composer-bar]');
    if (!bar) return;
    const cut = () => bar.scrollWidth > bar.clientWidth || [...bar.querySelectorAll<HTMLElement>('[data-ai-menu] .truncate')].some((e) => e.scrollWidth > e.clientWidth);
    for (let n = 0; n <= 4; n++) {
      bar.dataset.fit = String(n);
      if (!cut()) return;
    }
    // A name too long for any of these is cut in any case; the rest need not go for it.
    bar.dataset.fit = '2';
    if ((bar.querySelector('[data-ai-menu=model] .truncate')?.clientWidth ?? 0) < 80) bar.dataset.fit = '4';
  }, [ref]);
  useLayoutEffect(fit); // the words may have changed
  useEffect(() => {
    const bar = ref.current?.closest<HTMLElement>('[data-composer-bar]');
    if (!bar) return;
    const seen = new ResizeObserver(fit);
    seen.observe(bar);
    document.fonts?.addEventListener('loadingdone', fit);
    return () => {
      seen.disconnect();
      document.fonts?.removeEventListener('loadingdone', fit);
    };
  }, [fit, ref]);
}

/** The composer's two buttons for the AI: what runs, and with which model. */
export function AiMenus() {
  const t = useT();
  const source = useAiSource();
  const claude = source === 'claude';
  const picked = claude ? null : apiPick();
  const model = claude
    ? claudeModel()?.name ?? 'Claude'
    : picked ? shortName(picked) : t(providers().length ? 'ai.model.choose' : 'ai.provider.addShort');
  const ready = claude && claudeState() === 'ready';
  useEffect(() => {
    if (ready) void loadClaudeModels();
  }, [ready]);
  const effort = claude ? claudeEffort() : apiEffort();
  const known = t(`chat.effort.${effort}`);
  const level = effort && (effort === 'none' ? t('chat.effort.noneLong') : known === `chat.effort.${effort}` ? effort : known);
  const RunIcon = claude ? SquareTerminal : Cloud;
  const here = useRef<HTMLSpanElement | null>(null);
  useBarFit(here);
  return (
    <>
      <span ref={here} hidden />
      {/* Only the desktop app has more than the API to run. */}
      {canUseClaude() && (
        <Menu id="run" title={t('ai.run')} width="w-[min(18rem,calc(100vw-16px))]" now={RUN_NAMES[source]} label={
          <>
            <RunIcon size={16} className="hidden shrink-0 group-data-[fit=4]/bar:block" />
            <span className="truncate group-data-[fit=4]/bar:hidden">{claude ? <>Claude<span className="group-data-[fit=3]/bar:hidden"> Code</span></> : RUN_NAMES[source]}</span>
          </>
        }>
          {(close) => <RunModes onPicked={close} />}
        </Menu>
      )}
      <Menu
        id="model"
        title={t('ai.model')}
        now={level ? `${model} · ${level}` : model}
        width="w-[min(20rem,calc(100vw-16px))]"
        label={
          <>
            <span className="truncate">{model}</span>
            {level && <span className="ml-0.5 shrink-0 opacity-75 group-data-[fit=2]/bar:hidden group-data-[fit=3]/bar:hidden group-data-[fit=4]/bar:hidden">{level}</span>}
          </>
        }
      >
        {() => <ModelSettings inMenu />}
      </Menu>
    </>
  );
}

function Menu({ id, title, now, label, width, children }: {
  id: string;
  title: string;
  /** What is chosen, in full, for the tip. */
  now?: string;
  label: React.ReactNode;
  width: string;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      const el = panel.current;
      (el?.querySelector<HTMLElement>('input') ?? el?.querySelector<HTMLElement>('[aria-checked=true]') ?? el?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    });
    return onOpenSettings(() => setOpen(false));
  }, [open]);
  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        data-ai-menu={id}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-tip={open ? undefined : now ? `${title}: ${now}` : title}
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'flex h-8 max-w-56 items-center gap-1 rounded-lg px-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          id === 'run' ? 'shrink-0' : 'min-w-0', // a long model name gives way first
          open && 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]',
        )}
      >
        {label}
        <ChevronDown size={13} className="shrink-0 opacity-70 group-data-[fit=1]/bar:hidden group-data-[fit=2]/bar:hidden group-data-[fit=3]/bar:hidden group-data-[fit=4]/bar:hidden" />
      </button>
      {open && (
        <Popover anchor={btn.current} side="top" align="end" onClose={() => setOpen(false)} className={clsx(width, 'p-1.5')} role="dialog" aria-label={title}>
          <div ref={panel}>{children(close)}</div>
        </Popover>
      )}
    </>
  );
}
