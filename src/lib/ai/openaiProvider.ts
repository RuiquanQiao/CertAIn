import type {
  AIProvider,
  ChatMessage,
  ChatResult,
  TokenUsage,
  ToolCall,
  ToolDef,
} from './provider';
import { apiFetch, persistently } from './http';
import { parseWireUsage } from './provider';
import { textForModel } from '@/lib/agent/attachments';

/**
 * Any endpoint that speaks OpenAI's `/chat/completions` format: the services
 * the user has added (api.ts). Tool calling and pictures (image_url parts) ride
 * the same request shape. No temperature is sent: thinking models ignore it,
 * and some refuse the request over it.
 */
type WireUsage = Parameters<typeof parseWireUsage>[0];

/** Read at every call, so a change in the menu counts from the next one. */
export interface ApiOptions {
  url: string;
  /** What to call the service in an error. */
  service: string;
  key: () => Promise<string>;
  model: string;
  /** '' = the model's default, 'none' = no thinking. */
  effort?: string;
  /** The model cannot look at pictures. */
  noImages?: boolean;
  /** It thinks before answering, unless told not to. */
  thinks?: boolean;
}

export class OpenAICompatProvider implements AIProvider {
  constructor(
    /** null while no service or model is set up. */
    private readonly options: () => ApiOptions | null,
  ) {}

  isAvailable(): boolean {
    return !!this.options();
  }

  describe(): string {
    return this.options()?.model || 'AI';
  }

