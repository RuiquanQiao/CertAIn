import { ClaudeError } from './claudeCode';
import { checkClaude } from './source';

/** What went wrong in an AI call, in the user's language. */
export function aiErrorText(t: (key: string, vars?: Record<string, string>) => string, e: unknown): string {
  if (!(e instanceof ClaudeError)) return e instanceof Error ? e.message : String(e);
  if (e.code === 'login' || e.code === 'notInstalled') void checkClaude();
  return t(`ai.err.${e.code}`, { e: e.message === e.code ? '' : e.message }).trim();
}
