import { Annotation, END, START, StateGraph, messagesStateReducer, type LangGraphRunnableConfig } from '@langchain/langgraph/web';
import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { addUsage, type TokenUsage } from '@/lib/ai/provider';
import { TOOL_DEFS } from './tools';
import { MAX_STEPS, WRAP_UP, type AgentRunResult, type RunAgentOptions } from './loop';
import { ProviderChatModel, usageOf } from './chatModel';
import { createAgentTools, runToolCall } from './lcTools';
import { fromLangChain, toLangChain } from './lcMessages';

/**
 * The agent as a LangGraph state graph — the production path behind
 * `runAgent`. Same algorithm as the hand-written `runAgentLoop` in loop.ts,
 * which stays as the readable reference; `graph.test.ts` drives both with the
 * same scripted model and checks they agree.
 *
 *     START ─▶ model ──(tool calls?)──▶ tools ──(steps left?)──▶ model
 *                 │ no                     │ no
 *                 ▼                        ▼
 *                END ◀──────────────── wrapUp (told so, asked once more)
 *
 * Built from the standard LangChain parts:
 * - **Messages** are LangChain messages (`HumanMessage`, `AIMessage` with
 *   `tool_calls`, `ToolMessage`) merged by LangGraph's `messagesStateReducer`.
 *   Our stored `ChatMessage`s are converted on the way in and out
 *   (lcMessages.ts); the chat's storage format is unchanged.
 * - **Model**: a `BaseChatModel` (chatModel.ts) wrapping our provider, with
 *   the run's tools attached by `bindTools`. Its reply's `usage_metadata` is
 *   summed into `usage`.
 * - **Tools**: LangChain `tool()`s (lcTools.ts) around our executor. The
 *   tools node runs a turn's calls ONE AT A TIME in the model's order — not
 *   LangGraph's prebuilt `ToolNode`, which runs them concurrently. Order
 *   matters here: a later call may point at a task an earlier `create_task`
 *   in the same turn just proposed, `tmp_N` ids are numbered in call order,
 *   and the review card lists the proposals in that order.
 * - **Streaming** goes through LangChain callbacks: the model reports each
 *   text chunk with `handleLLMNewToken`, a callback handler forwards it to
 *   the chat.
 *
 * Write tools only queue proposals into `ctx.ops`; the human approval step
 * (review card → `applyChangeSet`) happens after the run, outside the graph.
 *
 * The graph is compiled once. Everything that differs per run (model, tools,
 * step budget) travels in `config.configurable`, the LangGraph way to give
 * nodes runtime dependencies.
 */

const AgentState = Annotation.Root({
  /** Full transcript: the caller's messages, then each assistant / tool turn. */
  messages: Annotation<BaseMessage[]>({
    reducer: messagesStateReducer,
    default: () => [],
  }),
  /** Model calls made so far in this run. */
  steps: Annotation<number>({
    reducer: (prev, added) => prev + added,
    default: () => 0,
  }),
  /** Token usage summed over every model call in the run. */
  usage: Annotation<TokenUsage | undefined>({
    reducer: (prev, added) => (added ? (prev ? addUsage(prev, added) : { ...added }) : prev),
    default: () => undefined,
  }),
});

type State = typeof AgentState.State;

/** Per-run dependencies, read by the nodes from `config.configurable`. */
interface RunDeps {
  model: ReturnType<ProviderChatModel['bindTools']>;
  tools: StructuredToolInterface[];
  maxSteps: number;
}

function deps(config: LangGraphRunnableConfig): RunDeps {
  return config.configurable?.deps as RunDeps;
}

function lastAI(state: State): AIMessage | undefined {
  const m = state.messages[state.messages.length - 1];
  return m && AIMessage.isInstance(m) ? m : undefined;
}

async function modelNode(state: State, config: LangGraphRunnableConfig) {
  // Passing `config` on carries the run's callbacks and abort signal into the
  // model call (the web build of LangGraph can't infer it).
  const reply = (await deps(config).model.invoke(state.messages, config)) as AIMessage;
  return { messages: [reply], steps: 1, usage: usageOf(reply) };
}

async function toolsNode(state: State, config: LangGraphRunnableConfig) {
  const { tools } = deps(config);
  const results = [];
  const last = lastAI(state);
  const broken = (last?.additional_kwargs?.broken ?? {}) as Record<string, string>;
  for (const call of last?.tool_calls ?? []) results.push(await runToolCall(tools, call, broken[call.id ?? '']));
  return { messages: results };
}

/** Out of steps in the middle of things: the user still gets an answer. The
 *  tools stay in the request (it is the cached part), what it calls is not run. */
async function wrapUpNode(state: State, config: LangGraphRunnableConfig) {
  const told = new HumanMessage(WRAP_UP);
  const reply = (await deps(config).model.invoke([...state.messages, told], config)) as AIMessage;
  return { messages: [told, new AIMessage({ content: reply.content })], usage: usageOf(reply) };
}

const agentGraph = new StateGraph(AgentState)
  .addNode('model', modelNode)
  .addNode('tools', toolsNode)
  .addNode('wrapUp', wrapUpNode)
  .addEdge('wrapUp', END)
  .addEdge(START, 'model')
  .addConditionalEdges('model', (state) => ((lastAI(state)?.tool_calls?.length ?? 0) > 0 ? 'tools' : END), [
    'tools',
    END,
  ])
  .addConditionalEdges(
    'tools',
    (state, config) => (state.steps < deps(config as LangGraphRunnableConfig).maxSteps ? 'model' : 'wrapUp'),
    ['model', 'wrapUp'],
  )
  .compile();

/** Forwards the model's streamed text to the chat. `awaitHandlers` makes
 *  LangChain call it in step with the stream instead of from a background
 *  queue, so no chunk can land after the run has returned. */
class StreamToChat extends BaseCallbackHandler {
  name = 'stream-to-chat';
  awaitHandlers = true;
  constructor(private readonly opts: Pick<RunAgentOptions, 'onStreamDelta' | 'onStreamReset'>) {
    super();
  }
  handleChatModelStart() {
    this.opts.onStreamReset?.();
  }
  handleLLMNewToken(token: string) {
    this.opts.onStreamDelta?.(token);
  }
}

export async function runAgentGraph(opts: RunAgentOptions): Promise<AgentRunResult> {
  const maxSteps = opts.maxSteps ?? MAX_STEPS;
  const tools = createAgentTools(opts.ctx, opts.tools ?? TOOL_DEFS);
  const runDeps: RunDeps = { model: new ProviderChatModel(opts.provider).bindTools(tools), tools, maxSteps };
  const input = opts.messages.map(toLangChain);
  const final = await agentGraph.invoke(
    { messages: input },
    {
      configurable: { deps: runDeps },
      callbacks: [new StreamToChat(opts)],
      signal: opts.signal,
      // Two supersteps per model call (model + tools) plus slack; the router
      // ends the run first, this only catches a routing bug.
      recursionLimit: maxSteps * 2 + 3,
    },
  );
  // The caller's own messages come back as they went in; only what the run
  // added is converted.
  const added = final.messages.slice(input.length).map(fromLangChain);
  const messages = [...opts.messages, ...added];
  // The run's answer is the last assistant message's prose.
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  return { messages, ops: opts.ctx.ops, text: lastAssistant?.content ?? '', usage: final.usage };
}
