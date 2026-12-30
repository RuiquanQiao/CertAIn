import type { AIProvider, ChatMessage } from './provider';

/** Where the object starting at `from` ends, or -1. Braces inside strings do not count. */
function endOf(text: string, from: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * The object in a model's answer. It may stand between sentences or in a
 * fence, be followed by a second version, or come in two parts: what the first
 * one says counts, and what only a later one has is added.
 */
export function readJson(text: string): Record<string, unknown> {
  let out: Record<string, unknown> | undefined;
  for (let from = text.indexOf('{'); from >= 0; ) {
    const end = endOf(text, from);
    let next = from + 1;
    try {
      if (end < 0) throw new SyntaxError('the JSON object is not finished');
      out = { ...(JSON.parse(text.slice(from, end)) as Record<string, unknown>), ...out };
      next = end;
    } catch (e) {
      // Braces in a sentence are passed over. An object that is broken is not:
      // a piece from inside it must not be taken for the whole.
      if (!out && /^\{\s*"/.test(text.slice(from))) throw e;
    }
    from = text.indexOf('{', next);
  }
  if (!out) throw new SyntaxError('no JSON object in the answer');
  return out;
}

/** Ask for an object; an answer that cannot be read is asked for once more. */
export async function askJson(provider: AIProvider, messages: ChatMessage[], signal?: AbortSignal): Promise<Record<string, unknown>> {
  const { content } = await provider.chat({ messages, signal });
  try {
    return readJson(content);
  } catch (e) {
    const again = await provider.chat({
      signal,
      messages: [
        ...messages,
        { role: 'assistant', content: content || '（空）' },
        { role: 'user', content: `上面的回答无法按 JSON 解析（${e instanceof Error ? e.message : String(e)}）。内容不变，重新输出一次：只输出一个完整的 JSON 对象，文字里的双引号写成 \\"，前后不加任何说明。` },
      ],
    });
    return readJson(again.content);
  }
}
