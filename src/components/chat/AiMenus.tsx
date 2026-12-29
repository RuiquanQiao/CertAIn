import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import { apiEffort, apiPick, providers, shortName } from '@/lib/ai/api';
import { loadClaudeModels } from '@/lib/ai/claudeCode';
import { canUseClaude, claudeEffort, claudeModel, claudeState, useAiSource } from '@/lib/ai/source';
import { onOpenSettings } from '@/lib/openSettings';
import { ModelSettings, RUN_NAMES, RunModes } from '@/components/AiConfig';
import { Popover } from '@/components/ui/Popover';
import { useT } from '@/lib/i18n';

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
  return (
    <>
      {/* Only the desktop app has more than the API to run. */}
      {canUseClaude() && (
        <Menu id="run" title={t('ai.run')} width="w-[min(18rem,calc(100vw-16px))]" label={<span className="truncate">{RUN_NAMES[source]}</span>}>
          {(close) => <RunModes onPicked={close} />}
        </Menu>
      )}
      <Menu
        id="model"
        title={t('ai.model')}
        width="w-[min(20rem,calc(100vw-16px))]"
        label={
          <>
            <span className="truncate">{model}</span>
            {effort && <span className="ml-0.5 shrink-0 opacity-75">{effort === 'none' ? t('chat.effort.noneLong') : known === `chat.effort.${effort}` ? effort : known}</span>}
          </>
        }
      >
        {() => <ModelSettings inMenu />}
      </Menu>
    </>
  );
}

function Menu({ id, title, label, width, children }: {
  id: string;
  title: string;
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
        data-tip={open ? undefined : title}
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'flex h-8 max-w-56 items-center gap-1 rounded-lg px-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          id === 'run' ? 'shrink-0' : 'min-w-0', // a long model name gives way first
          open && 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]',
        )}
      >
        {label}
        <ChevronDown size={13} className="shrink-0 opacity-70" />
      </button>
      {open && (
        <Popover anchor={btn.current} side="top" align="end" onClose={() => setOpen(false)} className={clsx(width, 'p-1.5')} role="dialog" aria-label={title}>
          <div ref={panel}>{children(close)}</div>
        </Popover>
      )}
    </>
  );
}
