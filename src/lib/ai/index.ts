import { API_KEY, API_URL, apiEffort, apiModel } from './api';
import { OpenAICompatProvider } from './openaiProvider';
import { ClaudeCodeProvider } from './claudeCode';
import { aiSource, claudeEffort, claudeModel, claudeState } from './source';
import type { AIProvider, ChatMessage, ChatResult, TokenUsage, ToolDef, ToolRun, ToolRunResult } from './provider';
import { store } from '@/db';

/** The user's own API (api.ts): any OpenAI-compatible endpoint. */
const baseAiProvider: AIProvider = new OpenAICompatProvider(API_URL, API_KEY, () => {
  const m = apiModel();
  return { model: m.id, effort: apiEffort(), noImages: m.images === false, thinks: m.efforts.length > 0 };
});

/**
 * Persist every model call's token cost to IndexedDB so the Analytics
 * daily-token chart sees the full picture — including intermediate
 * tool-calling steps inside a run, rolling-summary calls, AI-estimate runs
 * from the task detail panel, feasibility / deadline-shift suggestions, etc.
 * — none of which surface in the agent transcript.
 *
 * Failures to log are swallowed (Dexie write hiccups should never break an
 * AI call that already succeeded). Calls without a `usage` block (e.g. local
 * proxies that don't report tokens) are simply not recorded.
 */
class LoggingProvider implements AIProvider {
  constructor(private readonly inner: AIProvider) {}
  isAvailable(): boolean {
    return this.inner.isAvailable();
  }
  describe(): string {
    return this.inner.describe();
  }
  async chat(opts: {
    messages: ChatMessage[];
    tools?: ToolDef[];
    signal?: AbortSignal;
    onContentDelta?: (delta: string) => void;
  }): Promise<ChatResult> {
    const model = this.inner.describe(); // what is asked, not what is picked by the time it answers
    const res = await this.inner.chat(opts);
    await this.log(res.usage, model);
    return res;
  }
  get run(): AIProvider['run'] {
    const { inner } = this;
    if (!inner.run) return undefined;
    return async (o: ToolRun): Promise<ToolRunResult> => {
      const model = inner.describe();
      const res = await inner.run!(o);
      await this.log(res.usage, model);
      return res;
    };
  }
  private async log(usage: TokenUsage | undefined, model: string): Promise<void> {
    if (!usage || !(usage.total > 0)) return;
    try {
      await store.recordTokenUsage({
        at: Date.now(),
        prompt: usage.prompt,
        completion: usage.completion,
        total: usage.total,
        ...(usage.cached !== undefined ? { cached: usage.cached } : {}),
        model,
      });
    } catch {
      /* swallow — analytics logging is best-effort */
    }
  }
}

export const apiProvider: AIProvider = new LoggingProvider(baseAiProvider);
const claudeProvider: AIProvider = new LoggingProvider(new ClaudeCodeProvider(() => ({ model: claudeModel(), effort: claudeEffort() })));

/** The AI the user has chosen (source.ts), looked up at every call. Components
 *  that show whether it is available also call `useAiSource`. */
export const aiProvider: AIProvider = {
  // Not checked yet counts as available: a call then finds out by itself.
  isAvailable: () =>
    aiSource() === 'claude' ? claudeState() === 'ready' || claudeState() === 'unknown' : apiProvider.isAvailable(),
  describe: () => active().describe(),
  chat: (o) => active().chat(o),
  get run() {
    return active().run;
  },
};
/** The one in use now, for work that must finish where it began. */
export function currentAi(): AIProvider {
  return active();
}
function active(): AIProvider {
  return aiSource() === 'claude' ? claudeProvider : apiProvider;
}

export { buildEstimateContext } from './context';
export type { EstimateContext, HistoryItem } from './types';
export type { AIProvider, ChatMessage, ToolCall, ToolDef, ChatResult } from './provider';
