import { providers } from '@/lib/ai/api';
import { cancelSignIn, checkClaude, claudeSignIn, claudeState, setAiSource, signInClaude, useAiSource } from '@/lib/ai/source';
import { openExternal } from '@/lib/openExternal';
import { openSettings } from '@/lib/openSettings';
import { useT } from '@/lib/i18n';

const INSTALL_URL = 'https://code.claude.com/docs/en/setup';
const button =
  'inline-flex items-center whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';
const main =
  'inline-flex items-center whitespace-nowrap rounded-md bg-[var(--color-accent)] px-3 py-1.5 text-label font-medium text-[var(--color-on-accent)] transition-opacity hover:opacity-90';

/** Claude Code cannot answer yet: what is missing, and the button that settles
 *  it (docs/ai-agent.md 4.1.1). Shown over the message box and in Settings. */
export function ClaudeAccess({ offerApi }: { offerApi?: boolean }) {
  const t = useT();
  useAiSource(); // re-renders with the sign-in
  const missing = claudeState() === 'missing';
  const { id, error } = claudeSignIn();
  const useApi = () => {
    setAiSource('api');
    if (!providers().length) openSettings('ai');
  };
  return (
    <div className="space-y-2">
      <p role="status" className="text-label text-[var(--color-fg-dim)] [overflow-wrap:anywhere]">
        {missing ? t('ai.claude.missingHelp')
          : id ? t('ai.claude.signingIn')
          : error !== null ? t('ai.claude.signInFailed', { e: error.replace(/^Login failed:\s*/i, '').slice(0, 300) }).trim()
          : t('ai.claude.loggedOutHelp')}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {missing ? (
          <>
            <button type="button" className={main} onClick={() => void openExternal(INSTALL_URL)}>{t('ai.claude.install')}</button>
            <button type="button" className={button} onClick={() => void checkClaude()}>{t('ai.claude.recheck')}</button>
          </>
        ) : id ? (
          <>
            <button type="button" className={button} onClick={() => void signInClaude()}>{t('ai.claude.reopen')}</button>
            <button type="button" className={button} onClick={cancelSignIn}>{t('ai.claude.cancel')}</button>
          </>
        ) : (
          <button type="button" data-claude-sign-in className={main} onClick={() => void signInClaude()}>{t('ai.claude.signIn')}</button>
        )}
        {offerApi && !id && <button type="button" className={button} onClick={useApi}>{t('ai.claude.useApi')}</button>}
      </div>
    </div>
  );
}
