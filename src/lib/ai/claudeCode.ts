import { Channel, invoke } from '@tauri-apps/api/core';
import { formatAttachmentsForPrompt } from '@/lib/agent/attachments';
import { setClaudeModels, setClaudeUsage } from './source';
import type { AIProvider, ChatMessage, ChatResult, TokenUsage, ToolCall, ToolDef, ToolRun, ToolRunResult } from './provider';

/**
 * The user's own Claude Code as the assistant's model.
 *
 * Differs from an API provider in who runs the loop: Claude Code calls the
 * model, asks for tools and carries on by itself, so this provider implements
 * `run` (a whole turn) and `chat` is that with no tools. CertAIn's tools are
 * offered as an in-process MCP server: `claude` sends each MCP message out on
 * its own output, we answer on its input. The tools therefore run here, on the
 * same `ToolContext` as with an API, and still only queue proposals.
 *
 * One process answers one message and keeps nothing. The conversation is
 * CertAIn's (it is in the library), so switching between Claude Code and an
 * API in the middle of a chat loses nothing.
 *
 * What the process may do is fixed in src-tauri/src/claude.rs.
 */

export type ClaudeErrorCode = 'notInstalled' | 'login' | 'limit' | 'stopped';
export class ClaudeError extends Error {
  constructor(
    readonly code: ClaudeErrorCode,
    detail = '',
  ) {
    super(detail || code);
    this.name = 'ClaudeError';
  }
}

/** What to run it with: a model alias and an effort level, '' = the account's own. */
export interface ClaudeOptions {
  model: string;
  effort: string;
}
type Event = { kind: 'line'; text: string } | { kind: 'exit'; code: number | null; stderr: string };
export interface ClaudeProcess {
  send(line: string): Promise<void>;
  stop(): void;
}
export type OpenClaude = (o: ClaudeOptions & { web: boolean; /** Only what it knows without the service: its list of models. */ askOnly?: true; onEvent: (e: Event) => void }) => Promise<ClaudeProcess>;

const openNative: OpenClaude = async ({ model, effort, web, askOnly, onEvent }) => {
  const id = crypto.randomUUID();
  const channel = new Channel<Event>();
  channel.onmessage = onEvent;
  try {
    await invoke('claude_start', { id, model, effort, web, askOnly: !!askOnly, onEvent: channel });
  } catch (e) {
    throw e === 'notInstalled' ? new ClaudeError('notInstalled') : new Error(String(e));
  }
  return {
    send: (line) => invoke('claude_send', { id, line }),
    stop: () => void invoke('claude_stop', { id }),
  };
};

let listing: Promise<void> | null = null;
/** Ask Claude Code which models it offers: it says so when it starts, before
 *  anything is asked of a model. Once per opening of the app. */
export function loadClaudeModels(open: OpenClaude = openNative): Promise<void> {
  listing ??= new Promise<void>((resolve) => {
    let proc: ClaudeProcess | undefined;
    let over = false;
    const end = () => {
      over = true;
      clearTimeout(timer);
      proc?.stop();
      resolve();
    };
    const timer = setTimeout(end, 30_000);
    const onEvent = (e: Event) => {
      if (over) return;
      if (e.kind !== 'line') return end();
      try {
        const m = JSON.parse(e.text) as Wire;
        if (m.type !== 'control_response') return;
        setClaudeModels(m.response?.response?.models);
        end();
      } catch {
        /* not a message */
      }
    };
    open({ model: '', effort: '', web: false, askOnly: true, onEvent }).then((p) => {
      proc = p;
      if (over) return p.stop();
      return p.send(JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }));
    }).catch(end);
  });
  return listing;
}

/** Claude Code has its own web tools; ours need the app's HTTP plugin and are
 *  a poorer version of the same thing. */
const WEB_TOOLS = new Set(['web_search', 'fetch_url']);
const TOOL_NOTE =
  '【运行环境】上文提到的工具，在你这里的名称都带前缀 mcp__certain__（例如 list_tasks 即 mcp__certain__list_tasks）。web_search 对应 WebSearch，fetch_url 对应 WebFetch。你没有读写文件或执行命令的能力。';

type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

