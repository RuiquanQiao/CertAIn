import { useEffect, useRef } from 'react';
import { canUseClaude, claudeState, useAiSource } from '@/lib/ai/source';
import { aiSettingsWanted } from '@/lib/openAiSettings';
import { useT } from '@/lib/i18n';
import { ModelSettings, RunModes } from './AiConfig';
import { ApiProviders } from './ApiProviders';

/** Settings: which AI answers in this app, and the API services it may use
 *  (docs/ai-agent.md 4.1). */
export function AiSection() {
  const t = useT();
  const source = useAiSource();
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (aiSettingsWanted()) box.current?.scrollIntoView({ block: 'start' });
  }, []);
  const card = 'rounded-md border border-[var(--color-border)] p-1.5';
  const head = 'mb-1.5 text-label text-[var(--color-fg-dim)]';
  return (
    <div ref={box} data-ai-section className="scroll-mt-10 space-y-4">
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
