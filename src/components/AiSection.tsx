import { useEffect } from 'react';
import clsx from 'clsx';
import { Check } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { apiProvider } from '@/lib/ai';
import { openExternal } from '@/lib/openExternal';
import {
  checkClaude, claudeModel, claudePlan, claudeState, setAiSource, setClaudeModel, useAiSource, type AiSource,
} from '@/lib/ai/source';
import { Select } from './ui/Select';

const INSTALL_URL = 'https://code.claude.com/docs/en/setup';
const button =
  'whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';

/** Settings: which AI answers in this app (docs/ai-agent.md, Claude Code). */
export function AiSection() {
  const t = useT();
  const source = useAiSource();
  const state = claudeState();
  const plan = claudePlan();
  useEffect(() => void checkClaude(), []);

  const options: Array<{ id: AiSource; name: string; status: string }> = [
    {
      id: 'claude',
      name: 'Claude Code',
      status:
        state === 'ready' && plan
          ? t('ai.claude.readyPlan', { p: plan.charAt(0).toUpperCase() + plan.slice(1) })
          : t(`ai.claude.${state}`),
    },
    { id: 'api', name: 'API', status: apiProvider.isAvailable() ? apiProvider.describe() : t('ai.api.none') },
  ];

  return (
    <div data-ai-section className="space-y-2">
      <div role="radiogroup" aria-label={t('ai.title')} className="grid grid-cols-2 gap-1.5">
        {options.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={source === o.id}
            data-ai-source={o.id}
            tabIndex={source === o.id ? 0 : -1}
            onClick={() => setAiSource(o.id)}
            onKeyDown={(e) => {
              if (!e.key.startsWith('Arrow')) return;
              e.preventDefault();
              const next = o.id === 'claude' ? 'api' : 'claude';
              setAiSource(next);
              e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-ai-source=${next}]`)?.focus();
            }}
            className={clsx(
              'min-w-0 rounded-md border px-3 py-2 text-left transition-colors',
              source === o.id
                ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10'
                : 'border-[var(--color-border)] hover:bg-[var(--color-bg-hover)]',
            )}
          >
            <span className="flex items-center gap-1.5 text-label font-medium">
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              {source === o.id && <Check size={12} className="shrink-0 text-[var(--color-accent)]" />}
            </span>
            <span className="mt-0.5 block break-words text-caption leading-snug text-[var(--color-fg-dim)]">{o.status}</span>
          </button>
        ))}
      </div>

      {source === 'claude' && state === 'ready' && (
        <>
          <div className="flex items-center gap-3">
            <span className="shrink-0 text-label text-[var(--color-fg-dim)]">{t('ai.model')}</span>
            <div className="w-44">
              <Select
                value={claudeModel()}
                onChange={setClaudeModel}
                options={[
                  { value: '', label: t('ai.model.default') },
                  { value: 'opus', label: 'Opus' },
                  { value: 'sonnet', label: 'Sonnet' },
                  { value: 'haiku', label: 'Haiku' },
                ]}
              />
            </div>
          </div>
          <p className="text-caption leading-snug text-[var(--color-fg-dim)]">{t('ai.claude.note')}</p>
        </>
      )}
      {source === 'claude' && (state === 'missing' || state === 'loggedOut') && (
        <div className="space-y-2">
          <p className="text-caption leading-snug text-[var(--color-fg-dim)]">{t(`ai.claude.${state}Help`)}</p>
          <div className="flex flex-wrap gap-1.5">
            <button className={button} onClick={() => void checkClaude()}>{t('ai.claude.recheck')}</button>
            {state === 'missing' && (
              <button className={button} onClick={() => void openExternal(INSTALL_URL)}>{t('ai.claude.install')}</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