/** The conversation as one user message: earlier turns as a labelled record,
 *  then the message to answer. */
export function toClaudeInput(messages: ChatMessage[], toolNote: boolean): { system: string; content: Block[] } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content);
  if (toolNote) system.push(TOOL_NOTE);
  const turns = messages.filter((m) => m.role === 'user' || m.role === 'assistant');
  const content: Block[] = [];
  let text = '';
  const flush = () => {
    if (text.trim()) content.push({ type: 'text', text: text.trim() });
    text = '';
  };
  const add = (m: ChatMessage) => {
    if (m.attachments?.length) text += `${formatAttachmentsForPrompt(m.attachments)}\n\n`;
    text += m.content || (m.ops?.length ? `（我提议了 ${m.ops.length} 项改动，等待用户确认）` : '（无内容）');
    for (const url of m.images ?? []) {
      const img = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(url);
      if (!img) continue;
      flush();
      content.push({ type: 'image', source: { type: 'base64', media_type: img[1]!, data: img[2]! } });
    }
  };
  const last = turns.pop();
  if (turns.length) {
    text += '<此前的对话>\n';
    for (const m of turns) {
      text += m.role === 'user' ? '【用户】' : '【你】';
      add(m);
      text += '\n\n';
    }
    text += '</此前的对话>\n\n用户现在说：\n';
  }
  if (last) add(last);
  flush();
  return { system: system.join('\n\n'), content };
}

interface WireUsageBlock {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}
function toUsage(u: WireUsageBlock | undefined): TokenUsage | undefined {
  if (!u) return undefined;
  const cached = u.cache_read_input_tokens ?? 0;
  const prompt = (u.input_tokens ?? 0) + cached + (u.cache_creation_input_tokens ?? 0);
  const completion = u.output_tokens ?? 0;
  return prompt + completion > 0 ? { prompt, completion, total: prompt + completion, cached } : undefined;
}

interface Rpc {
  id?: number | string;
  method?: string;
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> };
}
interface Wire {
  type?: string;
  subtype?: string;
  request_id?: string;
  request?: { subtype?: string; message?: Rpc };
  response?: { subtype?: string; error?: string; response?: { models?: Parameters<typeof setClaudeModels>[0] } };
  event?: { type?: string; delta?: { type?: string; text?: string } };
  error?: string;
  model?: string;
  message?: { content?: Array<{ type?: string; name?: string; input?: Record<string, unknown> }> };
  rate_limit_info?: { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> };
  is_error?: boolean;
  result?: string;
  errors?: string[];
  usage?: WireUsageBlock;
}

export class ClaudeCodeProvider implements AIProvider {
  constructor(
    private readonly options: () => ClaudeOptions,
    private readonly open: OpenClaude = openNative,
  ) {}

  isAvailable(): boolean {
    return true;
  }
  describe(): string {
    return 'Claude Code';
  }

  async chat(o: {
    messages: ChatMessage[];
    tools?: ToolDef[];
    signal?: AbortSignal;
    onContentDelta?: (delta: string) => void;
  }): Promise<ChatResult> {
    const r = await this.run({ messages: o.messages, tools: [], callTool: async () => '', signal: o.signal, onStreamDelta: o.onContentDelta });
    return { content: r.text, toolCalls: [], usage: r.usage };
  }

