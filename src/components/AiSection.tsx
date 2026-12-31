import { canUseClaude, claudeState, useAiSource } from '@/lib/ai/source';
import { useT } from '@/lib/i18n';
import { ModelSettings, RunModes } from './AiConfig';
import { TokenUsage } from './views/TaskAnalyticsView';
import { ApiProviders } from './ApiProviders';

/** Settings: which AI answers in this app, the API services it may use
 *  when that is the choice, and what it has used
 *  (docs/ai-runtime.md 1). */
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
      {source === 'api' && (
        <div>
          <div className={head}>{t('ai.provider.title')}</div>
          <ApiProviders />
        </div>
      )}
      <TokenUsage />
    </div>
  );
}