  async chat({
    messages,
    tools,
    signal,
    onContentDelta,
  }: {
    messages: ChatMessage[];
    tools?: ToolDef[];
    signal?: AbortSignal;
    onContentDelta?: (delta: string) => void;
  }): Promise<ChatResult> {
    const options = this.options();
    if (!options) throw new Error('AI not configured'); // the screens ask isAvailable first
    const stream = typeof onContentDelta === 'function';
    const { model, effort, noImages, thinks } = options;
    const body: Record<string, unknown> = {
      model,
      messages: messages.map((m) => toWireMessage(m, noImages, thinks)),
      ...(effort ? { reasoning_effort: effort } : {}),
    };
    if (stream) {
      body.stream = true;
      // Ask for a final usage chunk so the token chip still works while
      // streaming. Backends that don't support it just omit it.
      body.stream_options = { include_usage: true };
    }
    if (tools && tools.length > 0) {
      body.tools = tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
      body.tool_choice = 'auto';
    }

    const key = await options.key();
    const res = await persistently(() => apiFetch(options.service, `${options.url}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
      signal,
    }), signal);

    if (stream && res.body) {
      return this.consumeStream(res.body, onContentDelta!);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          reasoning_content?: string | null;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: string };
            extra_content?: unknown;
          }>;
        };
      }>;
      usage?: WireUsage;
    };
    const msg = data.choices?.[0]?.message;
    const toolCalls: ToolCall[] = (msg?.tool_calls ?? []).map((tc, i) => ({
      id: tc.id ?? `call_${i}`,
      name: tc.function?.name ?? '',
      ...parseArgs(tc.function?.arguments),
      ...(tc.extra_content !== undefined ? { extra: tc.extra_content } : {}),
    }));
    // OpenAI-compatible endpoints report token usage in the top-level `usage`
    // block. Some local / proxy backends omit it — `parseWireUsage` then
    // returns undefined so the UI hides the chip.
    return { content: msg?.content?.trim() ?? '', toolCalls, usage: parseWireUsage(data.usage), reasoning: msg?.reasoning_content ?? undefined };
  }

  /**
   * Read an SSE `chat/completions` stream into a single ChatResult, invoking
   * `onContentDelta` for each prose chunk as it lands. Content deltas stream
   * straight through; tool-call deltas arrive in fragments keyed by `index`
   * (name once, arguments concatenated) and are reassembled here. Usage rides
   * a final chunk (requested via `stream_options.include_usage`).
   */
  private async consumeStream(
    body: ReadableStream<Uint8Array>,
    onContentDelta: (delta: string) => void,
  ): Promise<ChatResult> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let reasoning: string | undefined;
    const toolAcc = new Map<number, { id?: string; name?: string; args: string; extra?: unknown }>();
    let usage: TokenUsage | undefined;

    const handleEvent = (jsonStr: string) => {
      if (jsonStr === '[DONE]') return;
      let chunk: {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
              extra_content?: unknown;
            }>;
          };
        }>;
        usage?: WireUsage;
      };
      try {
        chunk = JSON.parse(jsonStr);
      } catch {
        return; // ignore keep-alive / malformed lines
      }
      const delta = chunk.choices?.[0]?.delta;
      if (typeof delta?.reasoning_content === 'string') reasoning = (reasoning ?? '') + delta.reasoning_content;
      if (delta?.content) {
        content += delta.content;
        onContentDelta(delta.content);
      }
      for (const tc of delta?.tool_calls ?? []) {
        const idx = tc.index ?? 0;
        const cur = toolAcc.get(idx) ?? { args: '' };
        if (tc.extra_content !== undefined) cur.extra = tc.extra_content;
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name = tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        toolAcc.set(idx, cur);
      }
      if (chunk.usage) usage = parseWireUsage(chunk.usage) ?? usage;
    };

    // SSE frames are separated by a blank line; each frame's payload lines are
    // prefixed `data: `. Accumulate across network chunks and split on \n\n.
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep: number;
      while ((sep = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        for (const line of frame.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data:')) handleEvent(trimmed.slice(5).trim());
        }
      }
    }
    // Flush any trailing frame without a closing blank line.
    if (buffer.trim()) {
      for (const line of buffer.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) handleEvent(trimmed.slice(5).trim());
      }
    }

    const toolCalls: ToolCall[] = [...toolAcc.entries()]
      .sort(([a], [b]) => a - b)
      .map(([i, tc]) => ({
        id: tc.id ?? `call_${i}`,
        name: tc.name ?? '',
        ...parseArgs(tc.args),
        ...(tc.extra !== undefined ? { extra: tc.extra } : {}),
      }));
    return { content: content.trim(), toolCalls, usage, reasoning };
  }
}

/** Convert our internal message into the OpenAI wire shape. */
function toWireMessage(m: ChatMessage, noImages?: boolean, thinks?: boolean): Record<string, unknown> {
  if (m.role === 'tool') {
    return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  }
  if (m.role === 'assistant') {
    const hasToolCalls = !!(m.toolCalls && m.toolCalls.length > 0);
    // The API rejects an assistant message with neither content nor tool_calls
    // ("content or tool_calls must be set"). A pure-proposal turn (the agent
    // returned ops but no prose) is persisted with empty content and — since
    // we strip tool plumbing from the transcript — no tool_calls, so re-sending
    // it would 400. Synthesise a short content line for that case (mentioning
    // the proposed changes when we have them) so history stays valid.
    let content = m.content;
    if (!content && !hasToolCalls) {
      content =
        m.ops && m.ops.length > 0
          ? `（我提议了 ${m.ops.length} 项改动，等待用户确认）`
          : '（无内容）';
    }
    const out: Record<string, unknown> = { role: 'assistant', content: content || null };
    // A thinking model must be given back what it thought before each tool
    // call; DeepSeek refuses the request (400) without it.
    if (hasToolCalls && (thinks || m.reasoning !== undefined)) out.reasoning_content = m.reasoning ?? '';
    if (hasToolCalls) {
      out.tool_calls = m.toolCalls!.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        ...(tc.extra !== undefined ? { extra_content: tc.extra } : {}),
      }));
    }
    return out;
  }
  // system / user — fold any attachments into the text content (readable
  // files as fenced blocks, binaries as a metadata note) and attach images as
  // vision parts. Both are user-only.
  if (m.role === 'user') {
    const text = textForModel(m);
    if (noImages && m.images?.length) {
      return { role: 'user', content: `${text}\n\n（附有 ${m.images.length} 张图片，当前模型不支持查看图片）`.trim() };
    }
    if (m.images && m.images.length > 0) {
      const parts: Array<Record<string, unknown>> = [];
      if (text) parts.push({ type: 'text', text });
      for (const url of m.images) parts.push({ type: 'image_url', image_url: { url } });
      return { role: 'user', content: parts };
    }
    return { role: 'user', content: text };
  }
  return { role: m.role, content: m.content };
}

/** What came instead of JSON (an answer cut off at the length limit, a stray
 *  quote) is kept, so that the model is told and can send the call again. */
function parseArgs(raw: string | undefined): Pick<ToolCall, 'arguments' | 'broken'> {
  if (!raw?.trim()) return { arguments: {} };
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return { arguments: v as Record<string, unknown> };
  } catch {
    /* below */
  }
  return { arguments: {}, broken: raw.slice(0, 200) };
}
