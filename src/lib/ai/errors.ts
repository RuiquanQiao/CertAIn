import { ClaudeError } from './claudeCode';
import { ApiError } from './http';
import { checkClaude, claudeRefused } from './source';

/** What went wrong in an AI call, in the user's language. */
export function aiErrorText(t: (key: string, vars?: Record<string, string>) => string, e: unknown): string {
  if (e instanceof ApiError) {
    const kind = { [-2]: 'refused', [-1]: 'noModels', 0: 'offline', 401: 'key', 403: 'key', 402: 'balance', 404: 'notFound', 429: 'busy', 529: 'busy' }[e.status] ?? 'other';
    return t(`ai.err.api.${kind}`, { s: e.service, c: String(e.status), e: e.message }).trim();
  }
  if (!(e instanceof ClaudeError)) return e instanceof Error ? e.message : String(e);
  if (e.code === 'login') claudeRefused();
  if (e.code === 'notInstalled') void checkClaude();
  return t(`ai.err.${e.code}`, { e: e.message === e.code ? '' : e.message }).trim();
}
