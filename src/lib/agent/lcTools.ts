import { tool, ToolInputParsingException, type StructuredToolInterface } from '@langchain/core/tools';
import { ToolMessage } from '@langchain/core/messages';
import type { ToolCall as LcToolCall } from '@langchain/core/messages/tool';
import type { ToolDef } from '@/lib/ai/provider';
import { TOOL_DEFS, executeTool, type ToolContext } from './tools';

/**
 * The agent's tools as LangChain tools (`tool()`), for one run.
 *
 * Each definition in `TOOL_DEFS` becomes a tool with the same name,
 * description and JSON Schema, and its function is our `executeTool` bound to
 * this run's context — so what the model is shown and what runs are
 * byte-for-byte what they were. The JSON Schema is kept rather than rewritten
 * in zod: `tool()` accepts either, and keeping it means the tool list the
 * model sees (and pays tokens for) does not change.
 *
 * Kept in its own module, not tools.ts, because tools.ts is in the main
 * bundle (the chat view imports it) and LangChain should load only with the
 * agent graph.
 */
export function createAgentTools(ctx: ToolContext, defs: ToolDef[] = TOOL_DEFS): StructuredToolInterface[] {
  return defs.map((d) =>
    tool((args: Record<string, unknown>) => executeTool({ id: '', name: d.name, arguments: args }, ctx), {
      name: d.name,
      description: d.description,
      schema: d.parameters,
    }),
  );
}

/**
 * Run one tool call the model made and return its `ToolMessage`.
 *
 * LangChain checks the arguments against the tool's JSON Schema before the
 * function runs. A call that fails the check (a required field missing, a
 * status outside the allowed list, text where a number belongs) comes back to
 * the model as an error message naming the tool, so it can fix the call and
 * send it again — the same way LangGraph's `ToolNode` reports tool errors.
 */
/** `broken`: what the model sent where JSON was due. */
export async function runToolCall(tools: StructuredToolInterface[], call: LcToolCall, broken?: string): Promise<ToolMessage> {
  const id = call.id ?? '';
  if (broken !== undefined) return new ToolMessage({ content: `错误：${call.name} 的参数不是有效的 JSON，没有执行，请重发这一次调用；内容很长时分成几次。收到的开头：${broken}`, tool_call_id: id, name: call.name, status: 'error' });
  const t = tools.find((x) => x.name === call.name);
  if (!t) return new ToolMessage({ content: `错误：未知工具 ${call.name}`, tool_call_id: id, name: call.name });
  try {
    return (await t.invoke({ ...call, type: 'tool_call' })) as ToolMessage;
  } catch (e) {
    if (!(e instanceof ToolInputParsingException)) throw e;
    return new ToolMessage({
      content: `错误：${call.name} 的参数不符合格式要求，请对照工具说明改正后重发。（${e.message}）`,
      tool_call_id: id,
      name: call.name,
      status: 'error',
    });
  }
}
