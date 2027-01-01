import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BindToolsInput,
} from '@langchain/core/language_models/chat_models';
import type { CallbackManagerForLLMRun } from '@langchain/core/callbacks/manager';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import type { AIProvider, TokenUsage, ToolDef } from '@/lib/ai/provider';
import { fromLangChain } from './lcMessages';

/**
 * Our `AIProvider` as a LangChain chat model — the "custom chat model"
 * pattern: subclass `BaseChatModel`, implement `_generate`.
 *
 * Why not `ChatOpenAI` (DeepSeek speaks the OpenAI format)? The provider
 * already does what the agent needs and has been measured against DeepSeek:
 * streaming, and reading the prefix-cache hit count, including DeepSeek's own
 * `prompt_cache_hit_tokens` field that the token chart is built on
 * (provider.ts `parseWireUsage`). Wrapping it changes none of that and adds
 * no dependency beyond `@langchain/core`.
 *
 * What the graph gets is a normal LangChain model:
 *  - `bindTools(tools)` takes LangChain tools (or OpenAI-style definitions)
 *    and sends them as the provider's tool list;
 *  - the reply is an `AIMessage` with `tool_calls` and the standard
 *    `usage_metadata` (input / output / total, cache reads under
 *    `input_token_details.cache_read`);
 *  - streamed text goes out through `handleLLMNewToken`, so any LangChain
 *    callback handler (the chat's live text, a tracer) sees the tokens;
 *  - the abort signal is the standard `signal` call option.
 */

export interface ProviderChatModelCallOptions extends BaseChatModelCallOptions {
  /** Tools for this call, in the provider's format (set by `bindTools`). */
  tools?: ToolDef[];
}

export class ProviderChatModel extends BaseChatModel<ProviderChatModelCallOptions> {
  private readonly provider: AIProvider;

  constructor(provider: AIProvider) {
    super({});
    this.provider = provider;
  }

  _llmType(): string {
    return 'certain-provider';
  }

  override bindTools(tools: BindToolsInput[], kwargs?: Partial<ProviderChatModelCallOptions>) {
    const defs: ToolDef[] = tools.map((t) => {
      const fn = convertToOpenAITool(t as Parameters<typeof convertToOpenAITool>[0]).function;
      return { name: fn.name, description: fn.description ?? '', parameters: fn.parameters as Record<string, unknown> };
    });
    return this.withConfig({ ...kwargs, tools: defs } as Partial<ProviderChatModelCallOptions>);
  }

  async _generate(
    messages: BaseMessage[],
    options: this['ParsedCallOptions'],
    runManager?: CallbackManagerForLLMRun,
  ): Promise<ChatResult> {
    const res = await this.provider.chat({
      messages: messages.map(fromLangChain),
      tools: options.tools,
      signal: options.signal,
      onContentDelta: runManager ? (delta) => void runManager.handleLLMNewToken(delta) : undefined,
    });
    const message = new AIMessage({
      content: res.content,
      tool_calls: res.toolCalls.map((c) => ({ id: c.id, name: c.name, args: c.arguments, type: 'tool_call' })),
      additional_kwargs: {
        ...(res.reasoning !== undefined ? { reasoning_content: res.reasoning } : {}),
        ...(res.raw !== undefined ? { raw: res.raw } : {}),
        broken: Object.fromEntries(res.toolCalls.flatMap((c) => (c.broken !== undefined ? [[c.id, c.broken]] : []))),
        call_extras: Object.fromEntries(res.toolCalls.flatMap((c) => (c.extra !== undefined ? [[c.id, c.extra]] : []))),
      },
      usage_metadata: res.usage ? toUsageMetadata(res.usage) : undefined,
    });
    return { generations: [{ text: res.content, message }] };
  }
}

function toUsageMetadata(u: TokenUsage): NonNullable<AIMessage['usage_metadata']> {
  return {
    input_tokens: u.prompt,
    output_tokens: u.completion,
    total_tokens: u.total,
    ...(u.cached !== undefined ? { input_token_details: { cache_read: u.cached } } : {}),
  };
}

/** `usage_metadata` back to our `TokenUsage` (the inverse of the above). */
export function usageOf(m: BaseMessage): TokenUsage | undefined {
  const u = AIMessage.isInstance(m) ? m.usage_metadata : undefined;
  if (!u) return undefined;
  const out: TokenUsage = { prompt: u.input_tokens, completion: u.output_tokens, total: u.total_tokens };
  const cached = u.input_token_details?.cache_read;
  if (cached !== undefined) out.cached = cached;
  return out;
}
