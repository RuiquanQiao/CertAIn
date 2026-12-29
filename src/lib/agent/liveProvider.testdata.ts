import fs from 'node:fs';
import { OpenAICompatProvider } from '@/lib/ai/openaiProvider';

/** The real model of the live evaluations; key and endpoint from `.env.local`. */
export function liveProvider() {
  const env = Object.fromEntries(
    fs
      .readFileSync('.env.local', 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
  ) as Record<string, string>;
  if (env.VITE_AI_API_KEY) {
    return new OpenAICompatProvider(() => ({ service: 'API', url: env.VITE_AI_BASE_URL ?? 'https://api.openai.com/v1', key: async () => env.VITE_AI_API_KEY!, model: env.VITE_AI_MODEL ?? 'gpt-4o-mini' }));
  }
  return new OpenAICompatProvider(() => ({ service: 'DeepSeek', url: 'https://api.deepseek.com/v1', key: async () => env.VITE_DEEPSEEK_API_KEY ?? '', model: process.env.LIVE_MODEL ?? 'deepseek-flash', thinks: true }));
}