  async run({ messages, tools, callTool, signal, onStreamDelta, onStreamReset, onOwnTool }: ToolRun): Promise<ToolRunResult> {
    const aborted = () => new DOMException('Aborted', 'AbortError');
    if (signal?.aborted) throw aborted();
    const own = tools.filter((t) => !WEB_TOOLS.has(t.name));
    const { system, content } = toClaudeInput(messages, tools.length > 0);

    let settle!: { resolve: (r: ToolRunResult) => void; reject: (e: unknown) => void };
    const done = new Promise<ToolRunResult>((resolve, reject) => (settle = { resolve, reject }));
    done.catch(() => {}); // may fail before anyone is waiting on it
    let proc: ClaudeProcess | undefined;
    // Lines go out one after another, and a failed write means the process has
    // gone; its exit is what gets reported.
    let writing: Promise<unknown> = Promise.resolve();
    const send = (o: unknown) => {
      const line = JSON.stringify(o);
      writing = writing.then(() => proc?.send(line)).catch(() => {});
    };
    // One call at a time, in the order asked: a later call may refer to a task
    // an earlier one just proposed.
    let calls: Promise<unknown> = Promise.resolve();
    let errorKind = '';
    let model: string | undefined;

    const answerMcp = async (m: Rpc): Promise<unknown> => {
      switch (m.method) {
        case 'initialize':
          return {
            protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'certain', version: '1' },
          };
        case 'tools/list':
          return {
            tools: own.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.parameters,
              _meta: { 'anthropic/alwaysLoad': true },
            })),
          };
        case 'tools/call': {
          const call: ToolCall = { id: String(m.id ?? ''), name: m.params?.name ?? '', arguments: m.params?.arguments ?? {} };
          const result = calls.then(() => {
            if (signal?.aborted) throw aborted();
            return callTool(call);
          });
          calls = result.catch(() => {});
          try {
            return { content: [{ type: 'text', text: await result }] };
          } catch (e) {
            return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
          }
        }
        default:
          return {};
      }
    };

    // It may go on for a moment after it was told to stop; nobody listens then.
    let over = false;
    const onLine = (text: string) => {
      if (over) return;
      let m: Wire;
      try {
        m = JSON.parse(text) as Wire;
      } catch {
        return;
      }
      if (m.type === 'control_request') {
        const rpc = m.request?.message;
        if (m.request?.subtype === 'mcp_message' && rpc) {
          void answerMcp(rpc).then((result) =>
            send({
              type: 'control_response',
              response: {
                subtype: 'success',
                request_id: m.request_id,
                response: { mcp_response: { jsonrpc: '2.0', id: rpc.id ?? 0, result } },
              },
            }),
          );
        } else {
          send({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'unsupported' } });
        }
      } else if (m.type === 'control_response' && m.response?.subtype === 'error') {
        settle.reject(new Error(m.response.error ?? 'Claude Code'));
      } else if (m.type === 'control_response') {
        setClaudeModels(m.response?.response?.models);
      } else if (m.type === 'stream_event') {
        if (m.event?.type === 'message_start') onStreamReset?.();
        else if (m.event?.delta?.type === 'text_delta' && m.event.delta.text) onStreamDelta?.(m.event.delta.text);
      } else if (m.type === 'assistant') {
        if (m.error) errorKind = m.error;
        for (const b of m.message?.content ?? [])
          if (b.type === 'tool_use' && b.name && !b.name.startsWith('mcp__')) onOwnTool?.(b.name, b.input ?? {});
      } else if (m.type === 'system' && m.subtype === 'init') {
        model = m.model;
      } else if (m.type === 'rate_limit_event') {
        setClaudeUsage(m.rate_limit_info?.unifiedWindows);
      } else if (m.type === 'result') {
        if (!m.is_error && m.subtype === 'success') {
          settle.resolve({ text: (m.result ?? '').trim(), usage: toUsage(m.usage), model });
        } else {
          const detail = m.result || m.errors?.join('\n') || m.subtype || '';
          settle.reject(
            /auth|oauth/i.test(errorKind) || /\/login|not logged in/i.test(detail)
              ? new ClaudeError('login', detail)
              : errorKind === 'rate_limit' || errorKind === 'billing_error'
                ? new ClaudeError('limit', detail)
                : new Error(detail),
          );
        }
      }
    };

    const onAbort = () => settle.reject(aborted());
    signal?.addEventListener('abort', onAbort);
    try {
      proc = await this.open({
        ...this.options(),
        web: tools.length > own.length,
        onEvent: (e) => {
          if (e.kind === 'line') onLine(e.text);
          else settle.reject(new ClaudeError('stopped', e.stderr.slice(-400)));
        },
      });
      send({
        type: 'control_request',
        request_id: 'init',
        request: { subtype: 'initialize', hooks: null, sdkMcpServers: own.length ? ['certain'] : [], systemPrompt: system },
      });
      send({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content } });
      return await done;
    } finally {
      over = true;
      signal?.removeEventListener('abort', onAbort);
      proc?.stop();
    }
  }
}
