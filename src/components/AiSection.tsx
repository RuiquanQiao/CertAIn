import { claudeState, useAiSource } from '@/lib/ai/source';
import { useT } from '@/lib/i18n';
import { AiConfig } from './AiConfig';

/** Settings: which AI answers in this app (docs/ai-agent.md, Claude Code). */
export function AiSection() {
  const t = useT();
  const source = useAiSource();
  return (
    <div data-ai-section className="space-y-2">
      <AiConfig />
      {source === 'claude' && claudeState() === 'ready' && (
        <p className="px-1 text-caption leading-snug text-[var(--color-fg-dim)]">{t('ai.claude.note')}</p>
      )}
    </div>
  );
}
