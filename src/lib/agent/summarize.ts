import type { AIProvider, ChatMessage } from '@/lib/ai/provider';

/**
 * Maintain a rolling summary of a long conversation. Given the summary so far
 * and a batch of older messages about to fall out of the send window, returns
 * an updated summary so the agent keeps the gist of the early conversation
 * without re-sending every message each turn.
 *
 * Durable user facts are already captured in long-term memory; this is purely
 * conversational context (what was discussed / decided / left open).
 */
export async function summarizeConversation(
  provider: AIProvider,
  prevSummary: string,
  messages: ChatMessage[],
  signal?: AbortSignal,
): Promise<string> {
  const transcript = messages
    .map((m) => {
      const who = m.role === 'user' ? '用户' : '助手';
      const img = m.images?.length ? `（含${m.images.length}张图片）` : '';
      return `${who}${img}：${m.content}`;
    })
    .join('\n');

  const res = await provider.chat({
    signal,
    messages: [
      {
        role: 'system',
        content: [
          '你在为一段长对话维护「滚动摘要」。',
          '基于「已有摘要」和「新增对话」，输出更新后的摘要：保留对后续仍有用的信息——用户的目标 / 决定 / 需求、已完成或提议过的改动、尚未解决的话题；丢弃寒暄和一次性细节。',
          '用简洁中文要点，控制在 200 字以内。只输出摘要正文，不要解释或代码块围栏。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: `已有摘要：\n${prevSummary || '（无）'}\n\n新增对话：\n${transcript}`,
      },
    ],
  });
  return res.content.trim();
}
