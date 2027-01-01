/**
 * Provider-agnostic chat interface for the in-app agent. The estimate feature
 * keeps its own narrow `AIEstimator` (see types.ts); this is the richer surface
 * the Agent view drives — multi-turn messages, image attachments, and
 * tool/function calling.
 *
 * Implementations are swappable (OpenAI-compatible, Claude, local…); the UI
 * only ever talks to `AIProvider`. The default wiring lives in index.ts.
 */

export interface ToolCall {
  /** Provider-assigned id, echoed back when we return the tool result. */
  id: string;
  name: string;
  /** Parsed JSON arguments (already `JSON.parse`-d from the wire). */
  arguments: Record<string, unknown>;
  /** What the service attached to the call and wants back with it (Gemini's
   *  thought signature). */
  extra?: unknown;
  /** The arguments were not valid JSON: what was sent instead. */
  broken?: string;
}

/** Token counts for one model call (provider-reported). All counts are
 *  optional because not every backend reports them; the UI gracefully
 *  hides token chips when `total` is 0 or missing. */
export interface TokenUsage {
  /** Tokens in the request (prompt + history + tools). */
  prompt: number;
  /** Tokens in the model's response. */
  completion: number;
  /** Sum of the two — what the user pays for. */
  total: number;
  /** Of `prompt`, how many tokens the provider served from its prefix cache
   *  (billed at a fraction of the normal input price). Absent when the
   *  backend doesn't report it. */
  cached?: number;
}

/** Add two usage blocks — a tool-calling run spans several model calls and
 *  the UI shows one figure for the whole turn. */
export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  const out: TokenUsage = {
    prompt: a.prompt + b.prompt,
    completion: a.completion + b.completion,
    total: a.total + b.total,
  };
  if (a.cached !== undefined || b.cached !== undefined) out.cached = (a.cached ?? 0) + (b.cached ?? 0);
  return out;
}

/** Read an OpenAI-compatible `usage` block. Cache hits come back as
 *  `prompt_tokens_details.cached_tokens` (OpenAI, and DeepSeek too) or
 *  DeepSeek's own `prompt_cache_hit_tokens`. Returns undefined for an empty
 *  block so the UI hides the chip rather than show a misleading 0. */
export function parseWireUsage(u: {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
  prompt_cache_hit_tokens?: number;
} | undefined): TokenUsage | undefined {
  if (!u) return undefined;
  const prompt = Number(u.prompt_tokens ?? 0);
  const completion = Number(u.completion_tokens ?? 0);
  const total = Number(u.total_tokens ?? prompt + completion);
  if (!(total > 0)) return undefined;
  const usage: TokenUsage = { prompt, completion, total };
  const cachedRaw = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens;
  if (cachedRaw !== undefined && Number.isFinite(Number(cachedRaw))) usage.cached = Number(cachedRaw);
  return usage;
}

/** Compact "X tok" label, kilo-formatted past 1 K so a long agent run doesn't
 *  blow out timestamp rows. Used by both the agent transcript and the
 *  AI-estimate proposal panel. */
export function formatTokens(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return `${k.toFixed(k >= 10 ? 0 : 1)}k`;
  }
  return String(n);
}

/** Tooltip for a token chip: prompt / completion, plus the cache-hit share
 *  when the provider reported one. */
export function tokensBreakdown(
  t: (key: 'agent.tokensBreakdown' | 'agent.tokensBreakdownCached', vars: Record<string, string>) => string,
  u: TokenUsage,
): string {
  const vars = { p: String(u.prompt), c: String(u.completion) };
  return u.cached !== undefined
    ? t('agent.tokensBreakdownCached', { ...vars, h: String(u.cached) })
    : t('agent.tokensBreakdown', vars);
}

/** A non-image file the user attached to a message. Text-readable files
 *  (Markdown, source code, JSON, CSV, …) carry their decoded UTF-8 contents in
 *  `text` so the model can read them; binary files (PDF, Word, …) keep just
 *  the metadata and the model is told the contents weren't extracted. */
export interface ChatAttachment {
  /** Original filename, best-effort — clipboard files often arrive nameless. */
  name: string;
  /** MIME type as reported by the browser (may be empty for unknown). */
  mime: string;
  /** File size in bytes. */
  size: number;
  /** Decoded UTF-8 contents — present only for text-readable files. */
  text?: string;
}

