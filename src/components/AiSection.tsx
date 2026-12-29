import { canUseClaude, claudeState, useAiSource } from '@/lib/ai/source';
import { useT } from '@/lib/i18n';
import { ModelSettings, RunModes } from './AiConfig';
import { ApiProviders } from './ApiProviders';

/** Settings: which AI answers in this app, and the API services it may use
 *  (docs/ai-agent.md 4.1). */
export function AiSection() {
  const t = useT();
  const source = useAiSource();
  const card = 'rounded-md border border-[var(--color-border)] p-1.5';
  const head = 'mb-2 text-body font-medium';
  return (
    <div data-ai-section className="space-y-6">
      {canUseClaude() && (
        <div>
          <div className={head}>{t('ai.run')}</div>
          <div className={card}><RunModes /></div>
          {source === 'claude' && claudeState() === 'ready' && (
            <p className="mt-1.5 text-caption leading-snug text-[var(--color-fg-dim)]">{t('ai.claude.note')}</p>
          )}
        </div>
      )}
      <div>
        <div className={head}>{t('ai.model')}</div>
        <div className={card}><ModelSettings /></div>
      </div>
      <div>
        <div className={head}>{t('ai.provider.title')}</div>
        <ApiProviders />
      </div>
    </div>
  );
}
