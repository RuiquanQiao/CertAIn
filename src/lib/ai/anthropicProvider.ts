import type Anthropic from '@anthropic-ai/sdk';
import { textForModel } from '@/lib/agent/attachments';
import { ApiError, errorDetail } from './http';
import type { ApiOptions } from './openaiProvider';
import type { AIProvider, ChatMessage, ChatResult, TokenUsage, ToolDef } from './provider';

/**
 * Claude over its own API, for what the OpenAI-shaped one leaves out: the cache
 * is asked for where it pays, thinking goes back with the tool calls it led to,
 * and the service searches the web itself. The loop around it is the same as
 * for every other service (agent/graph.ts).
 *
 * Within a run nothing already sent is ever changed: newer models refuse a
 * conversation whose earlier part differs from the one their thinking belongs
 * to, and the cache would be lost as well.
 */
export interface AnthropicOptions extends ApiOptions {
  /** It decides by itself how much to think. */
  adaptive?: boolean;
  maxOutput?: number;
  /** A smaller model of the same service, for reading search results. */
  small?: { id: string; adaptive?: boolean };
}
type Block = Anthropic.ContentBlockParam;
const CACHE = { cache_control: { type: 'ephemeral' as const } };
/** Room for thinking and answer together. */
const MAX_OUTPUT = 32_000;
const SEARCH_TURNS = 5;

/** The client, and what its errors mean here. The SDK loads on first use. */
async function connect(o: { url: string; key: string }) {
  const { default: Client } = await import('@anthropic-ai/sdk');
  // The key is the user's own, kept in their system's credential store, and the
  // page is their own app: nobody else's browser ever holds it.
  return new Client({ apiKey: o.key, baseURL: o.url.replace(/\/v1$/, ''), dangerouslyAllowBrowser: true, maxRetries: 3 });
}
async function translated<T>(service: string, signal: AbortSignal | undefined, ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (e) {
    const { APIError } = await import('@anthropic-ai/sdk');
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (e instanceof APIError) throw new ApiError(e.status ?? 0, service, e.error ? errorDetail(JSON.stringify(e.error)) : e.message);
    throw e;
  }
}

const usageOf = (u: Anthropic.Usage): TokenUsage => {
  const cached = u.cache_read_input_tokens ?? 0;
  const prompt = u.input_tokens + cached + (u.cache_creation_input_tokens ?? 0);
  return { prompt, completion: u.output_tokens, total: prompt + u.output_tokens, cached };
};

const image = (url: string): Block[] => {
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/s.exec(url);
  return m ? [{ type: 'image', source: { type: 'base64', media_type: m[1] as 'image/png', data: m[2]! } }] : [];
};
/** The conversation in the service's shape: turns alternate, tool results come
 *  back together, and nothing in them is empty. */
export function toClaudeMessages(messages: ChatMessage[], noImages?: boolean): { system: string; messages: Anthropic.MessageParam[] } {
  const out: Array<{ role: 'user' | 'assistant'; content: Block[] }> = [];
  const add = (role: 'user' | 'assistant', content: Block[]) => {
    const last = out.at(-1);
    if (last?.role === role && role === 'user') last.content.push(...content);
    else out.push({ role, content });
  };
  // The cache reaches to the last thing said before this turn, so that the next
  // turn finds it there.
  let before = -1;
  const asked = messages.map((m) => m.role).lastIndexOf('user');
  messages.forEach((m, i) => {
    if (m.role === 'tool') add('user', [{ type: 'tool_result', tool_use_id: m.toolCallId ?? '', content: m.content || '（无内容）', ...(m.content.startsWith('错误：') ? { is_error: true } : {}) }]);
    else if (m.role === 'user') {
      if (i === asked && m.situation !== undefined) before = out.length - 1;
      const pictures = noImages ? [] : (m.images ?? []).flatMap(image);
      const text = [textForModel(m), noImages && m.images?.length ? `（附有 ${m.images.length} 张图片，当前模型不支持查看图片）` : ''].filter(Boolean).join('\n\n');
      add('user', [...pictures, ...(text || !pictures.length ? [{ type: 'text' as const, text: text || '（无内容）' }] : [])]);
    } else if (m.role === 'assistant') {
      if (m.raw) return add('assistant', m.raw as Block[]);
      const text = m.content || (m.toolCalls?.length ? '' : m.ops?.length ? `（我提议了 ${m.ops.length} 项改动，等待用户确认）` : '（无内容）');
      add('assistant', [
        ...(text ? [{ type: 'text' as const, text }] : []),
        ...(m.toolCalls ?? []).map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.arguments })),
      ]);
    }
  });
  // The sent part may begin with something of the assistant's.
  if (out[0]?.role === 'assistant') {
    out.unshift({ role: 'user', content: [{ type: 'text', text: '（更早的对话从略）' }] });
    if (before >= 0) before++;
  }
  for (const at of new Set([before, out.length - 1])) {
    const turn = out[at];
    const end = turn?.content.at(-1);
    if (end && end.type !== 'thinking' && end.type !== 'redacted_thinking') turn!.content = [...turn!.content.slice(0, -1), { ...end, ...CACHE } as Block];
  }
  return { system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'), messages: out };
}