/** A task the user pointed at with `@` in a message. */
export interface ChatMention {
  id: string;
  title: string;
}
/** One thing the assistant did on the way to its answer. */
export interface ChatStep {
  /** The tool it used… */
  tool?: string;
  /** …and on what (a task's title, a search). */
  about?: string;
  /** Or something it said before going on. */
  say?: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** How things stand, told by the app along with the last user message and
   *  never kept (agent/situation.ts). */
  situation?: string;
  /** Data-URL images, only meaningful on `user` messages (vision input). */
  images?: string[];
  /** Non-image files the user attached (`user` messages only). */
  attachments?: ChatAttachment[];
  /** Tool calls the assistant requested (assistant messages only). */
  toolCalls?: ToolCall[];
  /** What the model thought before those calls (within one run only). */
  reasoning?: string;
  /** The reply exactly as the service sent it, for one that wants it back
   *  unchanged (Claude's thinking blocks; within one run only). */
  raw?: unknown;
  /** Which tool call this message answers (tool messages only). */
  toolCallId?: string;
  /** Wall-clock ms when this message was created. Set by the agent UI for
   *  user / assistant turns so the transcript can render timestamps. */
  at?: number;
  /** Token cost of the model call(s) that produced this assistant message.
   *  Set by the agent UI; aggregated across a multi-step tool-calling run so
   *  the user sees one figure for the whole turn. */
  tokens?: TokenUsage;
  /** Change-set the agent proposed on this turn (assistant messages only).
   *  Persisted with the transcript so the review card stays in the chat log
   *  and survives a view switch — and so the agent can later see what it
   *  proposed. `ChangeOp` is a plain JSON-serialisable union; the type-only
   *  import keeps the AI layer free of any runtime dependency on the agent. */
  ops?: import('@/lib/agent/changeset').ChangeOp[];
  /** Review status of `ops`: null = awaiting the user, then accepted/rejected;
   *  `undone` = accepted, then taken back with the card's undo. */
  opsStatus?: 'accepted' | 'rejected' | 'undone' | null;
  /** Lines taken off the card before it was accepted (agent/approval.ts). */
  left?: string[];
  /** Once accepted: real ids of the top-level tasks it created, so the card
   *  can take the user to them in their own view (docs/ai-agent.md X5). */
  createdIds?: string[];
  /** Once accepted: how to take it back (agent/changeset.ts `undoChangeSet`). */
  undo?: import('@/lib/agent/changeset').UndoStep[];
  /** The proposal was applied without a review (the "global re-estimate"
   *  switch) — the card shows what changed, already accepted. */
  autoApplied?: boolean;
  /** One-tap answers the assistant offered at the end of this turn
   *  (`suggest_replies`) — e.g. the three ways out of an infeasible goal. */
  replies?: string[];
  /** Written by the app itself in the assistant's own conversation, and what it
   *  is about: a later note on the same matter takes its place. */
  key?: string;
  /** Answers to such a note; each note keeps its own. */
  choices?: NoteChoice[];
  /** The answer picked. */
  chosen?: string;
  /** Passages the user quoted (user messages only). */
  quotes?: string[];
  /** Passed on by another tool, and which (agent/inbox.ts; user messages only). */
  via?: string;
  mentions?: ChatMention[];
  /** Assistant messages: what it did before answering, how long it took, and
   *  which model answered. */
  steps?: ChatStep[];
  ms?: number;
  model?: string;
  /** The reply failed: the reason. Shown, never sent to the model. */
  error?: string;
  /** The user stopped it; `content` is what had been written. */
  stopped?: boolean;
}

/** One answer to a note: a change to make, or words to send. */
export interface NoteChoice {
  label: string;
  ops?: import('@/lib/agent/changeset').ChangeOp[];
  say?: string;
}

/** A function the model may call. `parameters` is a JSON Schema object. */
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatResult {
  /** Assistant prose. May be empty when the turn is purely tool calls. */
  content: string;
  /** Tool calls to execute; empty array means the turn is final. */
  toolCalls: ToolCall[];
  /** Token counts reported by the provider for this single call.
   *  `undefined` when the provider doesn't report them. */
  usage?: TokenUsage;
  /** What a thinking model thought; to be handed back with its tool calls. */
  reasoning?: string;
  /** See `ChatMessage.raw`. */
  raw?: unknown;
}

/** A whole turn, tools included, for a provider that runs the loop itself. */
export interface ToolRun {
  messages: ChatMessage[];
  tools: ToolDef[];
  /** Runs one tool call and returns what the model is told. */
  callTool: (call: ToolCall) => Promise<string>;
  signal?: AbortSignal;
  onStreamDelta?: (delta: string) => void;
  onStreamReset?: () => void;
  /** A tool of the provider's own (web search) was used. */
  onOwnTool?: (name: string, args: Record<string, unknown>) => void;
}
export interface ToolRunResult {
  text: string;
  /** The model that answered, when the provider says. */
  model?: string;
  usage?: TokenUsage;
}

export interface AIProvider {
  /** Present when the provider drives the model-and-tools loop itself (Claude
   *  Code); `runAgent` then hands it the turn instead of looping over `chat`. */
  run?: (o: ToolRun) => Promise<ToolRunResult>;
  /** Look something up online with the service's own search, where it has one.
   *  It is told the query and nothing else. */
  search?: (query: string, signal?: AbortSignal) => Promise<string>;
  /** False when unconfigured (no API key) — UI shows a setup hint instead. */
  isAvailable(): boolean;
  /** A short human label for the active model, shown in the UI. */
  describe(): string;
  chat(opts: {
    messages: ChatMessage[];
    tools?: ToolDef[];
    signal?: AbortSignal;
    /** When provided, the provider streams the response (SSE) and calls this
     *  with each incremental prose chunk as it arrives, so the UI can render
     *  the answer token-by-token instead of waiting for the whole completion.
     *  The returned `ChatResult` is still the complete turn. Providers that
     *  can't stream may ignore this and resolve once. */
    onContentDelta?: (delta: string) => void;
  }): Promise<ChatResult>;
}
