import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileText, Globe2, Loader2, Maximize2, Mic, Minimize2, Paperclip, Send, Sparkles, Square, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { format, isSameDay } from 'date-fns';
import clsx from 'clsx';
import ReactMarkdown from 'react-markdown';
import { MarkdownLink } from '@/components/MarkdownLink';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { normaliseDisplayMath } from '@/lib/markdownMath';
import type { StackEvent, Task, TaskRelation, TimeBlock, ViewKey } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { store } from '@/db';
import { aiProvider, apiProvider } from '@/lib/ai';
import { aiErrorText } from '@/lib/ai/errors';
import { canUseClaude, claudeState, setAiSource, useAiSource } from '@/lib/ai/source';
import { Select } from '@/components/ui/Select';
import { formatTokens, tokensBreakdown, type ChatAttachment, type ChatMessage, type TokenUsage } from '@/lib/ai/provider';
import { prettyBytes, readPickedFile } from '@/lib/agent/attachments';
import { buildOnboardingPrompt, buildSystemPrompt, runAgent, stampMessageTimes } from '@/lib/agent/loop';
import { createToolContext } from '@/lib/agent/tools';
import { applyChangeSetWithUndo, topLevelCreated, undoChangeSet, type ChangeOp } from '@/lib/agent/changeset';
import { slotLabelOf } from '@/lib/schedule';
import { placeProposal, withPlacement } from '@/lib/agent/placement';
import { computeLeafHeights, graphMeasureFont } from '@/lib/graphSettle';
import { loadTitleHeightCache } from '@/lib/graphTitleHeightCache';
import { BASIC_VIEWS } from '@/lib/modules';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { summarizeConversation } from '@/lib/agent/summarize';
import {
  CHAT_KEY,
  SUMMARY_KEY,
  cacheSummary,
  cachedChat,
  onPendingDecided,
  publishPending,
} from '@/lib/agent/pendingProposal';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useAgentMemory } from '@/hooks/useAgentMemory';
import { speechErrorText, useSpeechRecognition } from '@/hooks/useSpeechRecognition';
import { useT } from '@/lib/i18n';
import { ChangeSetReview } from '../agent/ChangeSetReview';
import { tip } from '@/components/ui/tip';

const MAX_STORED = 120;
/** Nonce of the last auto-sent draft (see the draft effect). */
let sentDraftNonce: number | null = null;
const TTS_KEY = 'certain.agentSpeak.v1';
/** Hard safety cap on how many trailing prose messages ever go in a request. */
const SEND_WINDOW = 24;
/** Rolling summary: persisted markdown of the conversation older than the live
 *  tail, plus how many leading transcript messages it already covers. */
/** Fold older messages into the summary once the un-summarized tail exceeds
 *  this; after a fold, `SUMMARY_KEEP` recent messages stay verbatim. */
const SUMMARY_TRIGGER = 28;
const SUMMARY_KEEP = 16;

/**
 * Keep the transcript to clean prose only — user messages and assistant
 * replies, dropping tool-call plumbing and any `toolCalls`/`toolCallId`
 * fields. This is what we persist, display, and re-send, so the history stays
 * small and always valid for the API (no orphan tool calls).
 */
/** Render a message's wall-clock time. Today → HH:mm; other days →
 *  MM-dd HH:mm so the user can tell a stale thread apart from this morning. */
function formatMessageTime(at: number): string {
  const now = Date.now();
  return isSameDay(at, now) ? format(at, 'HH:mm') : format(at, 'MM-dd HH:mm');
}

function sanitizeTokens(t: unknown): TokenUsage | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const obj = t as Record<string, unknown>;
  const prompt = Number(obj.prompt);
  const completion = Number(obj.completion);
  const total = Number(obj.total);
  if (!Number.isFinite(total) || total <= 0) return undefined;
  const cached = Number(obj.cached);
  return {
    prompt: Number.isFinite(prompt) ? prompt : 0,
    completion: Number.isFinite(completion) ? completion : 0,
    total,
    ...(obj.cached !== undefined && Number.isFinite(cached) ? { cached } : {}),
  };
}

function sanitizeTranscript(arr: unknown): ChatMessage[] {
  if (!Array.isArray(arr)) return [];
  const out: ChatMessage[] = [];
  for (const m of arr as ChatMessage[]) {
    if (!m || typeof m !== 'object') continue;
    const at = typeof m.at === 'number' ? m.at : undefined;
    if (m.role === 'user' && (m.content || m.images?.length || m.attachments?.length)) {
      out.push({
        role: 'user',
        content: m.content ?? '',
        images: m.images,
        attachments: m.attachments,
        at,
      });
    } else if (m.role === 'assistant' && (m.content || m.ops?.length)) {
      const tokens = sanitizeTokens((m as { tokens?: unknown }).tokens);
      const ops = Array.isArray(m.ops) && m.ops.length > 0 ? m.ops : undefined;
      const opsStatus = ops
        ? m.opsStatus === 'accepted' || m.opsStatus === 'rejected'
          ? m.opsStatus
          : null
        : undefined;
      const status = ops
        ? m.opsStatus === 'accepted' || m.opsStatus === 'rejected' || m.opsStatus === 'undone'
          ? m.opsStatus
          : null
        : undefined;
      const createdIds =
        Array.isArray(m.createdIds) && m.createdIds.every((x) => typeof x === 'string') ? m.createdIds : undefined;
      const undo = Array.isArray(m.undo) && m.undo.length > 0 ? m.undo : undefined;
      const replies =
        Array.isArray(m.replies) && m.replies.every((x) => typeof x === 'string') && m.replies.length ? m.replies : undefined;
      out.push({
        role: 'assistant',
        content: m.content ?? '',
        at,
        tokens,
        ops,
        opsStatus: status ?? opsStatus,
        createdIds,
        ...(undo ? { undo } : {}),
        ...(m.autoApplied ? { autoApplied: true } : {}),
        ...(replies ? { replies } : {}),
      });
    }
  }
  return out;
}