export class AnthropicProvider implements AIProvider {
  constructor(
    private readonly options: () => AnthropicOptions | null,
    /** Told what a search cost; a chat's cost is in its result. */
    private readonly spent?: (u: TokenUsage, model: string) => void,
  ) {}

  isAvailable(): boolean {
    return !!this.options();
  }
  describe(): string {
    return this.options()?.model || 'AI';
  }

  async chat(o: { messages: ChatMessage[]; tools?: ToolDef[]; signal?: AbortSignal; onContentDelta?: (delta: string) => void }): Promise<ChatResult> {
    const options = this.options();
    if (!options) throw new Error('AI not configured'); // the screens ask isAvailable first
    const { model, effort, noImages, adaptive, maxOutput, service } = options;
    const client = await connect({ url: options.url, key: await options.key() });
    const { system, messages } = toClaudeMessages(o.messages, noImages);
    return translated(service, o.signal, async () => {
      const stream = client.messages.stream(
        {
          model,
          max_tokens: Math.min(MAX_OUTPUT, maxOutput ?? MAX_OUTPUT),
          ...(system ? { system: [{ type: 'text' as const, text: system, ...CACHE }] } : {}),
          messages,
          ...(o.tools?.length ? { tools: o.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as Anthropic.Tool.InputSchema })) } : {}),
          ...(adaptive ? { thinking: { type: 'adaptive' as const } } : {}),
          ...(effort && effort !== 'none' ? { output_config: { effort: effort as 'high' } } : {}),
        },
        { signal: o.signal },
      );
      if (o.onContentDelta) stream.on('text', o.onContentDelta);
      const m = await stream.finalMessage();
      if (m.stop_reason === 'refusal') throw new ApiError(-2, service, '');
      const calls = m.stop_reason === 'tool_use' ? m.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, name: b.name, arguments: b.input as Record<string, unknown> }] : [])) : [];
      return {
        content: m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim(),
        toolCalls: calls,
        usage: usageOf(m.usage),
        // Cut off in the middle of a call, it must not be sent back: the call
        // would be waiting for a result.
        ...(calls.length ? { raw: m.content } : {}),
      };
    });
  }

  /** The service's own web search, asked for in a request of its own that holds
   *  the query and nothing about the user; a small model reads what it finds. */
  get search(): AIProvider['search'] {
    const options = this.options();
    if (!options) return undefined;
    return async (query, signal) => {
      const reader = options.small ?? { id: options.model, adaptive: options.adaptive };
      const client = await connect({ url: options.url, key: await options.key() });
      return translated(options.service, signal, async () => {
        const messages: Anthropic.MessageParam[] = [{ role: 'user', content: `Search the web for: ${query}\n\nThen state what the results say about it, with dates and figures, each point followed by its URL. Use the language of the query. Say so if nothing relevant was found.` }];
        const found = new Map<string, string>();
        let text = '';
        for (let n = 0; n < SEARCH_TURNS; n++) {
          const m = await client.messages.create(
            {
              model: reader.id,
              max_tokens: 8000,
              messages,
              tools: [reader.adaptive ? { type: 'web_search_20260318', name: 'web_search', max_uses: 3, allowed_callers: ['direct'] } : { type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
            },
            { signal },
          );
          this.spent?.(usageOf(m.usage), reader.id);
          for (const b of m.content) {
            if (b.type === 'text') text += b.text;
            else if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) found.set(r.url, `${r.title}${r.page_age ? `（${r.page_age}）` : ''}`);
          }
          if (m.stop_reason !== 'pause_turn') break;
          messages.push({ role: 'assistant', content: m.content });
        }
        if (!found.size) return '';
        return [`# Search results for "${query}"`, '', text.trim(), '', ...[...found].slice(0, 10).map(([url, title], i) => `${i + 1}. **${title}**  \n   ${url}`)].join('\n');
      });
    };
  }
}

/** What the service offers, with each model's abilities. Throws ApiError. */
export async function askClaudeModels(service: string, url: string, key: string): Promise<Anthropic.ModelInfo[]> {
  const client = await connect({ url, key });
  return translated(service, undefined, async () => {
    const all: Anthropic.ModelInfo[] = [];
    for await (const m of client.models.list({ limit: 100 }, { timeout: 20_000, maxRetries: 1 })) all.push(m);
    return all;
  });
}
