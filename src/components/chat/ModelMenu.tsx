import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import { API_KEY, apiEffort, apiModel, apiName, shortName } from '@/lib/ai/api';
import { claudeEffort, claudeModel, useAiSource } from '@/lib/ai/source';
import { AiConfig, CLAUDE_NAMES } from '@/components/AiConfig';
import { Popover } from '@/components/ui/Popover';
import { useT } from '@/lib/i18n';

/** The composer's button for the AI in use: it names the service, the model
 *  and the effort, and opens the switch for all three. */
export function ModelMenu() {
  const t = useT();
  const source = useAiSource();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (open) requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('[aria-checked=true]')?.focus());
  }, [open]);

  const claude = source === 'claude';
  const model = claude ? CLAUDE_NAMES[claudeModel()] ?? claudeModel() : API_KEY ? shortName(apiModel()) : '';
  const effort = claude ? claudeEffort() : API_KEY ? apiEffort() : '';
  const known = t(`chat.effort.${effort}`);

  return (
    <>
      <button
        ref={btn}
        type="button"
        data-model-menu
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'flex h-8 min-w-0 max-w-72 items-center gap-1.5 rounded-lg px-2 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          open && 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]',
        )}
      >
        <span className="shrink-0 font-medium">{claude ? 'Claude Code' : apiName()}</span>
        {model && <span className="truncate">{model}</span>}
        {effort && <span className="shrink-0 opacity-75">{effort === 'none' ? t('chat.effort.noneLong') : known === `chat.effort.${effort}` ? effort : known}</span>}
        <ChevronDown size={13} className="shrink-0 opacity-70" />
      </button>
      {open && (
        <Popover anchor={btn.current} side="top" align="end" onClose={() => setOpen(false)} className="w-[min(21rem,calc(100vw-16px))] p-2.5" role="dialog" aria-label={t('ai.title')}>
          <div ref={panel}><AiConfig steady /></div>
        </Popover>
      )}
    </>
  );
}
