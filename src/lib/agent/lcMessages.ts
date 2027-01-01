import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
  type MessageContent,
} from '@langchain/core/messages';
import type { ChatMessage } from '@/lib/ai/provider';

/**
 * Our `ChatMessage` (what the chat stores and the provider sends) ⇄
 * LangChain's message classes (what the agent graph runs on).
 *
 * The LangChain side is built the standard way, so anything in the LangChain
 * ecosystem reads it correctly: system / human / ai / tool messages, images as
 * `image_url` content blocks, tool calls as `AIMessage.tool_calls`, tool
 * results as `ToolMessage` with `tool_call_id`.
 *
 * Our messages carry a few things LangChain has no field for — file
 * attachments, the change-set a turn proposed (`ops`, which the provider uses
 * to describe an empty proposal turn), timestamps. So the original rides along
 * in `additional_kwargs.chat` and `fromLangChain` hands it back unchanged:
 * the round trip is exact. Messages the graph creates itself (the model's
 * replies, tool results) have no original and are rebuilt from the LangChain
 * fields.
 */

const ORIGINAL = 'chat';

export function toLangChain(m: ChatMessage): BaseMessage {
  const additional_kwargs = { [ORIGINAL]: m };
  switch (m.role) {
    case 'system':
      return new SystemMessage({ content: m.content, additional_kwargs });
    case 'user': {
      const content: MessageContent = m.images?.length
        ? [
            { type: 'text', text: m.content },
            ...m.images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
          ]
        : m.content;
      return new HumanMessage({ content, additional_kwargs });
    }
    case 'assistant':
      return new AIMessage({
        content: m.content,
        tool_calls: (m.toolCalls ?? []).map((c) => ({ id: c.id, name: c.name, args: c.arguments, type: 'tool_call' })),
        additional_kwargs,
      });
    case 'tool':
      return new ToolMessage({ content: m.content, tool_call_id: m.toolCallId ?? '', additional_kwargs });
  }
}

/** Plain text of a message's content (string, or the text blocks of an
 *  array). */
function textOf(content: MessageContent): string {
  if (typeof content === 'string') return content;
  return content
    .map((b) => (typeof b === 'string' ? b : b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
    .join('');
}

export function fromLangChain(m: BaseMessage): ChatMessage {
  const original = m.additional_kwargs?.[ORIGINAL] as ChatMessage | undefined;
  if (original) return original;
  if (AIMessage.isInstance(m)) {
    const reasoning = m.additional_kwargs?.reasoning_content;
    const extras = (m.additional_kwargs?.call_extras ?? {}) as Record<string, unknown>;
    return {
      ...(typeof reasoning === 'string' ? { reasoning } : {}),
      ...(m.additional_kwargs?.raw !== undefined ? { raw: m.additional_kwargs.raw } : {}),
      role: 'assistant',
      content: textOf(m.content),
      toolCalls: (m.tool_calls ?? []).map((c) => ({
        id: c.id ?? '',
        name: c.name,
        arguments: c.args,
        ...(c.id && extras[c.id] !== undefined ? { extra: extras[c.id] } : {}),
      })),
    };
  }
  if (ToolMessage.isInstance(m)) return { role: 'tool', toolCallId: m.tool_call_id, content: textOf(m.content) };
  if (SystemMessage.isInstance(m)) return { role: 'system', content: textOf(m.content) };
  return { role: 'user', content: textOf(m.content) };
}
