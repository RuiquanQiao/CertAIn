import type {
  AIProvider,
  ChatMessage,
  ChatResult,
  TokenUsage,
  ToolCall,
  ToolDef,
} from './provider';
import { parseWireUsage } from './provider';
import { formatAttachmentsForPrompt } from '@/lib/agent/attachments';

/**
 * OpenAI-compatible `/chat/completions` provider. Works with any endpoint that
 * speaks the OpenAI wire format — OpenAI itself, Qwen/DashScope, Gemini's
 * OpenAI-compat endpoint, local servers, etc. Pick one by setting:
 *
 *   VITE_AI_BASE_URL   e.g. https://api.openai.com/v1
 *   VITE_AI_API_KEY    your key
 *   VITE_AI_MODEL      e.g. gpt-4o-mini / qwen-vl-max / …
 *
 * Tool calling + vision (image_url parts) ride the same request shape, so the
 * whole agent works against a single multimodal model.
 */
type WireUsage = Parameters<typeof parseWireUsage>[0];

/** Read at every call, so a change in the menu counts from the next one. */
export interface ApiOptions {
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
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly options: () => ApiOptions,
  ) {}

  isAvailable(): boolean {
    return !!this.apiKey;
  }

  describe(): string {
    return this.options().model || 'AI';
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
    if (!this.apiKey) {
      throw new Error(
        'AI 未配置：在 .env.local 设置 VITE_AI_API_KEY（可选 VITE_AI_BASE_URL / VITE_AI_MODEL）',
      );
    }

    const stream = typeof onContentDelta === 'function';
    const { model, effort, noImages, thinks } = this.options();
    const body: Record<string, unknown> = {
      model,
      messages: messages.map((m) => toWireMessage(m, noImages, thinks)),
      temperature: 0.4,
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

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      throw new Error(`调用 AI 失败（网络错误）：${e instanceof Error ? e.message : String(e)}`);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`AI ${res.status}: ${text.slice(0, 240) || res.statusText}`);
    }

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
          }>;
        };
      }>;
      usage?: WireUsage;
    };
    const msg = data.choices?.[0]?.message;
    const toolCalls: ToolCall[] = (msg?.tool_calls ?? []).map((tc, i) => ({
      id: tc.id ?? `call_${i}`,
      name: tc.function?.name ?? '',
      arguments: parseArgs(tc.function?.arguments),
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
    const toolAcc = new Map<number, { id?: string; name?: string; args: string }>();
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
        arguments: parseArgs(tc.args),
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
      }));
    }
    return out;
  }
  // system / user — fold any attachments into the text content (readable
  // files as fenced blocks, binaries as a metadata note) and attach images as
  // vision parts. Both are user-only.
  if (m.role === 'user') {
    const attachmentPrefix =
      m.attachments && m.attachments.length > 0
        ? formatAttachmentsForPrompt(m.attachments)
        : '';
    const text = attachmentPrefix
      ? attachmentPrefix + (m.content ? `\n\n${m.content}` : '')
      : m.content;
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

function parseArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