/**
 * Memoised Markdown renderer for an assistant bubble. ReactMarkdown + KaTeX is
 * the single most expensive thing in the view; without this, every keystroke
 * in the composer (which lives in the parent's state) re-parsed every message
 * in the transcript, making typing visibly laggy on a long thread. `memo`
 * compares the `content` prop only — typing never changes a past message, so
 * the markdown is reused untouched.
 */
const MarkdownMessage = memo(function MarkdownMessage({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{ a: MarkdownLink }}
    >
      {normaliseDisplayMath(content)}
    </ReactMarkdown>
  );
});

export function TaskAgentView({
  tasks,
  relations,
  index,
  blocks,
  onChange,
  onSelectTask,
  onMinimize,
  onMaximize,
  onShowInGraph,
  onShowTasks,
  views,
  draft,
  stackEvents,
}: {
  tasks: Task[];
  relations: TaskRelation[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  /** The stack's event stream, so the assistant can read the campaign. */
  stackEvents?: StackEvent[];
  onChange: () => Promise<void> | void;
  /** Open a task's detail panel — wired by App so the review card's task
   *  code-blocks are clickable. */
  onSelectTask?: (taskId: string) => void;
  /** When provided, the header shows a "minimise to floating dock" button.
   *  Wired by App.tsx when the view is rendered full-screen. */
  onMinimize?: () => void;
  /** When provided, the header shows a "restore from floating dock" button.
   *  Wired by App.tsx when the view is rendered inside `AgentFloatingDock`. */
  onMaximize?: () => void;
  /** Review the pending proposal on the relation graph (ghost nodes). Wired by
   *  App: switches to the graph, docks the chat, centres on the proposal. */
  onShowInGraph?: () => void;
  /** Open one of the user's views on the given tasks (hand-over after an
   *  accepted plan, docs/ai-agent.md X5). */
  onShowTasks?: (view: ViewKey, ids: string[]) => void;
  /** The user's modules — which views the hand-over can offer. */
  views?: readonly ViewKey[];
  /** Text to put in the composer (a new nonce = a new hand-off); `send` sends
   *  it straight away (a one-tap ask from elsewhere in the app). */
  draft?: { text: string; nonce: number; send?: boolean } | null;
}) {
  const t = useT();
  const { prefs: appPrefs, update: updateAppPrefs } = useAppPrefs();
  const onboarding = !appPrefs.onboarded;
  const { options: typeOptions } = useTaskTypes();
  const { memory } = useAgentMemory();
  const aiSource = useAiSource();
  const available = aiProvider.isAvailable();

  // Chat transcript + rolling summary live in IndexedDB (Dexie kv table)
  // because a single conversation now carries image data URLs and extracted
  // PDF / Word text — both easily push past localStorage's 5 MB quota. The
  // first run after upgrading also migrates whatever was in localStorage so
  // existing transcripts aren't lost.
  //
  // The view is unmounted whenever you leave it, so it starts from the
  // in-memory copy (`cachedChat`) when there is one: the history is on screen
  // from the first frame instead of an empty chat that fills in a moment later.
  const [cached] = useState(cachedChat);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    cached ? sanitizeTranscript(cached.messages) : [],
  );
  const [summary, setSummary] = useState(cached?.summary?.summary ?? '');
  const [summarizedCount, setSummarizedCount] = useState(cached?.summary?.count ?? 0);
  // Don't write back to Dexie before the initial load resolves — otherwise a
  // mount-then-immediate-render cycle would persist an empty [] on top of the
  // real transcript still being read. Until then the empty-chat screen stays
  // hidden too, so it never flashes over a history that is still loading.
  const loadedRef = useRef(cached !== null);
  const [loaded, setLoaded] = useState(cached !== null);
  // The welcome card shows until the user writes something in this setup
  // round (a replay keeps the old transcript above it).
  const replaySince = appPrefs.replay?.since ?? 0;
  const showWelcome =
    onboarding && loaded && !messages.some((m) => m.role === 'user' && (m.at ?? 0) > replaySince);
  useEffect(() => {
    if (cached) return;
    let alive = true;
    void (async () => {
      let loadedMessages: ChatMessage[] | undefined;
      let loadedSummary: { summary?: unknown; count?: unknown } | undefined;
      try {
        loadedMessages = await store.getKV<ChatMessage[]>(CHAT_KEY);
        loadedSummary = await store.getKV<{ summary?: unknown; count?: unknown }>(SUMMARY_KEY);
      } catch {
        /* swallow */
      }
      // One-shot migration from the old localStorage backing — only run when
      // Dexie is empty so re-runs after a clear don't resurrect anything.
      if (!loadedMessages && typeof window !== 'undefined') {
        try {
          const rawChat = window.localStorage.getItem(CHAT_KEY);
          if (rawChat) {
            loadedMessages = sanitizeTranscript(JSON.parse(rawChat));
            await store.setKV(CHAT_KEY, loadedMessages);
            window.localStorage.removeItem(CHAT_KEY);
          }
          const rawSum = window.localStorage.getItem(SUMMARY_KEY);
          if (rawSum) {
            loadedSummary = JSON.parse(rawSum) as { summary?: unknown; count?: unknown };
            await store.setKV(SUMMARY_KEY, loadedSummary);
            window.localStorage.removeItem(SUMMARY_KEY);
          }
        } catch {
          /* swallow */
        }
      }
      if (!alive) return;
      if (loadedMessages) setMessages(sanitizeTranscript(loadedMessages));
      if (loadedSummary) {
        if (typeof loadedSummary.summary === 'string') setSummary(loadedSummary.summary);
        if (typeof loadedSummary.count === 'number') {
          setSummarizedCount(Math.max(0, loadedSummary.count));
        }
      }
      loadedRef.current = true;
      setLoaded(true);
    })();
    return () => {
      alive = false;
    };
  }, [cached]);
  // Persist transcript on every change once the initial load has resolved.
  // Writes are fire-and-forget; Dexie serialises them so a fast typist can't
  // race themselves.
  useEffect(() => {
    if (!loadedRef.current) return;
    void store.setKV(CHAT_KEY, messages.slice(-MAX_STORED));
    // The graph shows the undecided proposal as ghost nodes — keep it current.
    publishPending(messages);
  }, [messages]);
  // A proposal accepted / rejected on the graph: mirror it here, or this
  // view's next save would write the stale "awaiting" status back.
  useEffect(
    () =>
      onPendingDecided((at, status, createdIds, undo) =>
        setMessages((prev) =>
          prev.map((m) =>
            m.role === 'assistant' && m.at === at
              ? {
                  ...m,
                  opsStatus: status,
                  ...(createdIds?.length ? { createdIds } : {}),
                  ...(undo?.length ? { undo } : {}),
                }
              : m,
          ),
        ),
      ),
    [],
  );
  const persistSummary = (s: string, count: number) => {
    setSummary(s);
    setSummarizedCount(count);
    cacheSummary(s, count);
    void store.setKV(SUMMARY_KEY, { summary: s, count });
  };

  const [input, setInput] = useState('');
  // Live prose buffer while the model streams its answer; cleared once the
  // final message is committed to the transcript.
  const [streamText, setStreamText] = useState('');
  // Mirrors of the streaming buffer / the run's abort switch, for the stop
  // button: stopping keeps whatever had already streamed in.
  const streamTextRef = useRef('');
  useEffect(() => {
    streamTextRef.current = streamText;
  }, [streamText]);
  const abortRef = useRef<AbortController | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  // One-line warning surfaced under the composer chips when a pick is rejected
  // (oversize, read error). Auto-clears on the next successful pick / send.
  const [pickError, setPickError] = useState<string | null>(null);
  // Visible drop-target highlight on the composer while a file drag is over it.
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  // "AI 全局估时" toggle — when on, the next send routes to a global
  // re-estimate flow: the agent treats the whole task graph as context and
  // its proposed changes are auto-applied (no review card), since the user
  // has already narrated their progress in the message itself. Resets after
  // each send so the user doesn't accidentally auto-apply a casual message.
  const [globalEstimate, setGlobalEstimate] = useState(false);

  // Read-aloud (TTS) — speak the assistant's reply via the browser's built-in
  // speech synthesis. Feature-detected + persisted.
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [speakReplies, setSpeakReplies] = useState(() => {
    try {
      return window.localStorage.getItem(TTS_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(TTS_KEY, speakReplies ? '1' : '0');
    } catch {
      /* swallow */
    }
  }, [speakReplies]);
  const speak = (text: string) => {
    if (!ttsSupported || !text) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch {
      /* swallow */
    }
  };

  // Voice input — Web Speech API fills the composer live while listening.
  const baseInputRef = useRef('');
  const {
    supported: micSupported,
    listening,
    error: micError,
    start: startMic,
    stop: stopMic,
  } = useSpeechRecognition({ onTranscript: (text) => setInput(baseInputRef.current + text) });
  const toggleMic = () => {
    if (listening) {
      stopMic();
      return;
    }
    baseInputRef.current = input ? `${input.replace(/\s*$/, '')} ` : '';
    startMic();
  };

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Opening the view lands on the newest message at once (before paint);
  // only later changes — a new message, streaming text — glide down.
  const scrolledOnceRef = useRef(false);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!scrolledOnceRef.current) {
      if (messages.length === 0) return;
      scrolledOnceRef.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, streamText]);

  const taRef = useRef<HTMLTextAreaElement | null>(null);
  // A draft that asks to be sent waits for the transcript to load, then goes
  // out once — keyed by its nonce at module level, because the chat can be
  // re-mounted (full screen ↔ floating dock) with the same draft still set.
  useEffect(() => {
    if (!draft) return;
    if (draft.send) {
      if (!loaded || busy || sentDraftNonce === draft.nonce) return;
      sentDraftNonce = draft.nonce;
      void send(draft.text);
      return;
    }
    setInput(draft.text);
    setTimeout(() => taRef.current?.focus(), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, loaded, busy]);
  const startReflect = (period: 'morning' | 'afternoon' | 'evening') => {
    setInput(t(`agent.reflect.${period}`));
    setTimeout(() => taRef.current?.focus(), 0);
  };

  const fileRef = useRef<HTMLInputElement | null>(null);
  /**
   * Route a batch of picked / pasted / dropped files into the composer.
   * Images land in `images` (sent through the vision channel); text-readable
   * files become attachments with inlined contents; binary files become
   * metadata-only attachments. Rejections (oversize, read errors) surface as a
   * one-line warning under the chips so the user knows what didn't take.
   */
  const handlePickedFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setPickError(null);
    const errors: string[] = [];
    const nextImages: string[] = [];
    const nextAttachments: ChatAttachment[] = [];
    for (const file of files) {
      const res = await readPickedFile(file);
      if (res.kind === 'image') nextImages.push(res.dataUrl);
      else if (res.kind === 'attachment') nextAttachments.push(res.attachment);
      else if (res.kind === 'too-large')
        errors.push(t('agent.attach.tooLarge', { name: res.name, cap: prettyBytes(res.cap) }));
      else errors.push(t('agent.attach.readError', { name: res.name, msg: res.message }));
    }
    if (nextImages.length) setImages((prev) => [...prev, ...nextImages]);
    if (nextAttachments.length) setAttachments((prev) => [...prev, ...nextAttachments]);
    if (errors.length) setPickError(errors.join(' · '));
  };

  const send = async (override?: string) => {
    if (busy) return;
    if (listening) stopMic();
    const text = (override ?? input).trim();
    if (!text && images.length === 0 && attachments.length === 0) return;
    // Snapshot + reset the global-estimate toggle here, so a slow agent run
    // can't be "promoted to auto-apply" by toggling it mid-flight.
    const globalMode = globalEstimate;
    setGlobalEstimate(false);
    // Prepend the global-estimate instruction so the user's prose lands as
    // "what I've been doing since last estimate"; the framing tells the agent
    // it can confidently push Progress + estimate updates across the graph.
    const composed = globalMode
      ? `${t('agent.reflect.global')}\n\n${text}`
      : text;
    const userMsg: ChatMessage = {
      role: 'user',
      content: composed,
      images: images.length ? images : undefined,
      attachments: attachments.length ? attachments : undefined,
      at: Date.now(),
    };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput('');
    setImages([]);
    setAttachments([]);
    setPickError(null);
    setBusy(true);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const ctx = createToolContext({
        tasks,
        index,
        typeOptions,
        blocks,
        modules: appPrefs.modules.views,
        moduleLabel: (k) => t(k),
        stackEvents,
        tuning: {
          dailyHours: appPrefs.stackTuning.dailyHours,
          fallbackEstimateMin: appPrefs.stackTuning.fallbackEstimateMin,
          versionGapMs: appPrefs.stackTuning.versionGapMin * 60_000,
          paceDays: appPrefs.daily.paceDays,
          deviationDays: appPrefs.daily.deviationDays,
        },
        scheduleSlots: appPrefs.scheduleView.slots,
        slotLabel: (s) => slotLabelOf(s, t),
      });

      // Long-conversation handling: once the un-summarized tail grows past the
      // trigger, fold the oldest chunk into a rolling summary (one extra call,
      // only occasionally) and keep the recent tail verbatim. The summary rides
      // in the system prompt; durable facts still come from long-term memory.
      let curSummary = summary;
      let curCount = summarizedCount;
      if (history.length - curCount > SUMMARY_TRIGGER) {
        const fold = history.slice(curCount, history.length - SUMMARY_KEEP);
        try {
          curSummary = await summarizeConversation(aiProvider, curSummary, fold);
          curCount = history.length - SUMMARY_KEEP;
          persistSummary(curSummary, curCount);
        } catch {
          /* summarization failed — fall back to plain windowing below */
        }
      }

      const sysContent =
        buildSystemPrompt(typeOptions, memory) +
        (onboarding ? `\n\n${buildOnboardingPrompt()}` : '') +
        (curSummary.trim() ? `\n\n=== 这段对话更早部分的摘要 ===\n${curSummary.trim()}` : '');
      const sys: ChatMessage = { role: 'system', content: sysContent };
      // Send the un-summarized tail (capped by SEND_WINDOW as a safety net);
      // tool plumbing from this run stays internal to runAgent.
      const tail = history.slice(curCount);
      const windowed = tail.length > SEND_WINDOW ? tail.slice(-SEND_WINDOW) : tail;
      const result = await runAgent({
        provider: aiProvider,
        // Each user message carries its own send time; the system prompt
        // stays clock-free so the provider's prefix cache can hit.
        messages: stampMessageTimes([sys, ...windowed]),
        ctx,
        signal: abort.signal,
        // Stream the answer token-by-token into a live buffer. `onStreamReset`
        // fires before each model call so intermediate tool-call steps don't
        // leave partial text behind.
        onStreamReset: () => setStreamText(''),
        onStreamDelta: (delta) => setStreamText((prev) => prev + delta),
      });
      setStreamText('');
      const reply = result.text.trim();
      // The whole run's token cost is reported on the FIRST assistant message
      // we push for this turn, so it lands next to the visible reply (or the
      // auto-applied confirmation when there's no prose). Subsequent messages
      // from the same run (e.g. an apply-failed warning) don't repeat it.
      let tokensAttached = false;
      const withTokens = <M extends ChatMessage>(m: M): M => {
        if (tokensAttached || !result.usage) return m;
        tokensAttached = true;
        return { ...m, tokens: result.usage };
      };
      const hasOps = result.ops.length > 0;
      const replies = ctx.replies.length ? { replies: [...ctx.replies] } : {};
      if (hasOps && globalMode) {
        // Auto-apply path: the user already justified the changes in their
        // message, so we skip the review card and commit straight to the
        // store — but the card still shows, already accepted, so the user
        // sees exactly what changed and can undo it (2.7 auto-apply 汇总).
        try {
          const { undo } = await applyChangeSetWithUndo(result.ops);
          await onChange();
          setMessages([
            ...history,
            withTokens({
              role: 'assistant',
              content: reply
                ? `${reply}\n\n${t('agent.reflect.globalApplied', { n: String(result.ops.length) })}`
                : t('agent.reflect.globalApplied', { n: String(result.ops.length) }),
              at: Date.now(),
              ops: result.ops,
              opsStatus: 'accepted',
              autoApplied: true,
              ...(undo.length ? { undo } : {}),
              ...replies,
            }),
          ]);
        } catch (e) {
          setMessages([
            ...history,
            withTokens({
              role: 'assistant',
              content: `⚠️ ${t('agent.applyFailed')}: ${e instanceof Error ? e.message : String(e)}`,
              at: Date.now(),
            }),
          ]);
        }
      } else if (reply || hasOps) {
        // Normal turn: one assistant message carries the prose (may be empty
        // when the turn was purely a proposal) AND the proposed ops. Embedding
        // the ops in the transcript means the review card persists with the
        // chat — it survives a view switch and stays in the log for the agent
        // to look back on. `opsStatus` starts null = awaiting the user.
        setMessages([
          ...history,
          withTokens({
            role: 'assistant',
            content: reply,
            at: Date.now(),
            ops: hasOps ? result.ops : undefined,
            opsStatus: hasOps ? null : undefined,
            ...replies,
          }),
        ]);
      } else {
        // Neither prose nor ops — surface a one-liner so the user knows the
        // turn finished (usually the model hit `maxSteps` while tool-calling
        // or returned empty content).
        setMessages([
          ...history,
          withTokens({ role: 'assistant', content: `⚠️ ${t('agent.emptyReply')}`, at: Date.now() }),
        ]);
      }
      if (speakReplies) speak(reply);
    } catch (e) {
      // Stopped by the user: keep what had streamed so far, say it stopped.
      const stopped = abort.signal.aborted;
      const partial = streamTextRef.current.trim();
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: stopped
            ? `${partial ? `${partial}\n\n` : ''}${t('agent.stopped')}`
            : `⚠️ ${aiErrorText(t, e)}`,
          at: Date.now(),
        },
      ]);
    } finally {
      abortRef.current = null;
      setStreamText('');
      setBusy(false);
    }
  };
  const stop = () => abortRef.current?.abort();

  // Apply / reject the ops embedded in message `idx`. The status lives on the
  // message itself (persisted with the transcript), so the review card locks
  // into its summary state and stays in the log after the action.
  const applyMessageOps = async (idx: number, ops: ChangeOp[]) => {
    setBusy(true);
    try {
      // New tasks land where the graph's ghost preview showed them: laid out
      // by code from the canvas as it is now (docs/ai-agent.md X6).
      const placed = withPlacement(
        ops,
        placeProposal(ops, tasks, relations, (arr) => computeLeafHeights(arr, graphMeasureFont()), loadTitleHeightCache()),
      );
      const { idMap, undo } = await applyChangeSetWithUndo(placed);
      const createdIds = topLevelCreated(placed, idMap);
      await onChange();
      setMessages((prev) =>
        prev.map((m, i) =>
          i === idx
            ? {
                ...m,
                opsStatus: 'accepted',
                ...(createdIds.length ? { createdIds } : {}),
                ...(undo.length ? { undo } : {}),
              }
            : m,
        ),
      );
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `⚠️ ${t('agent.applyFailed')}: ${e instanceof Error ? e.message : String(e)}` },
      ]);
    } finally {
      setBusy(false);
    }
  };
  const rejectMessageOps = (idx: number) => {
    setMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, opsStatus: 'rejected' } : m)));
  };
  // Take an accepted card back (2.7): replay its undo log, mark it undone.
  const undoMessageOps = async (idx: number) => {
    const m = messages[idx];
    if (!m?.undo?.length) return;
    setBusy(true);
    try {
      await undoChangeSet(m.undo);
      await onChange();
      setMessages((prev) =>
        prev.map((x, i) => (i === idx ? { ...x, opsStatus: 'undone', undo: undefined, createdIds: undefined } : x)),
      );
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `⚠️ ${e instanceof Error ? e.message : String(e)}`, at: Date.now() },
      ]);
    } finally {
      setBusy(false);
    }
  };
  // Quick replies hang under the newest assistant turn only, while nobody
  // has answered it yet.
  const lastIdx = messages.length - 1;
  const quickReplies =
    !busy && messages[lastIdx]?.role === 'assistant' ? messages[lastIdx]!.replies ?? [] : [];

  const clearChat = () => {
    if (ttsSupported) window.speechSynthesis.cancel();
    setMessages([]);
    persistSummary('', 0);
  };

  // Only user prose and non-empty assistant turns are shown; tool plumbing and
  // empty tool-call turns stay hidden. Carry each message's original index so
  // per-message actions (apply/reject the embedded ops) can target it in the
  // full `messages` array.
  const visible = useMemo(
    () =>
      messages
        .map((m, idx) => ({ m, idx }))
        .filter(
          ({ m }) =>
            (m.role === 'user' && (m.content || m.images?.length || m.attachments?.length)) ||
            (m.role === 'assistant' && (m.content || m.ops?.length)),
        ),
    [messages],
  );

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--color-border)] bg-[var(--color-bg)]">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={16} className="text-[var(--color-accent)] shrink-0" />
          <span className="text-body font-medium">{t('agent.title')}</span>
          {canUseClaude() ? (
            <div data-ai-switch className="min-w-0">
              <Select
                compact
                value={aiSource}
                onChange={setAiSource}
                options={[
                  { value: 'claude', label: 'Claude Code', hint: t(`ai.claude.${claudeState()}`) },
                  {
                    value: 'api',
                    label: 'API',
                    hint: apiProvider.isAvailable() ? apiProvider.describe() : t('ai.api.none'),
                  },
                ]}
              />
            </div>
          ) : available && (
            <span className="text-caption text-[var(--color-fg-dim)] truncate">· {aiProvider.describe()}</span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {ttsSupported && (
            <button
              onClick={() => {
                if (speakReplies) window.speechSynthesis.cancel();
                setSpeakReplies((v) => !v);
              }}
              className={clsx(
                'flex items-center gap-1 rounded-md px-2 py-1 text-label transition-colors',
                speakReplies
                  ? 'text-[var(--color-accent)] bg-[var(--color-accent)]/10'
                  : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
              )}
              {...tip(t(speakReplies ? 'agent.voice.readOn' : 'agent.voice.readOff'))}
            >
              {speakReplies ? <Volume2 size={13} /> : <VolumeX size={13} />}
            </button>
          )}
          {messages.length > 0 && (
            <button
              onClick={clearChat}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              {...tip(t('agent.clear'))}
            >
              <Trash2 size={13} />
            </button>
          )}
          {onMinimize && (
            <button
              onClick={onMinimize}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              {...tip(t('agent.minimise'))}
            >
              <Minimize2 size={13} />
            </button>
          )}
          {onMaximize && (
            <button
              onClick={onMaximize}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              {...tip(t('agent.maximise'))}
            >
              <Maximize2 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Message stream */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {!available && (
          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-3 py-2.5 text-label text-[var(--color-fg-dim)] leading-relaxed">
            {aiSource === 'claude' ? t(`ai.claude.${claudeState()}Help`) : t('agent.notConfigured')}
          </div>
        )}

        {visible.length === 0 && available && loaded && !onboarding && (
          <div className="flex h-full min-h-[40vh] flex-col items-center justify-center gap-2 text-center text-[var(--color-fg-dim)]">
            <Sparkles size={28} className="opacity-50" />
            <div className="text-body">{t('agent.emptyTitle')}</div>
            <div className="text-label max-w-md">{t('agent.emptyHint')}</div>
          </div>
        )}

        {visible.map(({ m, idx }) => (
          <div
            key={idx}
            className={clsx(
              'flex flex-col gap-0.5',
              m.role === 'user' ? 'items-end' : 'items-start',
            )}
          >
            {(m.content || m.images?.length || m.attachments?.length) && (
              <div
                className={clsx(
                  'max-w-[80%] rounded-2xl px-3.5 py-2 text-body leading-relaxed break-words',
                  m.role === 'user'
                    // User bubble keeps whitespace-pre-wrap so what they typed
                    // (line breaks, leading spaces) renders as-is.
                    ? 'bg-[var(--color-accent)]/15 text-[var(--color-fg)] whitespace-pre-wrap'
                    // Assistant bubble renders markdown via the shared
                    // `.markdown-body` styles (headings, lists, code, tables,
                    // blockquotes — same look as the AI-estimate proposal
                    // panel).
                    : 'bg-[var(--color-bg-elev)] text-[var(--color-fg)] border border-[var(--color-border)] markdown-body',
                )}
              >
                {m.images && m.images.length > 0 && (
                  <div className="mb-1.5 flex flex-wrap gap-1.5">
                    {m.images.map((src, j) => (
                      <img
                        key={j}
                        src={src}
                        alt=""
                        className="h-20 w-20 rounded-md object-cover border border-[var(--color-border)]"
                      />
                    ))}
                  </div>
                )}
                {m.attachments && m.attachments.length > 0 && (
                  <div className="mb-1.5 flex flex-col gap-1">
                    {m.attachments.map((a, j) => (
                      <div
                        key={j}
                        className="flex items-center gap-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)]/40 px-2 py-1 text-label"
                        {...tip(a.text === undefined ? t('agent.attach.binaryHint') : undefined)}
                      >
                        <FileText size={14} className="shrink-0 text-[var(--color-fg-dim)]" />
                        <span className="truncate">{a.name}</span>
                        <span className="ml-auto shrink-0 text-micro tabular-nums text-[var(--color-fg-dim)]">
                          {prettyBytes(a.size)}
                          {a.text === undefined && ` · ${t('agent.attach.binaryTag')}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {m.content &&
                  (m.role === 'assistant' ? (
                    <MarkdownMessage content={m.content} />
                  ) : (
                    m.content
                  ))}
              </div>
            )}
            {/* Proposed-changes card embedded in the transcript: persists with
             *  the chat (survives view switch) and stays in the log. */}
            {m.role === 'assistant' && m.ops && m.ops.length > 0 && (
              <div className="w-full max-w-[80%]">
                <ChangeSetReview
                  ops={m.ops}
                  tasks={tasks}
                  index={index}
                  applied={m.opsStatus ?? null}
                  autoApplied={m.autoApplied}
                  busy={busy}
                  onApply={(ops) => void applyMessageOps(idx, ops)}
                  onReject={() => rejectMessageOps(idx)}
                  onUndo={m.opsStatus === 'accepted' && m.undo?.length ? () => void undoMessageOps(idx) : undefined}
                  onSelectTask={onSelectTask}
                  onShowInGraph={views?.includes('graph') ? onShowInGraph : undefined}
                  createdIds={m.createdIds}
                  views={views}
                  onShowTasks={onShowTasks}
                />
              </div>
            )}
            {idx === lastIdx && quickReplies.length > 0 && (
              <div className="flex max-w-[80%] flex-wrap gap-1.5 pt-1">
                {quickReplies.map((r) => (
                  <button
                    key={r}
                    onClick={() => void send(r)}
                    className="rounded-full border border-[var(--color-accent)]/50 bg-[var(--color-accent)]/8 px-2.5 py-1 text-left text-label text-[var(--color-fg)] transition-colors hover:bg-[var(--color-accent)]/15"
                  >
                    {r}
                  </button>
                ))}
              </div>
            )}
            {(m.at !== undefined || m.tokens) && (
              <span className="flex items-center gap-1.5 text-micro text-[var(--color-fg-dim)] tabular-nums px-1">
                {m.at !== undefined && <span>{formatMessageTime(m.at)}</span>}
                {m.tokens && (
                  <span
                    {...tip(tokensBreakdown(t, m.tokens))}
                    className="rounded bg-[var(--color-bg-elev)] border border-[var(--color-border)] px-1 leading-tight"
                  >
                    {t('agent.tokensChip', { n: formatTokens(m.tokens.total) })}
                  </span>
                )}
              </span>
            )}
          </div>
        ))}

        {/* First-run welcome (docs/ai-agent.md C0). On a fresh install it is
         *  the whole screen; on a replay from Settings it sits under the
         *  existing transcript until the user writes. */}
        {showWelcome && (
          <div className="mx-auto flex min-h-[40vh] max-w-lg flex-col items-center justify-center gap-3 text-center">
            <Sparkles size={28} className="text-[var(--color-accent)]" />
            <div className="text-heading font-medium text-[var(--color-fg)]">{t('agent.welcome.title')}</div>
            <div className="text-body leading-relaxed text-[var(--color-fg-dim)]">{t('agent.welcome.body')}</div>
            {available && (
              <div className="mt-1 flex flex-col items-stretch gap-1.5 self-stretch">
                {(['student', 'learn', 'procrastinate'] as const).map((k) => (
                  <button
                    key={k}
                    onClick={() => void send(t(`agent.welcome.starter.${k}`))}
                    disabled={busy}
                    className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-3 py-2 text-left text-body text-[var(--color-fg)] transition-colors hover:border-[var(--color-accent)]/60 hover:bg-[var(--color-bg-hover)] disabled:opacity-40"
                  >
                    {t(`agent.welcome.starter.${k}`)}
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={() =>
                updateAppPrefs({
                  modules: { views: appPrefs.replay?.views ?? BASIC_VIEWS },
                  onboarded: true,
                  replay: undefined,
                })
              }
              className="mt-1 text-label text-[var(--color-fg-dim)] underline-offset-2 hover:text-[var(--color-fg)] hover:underline"
            >
              {t(appPrefs.replay ? 'agent.welcome.restore' : 'agent.welcome.skip')}
            </button>
          </div>
        )}

        {/* Live streaming bubble — the answer as it arrives, token by token.
         *  Plain text (not markdown) while streaming so re-rendering per token
         *  stays cheap; the committed message re-renders as markdown once. A
         *  solid caret signals it's still being written (still, not blinking:
         *  an endless pulse repaints every frame — the text growing already
         *  shows it's live). */}
        {busy && streamText && (
          <div className="flex flex-col gap-0.5 items-start">
            <div className="max-w-[80%] rounded-2xl px-3.5 py-2 text-body leading-relaxed break-words whitespace-pre-wrap bg-[var(--color-bg-elev)] text-[var(--color-fg)] border border-[var(--color-border)]">
              {streamText}
              <span className="ml-0.5 inline-block h-3.5 w-1.5 -mb-0.5 bg-[var(--color-fg-dim)]" />
            </div>
          </div>
        )}

        {busy && !streamText && (
          <div className="flex items-center gap-2 text-label text-[var(--color-fg-dim)]">
            <Loader2 size={14} className="animate-spin" />
            {t('agent.thinking')}
          </div>
        )}
      </div>

      {/* Composer — wraps in onDrag handlers so the user can drop files
       *  anywhere in this region; `dragOver` lights up the input frame so the
       *  drop target is obvious. */}
      <div
        className="border-t border-[var(--color-border)] bg-[var(--color-bg)] p-3"
        onDragOver={(e) => {
          if (!available || busy) return;
          // Only treat drags that actually carry files as a file drop —
          // otherwise text drags into the textarea behave normally.
          if (e.dataTransfer.types?.includes('Files')) {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          // The leave fires for child boundaries too — only clear when the
          // cursor truly left the composer.
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragOver(false);
        }}
        onDrop={(e) => {
          if (!available || busy) return;
          const files = e.dataTransfer.files;
          if (files && files.length > 0) {
            e.preventDefault();
            setDragOver(false);
            void handlePickedFiles(Array.from(files));
          }
        }}
      >
        {/* The daily-review shortcuts mean nothing to someone who just opened
         *  the app — they appear once the first conversation is done. */}
        {available && !onboarding && (
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-caption text-[var(--color-fg-dim)]">{t('agent.chips.label')}</span>
            {(['morning', 'evening', 'audit'] as const).map((k) => (
              <button
                key={k}
                onClick={() => void send(t(`agent.ask.${k}`))}
                disabled={busy}
                className="rounded-full border border-[var(--color-border)] px-2 py-0.5 text-caption text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40"
              >
                {t(`agent.chips.${k}`)}
              </button>
            ))}
          </div>
        )}
        {available && !onboarding && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className="text-caption text-[var(--color-fg-dim)]">{t('agent.reflect.label')}</span>
            {(['morning', 'afternoon', 'evening'] as const).map((p) => (
              <button
                key={p}
                onClick={() => startReflect(p)}
                disabled={busy}
                className="rounded-full border border-[var(--color-border)] px-2 py-0.5 text-caption text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40"
              >
                {t(`agent.reflect.${p}Chip`)}
              </button>
            ))}
            {/* Toggle: the next send becomes a global re-estimate (whole task
             *  graph as context, auto-applied). Can be combined with one of
             *  the reflect periods above — user picks a period to seed the
             *  message body, then flips this on to make it a re-estimate. */}
            <button
              onClick={() => setGlobalEstimate((v) => !v)}
              disabled={busy}
              className={clsx(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption transition-colors disabled:opacity-40',
                globalEstimate
                  ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/15 text-[var(--color-accent)]'
                  : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
              )}
              {...tip(t('agent.reflect.globalChip'))}
            >
              <Globe2 size={11} />
              {t('agent.reflect.globalChip')}
            </button>
          </div>
        )}
        {images.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {images.map((src, i) => (
              <div key={i} className="relative">
                <img src={src} alt="" className="h-14 w-14 rounded-md object-cover border border-[var(--color-border)]" />
                <button
                  onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                  className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--color-bg-elev)] border border-[var(--color-border)] text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-col gap-1">
            {attachments.map((a, i) => (
              <div
                key={i}
                className="flex items-center gap-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-2 py-1 text-label"
                {...tip(a.text === undefined ? t('agent.attach.binaryHint') : undefined)}
              >
                <FileText size={14} className="shrink-0 text-[var(--color-fg-dim)]" />
                <span className="truncate">{a.name}</span>
                <span className="shrink-0 text-micro tabular-nums text-[var(--color-fg-dim)]">
                  {prettyBytes(a.size)}
                  {a.text === undefined && ` · ${t('agent.attach.binaryTag')}`}
                </span>
                <button
                  onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}
                  className="ml-auto flex h-4 w-4 items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                  {...tip(t('agent.attach.remove'))}
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        {pickError && (
          <div className="mb-1.5 text-caption text-[var(--color-blocked)] leading-snug">
            {pickError}
          </div>
        )}
        {micError && (
          <div className="mb-1.5 text-caption text-[var(--color-blocked)] leading-snug">
            {speechErrorText(micError, t)}
          </div>
        )}
        <div
          className={clsx(
            'flex items-end gap-2 rounded-lg border bg-[var(--color-bg-elev)] px-2 py-1.5 transition-colors',
            dragOver
              ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/5'
              : 'border-[var(--color-border)]',
          )}
        >
          <input
            ref={fileRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) void handlePickedFiles(Array.from(files));
              e.target.value = '';
            }}
          />
          <button
            onClick={() => fileRef.current?.click()}
            disabled={!available || busy}
            className="mb-0.5 shrink-0 rounded-md p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40"
            {...tip(t('agent.attach'))}
          >
            <Paperclip size={16} />
          </button>
          {micSupported && (
            <button
              onClick={toggleMic}
              disabled={!available || busy}
              className={clsx(
                'mb-0.5 shrink-0 rounded-md p-1.5 transition-colors disabled:opacity-40',
                listening
                  ? 'text-[var(--color-blocked)] bg-[var(--color-blocked)]/10'
                  : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
              )}
              {...tip(t(listening ? 'agent.voice.stop' : 'agent.voice.start'))}
            >
              {listening ? <Square size={16} /> : <Mic size={16} />}
            </button>
          )}
          <textarea
            ref={taRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // 输入法选词的回车是上屏，不是发送——不然打中文一回车就把半句发出去了。
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            onPaste={(e) => {
              // Pulling files out of the clipboard (a screenshot you just
              // copied, a "Copy" from File Explorer, an image from a web page).
              // Only intercept the paste when files are present — pasting plain
              // text still goes to the textarea unchanged.
              if (!available || busy) return;
              const items = e.clipboardData?.files;
              if (!items || items.length === 0) return;
              e.preventDefault();
              void handlePickedFiles(Array.from(items));
            }}
            disabled={!available || busy}
            rows={1}
            placeholder={available ? '' : t('agent.placeholderDisabled')}
            // `field-sizing: content` grows the textarea with what's typed
            // (up to max-h-40, then it scrolls). `min-h` keeps the single-row
            // resting height; `overflow-y-auto` shows the scrollbar past the cap.
            className="flex-1 resize-none bg-transparent py-1 text-body outline-none placeholder:text-[var(--color-fg-dim)] min-h-[1.5rem] max-h-40 overflow-y-auto [field-sizing:content] disabled:opacity-50"
          />
          {busy && abortRef.current ? (
            <button
              onClick={stop}
              className="mb-0.5 shrink-0 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] p-1.5 text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
              {...tip(t('agent.stop'))}
            >
              <Square size={16} />
            </button>
          ) : (
            <button
              onClick={() => void send()}
              disabled={
                !available ||
                busy ||
                (!input.trim() && images.length === 0 && attachments.length === 0)
              }
              className="mb-0.5 shrink-0 rounded-md bg-[var(--color-accent)] p-1.5 text-white hover:opacity-90 disabled:opacity-40"
              {...tip(t('agent.send'))}
            >
              <Send size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
