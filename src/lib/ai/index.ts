import { DeepSeekEstimator } from './deepseek';
import { OpenAICompatProvider } from './openaiProvider';
import type { AIEstimator } from './types';
import type { AIProvider, ChatMessage, ChatResult, ToolDef } from './provider';
import { store } from '@/db';

const apiKey = (import.meta.env.VITE_DEEPSEEK_API_KEY as string | undefined) ?? '';
const model =
  (import.meta.env.VITE_DEEPSEEK_MODEL as string | undefined) ?? 'deepseek-v4-flash';

/**
 * The active AI estimator. Swap implementation here when adding other providers
 * (Claude, GPT, local). All UI talks to the AIEstimator interface — never the
 * concrete class — so a provider change is one line.
 */
export const aiEstimator: AIEstimator = new DeepSeekEstimator(apiKey, model);

/**
 * The multimodal chat provider that powers the Agent view (text + images +
 * tool calling). Configure with VITE_AI_BASE_URL / VITE_AI_API_KEY /
 * VITE_AI_MODEL — any OpenAI-compatible endpoint works (OpenAI, Qwen-VL,
 * Gemini-compat, …). Swap the concrete class here for a non-OpenAI-shaped
 * provider (e.g. Claude).
 *
 * Fallback: if VITE_AI_* isn't set but a DeepSeek key exists, reuse it so the
 * agent works out-of-the-box for text + tool calling. Images need a
 * vision-capable model, so set VITE_AI_* to one when you want screenshots.
 */
const explicitAiKey = import.meta.env.VITE_AI_API_KEY as string | undefined;
const deepseekKey = import.meta.env.VITE_DEEPSEEK_API_KEY as string | undefined;
const useDeepSeekFallback = !explicitAiKey && !!deepseekKey;
const agentApiKey = explicitAiKey ?? deepseekKey ?? '';
const agentBaseUrl =
  (import.meta.env.VITE_AI_BASE_URL as string | undefined) ??
  (useDeepSeekFallback ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1');
const agentModel =
  (import.meta.env.VITE_AI_MODEL as string | undefined) ??
  (useDeepSeekFallback ? 'deepseek-chat' : 'gpt-4o-mini');
const baseAiProvider: AIProvider = new OpenAICompatProvider(
  agentBaseUrl,
  agentApiKey,
  agentModel,
);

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
    const res = await this.inner.chat(opts);
    if (res.usage && res.usage.total > 0) {
      try {
        await store.recordTokenUsage({
          at: Date.now(),
          prompt: res.usage.prompt,
          completion: res.usage.completion,
          total: res.usage.total,
          ...(res.usage.cached !== undefined ? { cached: res.usage.cached } : {}),
          model: this.inner.describe(),
        });
      } catch {
        /* swallow — analytics logging is best-effort */
      }
    }
    return res;
  }
}

export const aiProvider: AIProvider = new LoggingProvider(baseAiProvider);

export { buildEstimateContext } from './context';
export type { AIEstimator, EstimateContext, EstimateResult, HistoryItem } from './types';
export type { AIProvider, ChatMessage, ToolCall, ToolDef, ChatResult } from './provider';
