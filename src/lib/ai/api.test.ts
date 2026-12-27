import { afterEach, beforeEach, expect, it, vi } from 'vitest';

async function load(env: Record<string, string>) {
  for (const k of ['VITE_AI_API_KEY', 'VITE_AI_BASE_URL', 'VITE_AI_MODEL', 'VITE_DEEPSEEK_API_KEY', 'VITE_DEEPSEEK_MODEL']) vi.stubEnv(k, env[k] ?? '');
  vi.resetModules();
  return import('./api');
}
beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const DEEPSEEK = { VITE_DEEPSEEK_API_KEY: 'k', VITE_DEEPSEEK_MODEL: 'deepseek-v4-flash' };

it('offers the current DeepSeek models, and reads a retired name as Flash', async () => {
  const api = await load(DEEPSEEK);
  expect(api.apiModels().map((m) => api.shortName(m))).toEqual(['V4.1 Flash', 'V4 Pro']);
  expect(api.apiModel().id).toBe('deepseek-flash');
  expect(api.currentName('deepseek-chat')).toBe('deepseek-flash');
});

it('keeps an effort only where the picked model takes it', async () => {
  const api = await load(DEEPSEEK);
  api.setApiEffort('max');
  expect(api.apiEffort()).toBe('max');
  api.setApiEffort('xhigh');
  expect(api.apiEffort()).toBe('');
});

it('takes the list from the service, and a model picked from it survives a restart', async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ data: [{ id: 'qwen-a' }, { id: 'qwen-b' }] })));
  const env = { VITE_AI_API_KEY: 'k', VITE_AI_BASE_URL: 'https://x.test/v1', VITE_AI_MODEL: 'mine' };
  let api = await load(env);
  await api.loadApiModels();
  expect(api.apiModels().map((m) => m.id)).toEqual(['mine', 'qwen-a', 'qwen-b']);
  api.setApiModel('qwen-b');
  api = await load(env);
  expect(api.apiModel().id).toBe('qwen-b');
  expect(api.apiName()).toBe('x.test');
  // Another service has another list.
  api = await load(DEEPSEEK);
  expect(api.apiModel().id).toBe('deepseek-flash');
});

it('keeps the known models when the service cannot be reached', async () => {
  vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')));
  const api = await load(DEEPSEEK);
  await api.loadApiModels();
  expect(api.apiModels()).toHaveLength(2);
});
