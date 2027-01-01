import { apiEffort, apiPick, isClaudeApi, providerKey, smallOf, type Picked } from './api';
import { AnthropicProvider, type AnthropicOptions } from './anthropicProvider';
import { ApiError } from './http';
import { OpenAICompatProvider } from './openaiProvider';
import { ClaudeCodeProvider } from './claudeCode';
import { aiSource, claudeEffort, claudeModel, claudeModels, claudeState } from './source';
import type { AIProvider, ChatMessage, ChatResult, TokenUsage, ToolDef, ToolRun, ToolRunResult } from './provider';
import { store } from '@/db';

/** What to ask the picked model with (api.ts), as things stand now. */
function apiOptions(picked: Picked | null = apiPick(), effort = apiEffort()): (AnthropicOptions & { claude: boolean }) | null {
  if (!picked) return null;
  const { provider, model } = picked;
  const claude = isClaudeApi(provider);
  const small = claude ? smallOf(picked) : undefined;
  return {
    claude,
    ...(small ? { small: { id: small.id, ...(small.adaptive ? { adaptive: true } : {}) } } : {}),
    ...(model.adaptive ? { adaptive: true } : {}),
    ...(model.maxOutput ? { maxOutput: model.maxOutput } : {}),
    url: provider.url,
    service: provider.name,
    key: () => providerKey(provider),
    model: model.id,
    effort,
    noImages: model.images === false,
    thinks: model.efforts.length > 0,
  };
}

/** The picked service, spoken to in its own way. */
class ApiProvider implements AIProvider {
  private readonly openai: OpenAICompatProvider;
  private readonly claude: AnthropicProvider;
  constructor(private readonly options: () => ReturnType<typeof apiOptions>) {
    this.openai = new OpenAICompatProvider(options);
    this.claude = new AnthropicProvider(options, (u, model) => void recordUsage(u, model));
  }
  private get one(): AIProvider {
    return this.options()?.claude ? this.claude : this.openai;
  }
  isAvailable = () => this.one.isAvailable();
  describe = () => this.one.describe();
  chat: AIProvider['chat'] = (o) => this.one.chat(o);
  get search() {
    return this.one.search;
  }
}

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
    await recordUsage(res.usage, model);
    return res;
  }
  get search(): AIProvider['search'] {
    return this.inner.search;
  }
  get run(): AIProvider['run'] {
    const { inner } = this;
    if (!inner.run) return undefined;
    return async (o: ToolRun): Promise<ToolRunResult> => {
      const model = inner.describe();
      const res = await inner.run!(o);
      await recordUsage(res.usage, model);
      return res;
    };
  }
}

async function recordUsage(usage: TokenUsage | undefined, model: string): Promise<void> {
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

export const apiProvider: AIProvider = new LoggingProvider(new ApiProvider(() => apiOptions()));
const claudeProvider: AIProvider = new LoggingProvider(new ClaudeCodeProvider(() => ({ model: claudeModel()?.value ?? '', effort: claudeEffort() })));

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
  get search() {
    return active().search;
  },
};
/** The one in use now, for work that must finish where it began: another model
 *  picked meanwhile does not change it. */
export function currentAi(): AIProvider {
  if (aiSource() === 'claude') return claudeProvider;
  const now = apiOptions();
  return new LoggingProvider(new ApiProvider(() => now));
}
/** For looking many short things over, where the smallest model does as well:
 *  Haiku in Claude Code, and with an API the small model of the same make. */
export function lightAi(): AIProvider {
  if (aiSource() !== 'claude') {
    const picked = apiPick();
    const model = picked && smallOf(picked);
    const own = currentAi();
    if (!model || model.id === picked.model.id) return own;
    const options = apiOptions({ provider: picked.provider, model }, '');
    const light = new LoggingProvider(new ApiProvider(() => options));
    return {
      isAvailable: () => true,
      describe: () => light.describe(),
      // Listed is not always allowed: then the one they picked does it.
      chat: (o) => light.chat(o).catch((e: unknown) => {
        if (e instanceof ApiError && [400, 403, 404].includes(e.status)) return own.chat(o);
        throw e;
      }),
      ...(own.search ? { search: own.search } : {}),
    };
  }
  const haiku = claudeModels().find((m) => /haiku/i.test(m.value));
  return haiku ? new LoggingProvider(new ClaudeCodeProvider(() => ({ model: haiku.value, effort: '' }))) : claudeProvider;
}
function active(): AIProvider {
  return aiSource() === 'claude' ? claudeProvider : apiProvider;
}

export { buildEstimateContext } from './context';
export type { EstimateContext, HistoryItem } from './types';
export type { AIProvider, ChatMessage, ToolCall, ToolDef, ChatResult } from './provider';
