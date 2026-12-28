import { afterEach, beforeEach, expect, it, vi } from 'vitest';

async function load(env: Record<string, string> = {}) {
  for (const k of ['VITE_AI_API_KEY', 'VITE_AI_BASE_URL', 'VITE_AI_MODEL', 'VITE_DEEPSEEK_API_KEY', 'VITE_DEEPSEEK_MODEL']) vi.stubEnv(k, env[k] ?? '');
  vi.resetModules();
  return import('./api');
}
const store = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), kept };
};
let local = store();
beforeEach(() => {
  local = store();
  vi.stubGlobal('window', { localStorage: local, sessionStorage: store() });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const DEEPSEEK = { VITE_DEEPSEEK_API_KEY: 'k', VITE_DEEPSEEK_MODEL: 'deepseek-v4-flash' };
const lists = (byHost: Record<string, string[]>) =>
  vi.stubGlobal('fetch', async (url: string) => {
    const ids = byHost[new URL(url).host];
    if (!ids) throw new TypeError('offline');
    return new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }));
  });

it('uses the DeepSeek key of .env.local, and reads a retired name as Flash', async () => {
  const api = await load(DEEPSEEK);
  const [p] = api.providers();
  expect(p).toMatchObject({ name: 'DeepSeek', fixed: true });
  expect(api.modelsOf(p!).map((model) => api.shortName({ provider: p!, model }))).toEqual(['V4.1 Flash', 'V4 Pro']);
  expect(api.apiPick()?.model.id).toBe('deepseek-flash');
});

it('has nothing to answer with until a service is added', async () => {
  const api = await load();
  expect(api.providers()).toEqual([]);
  expect(api.apiPick()).toBeNull();
});

it('keeps several services side by side, and the choice survives a restart', async () => {
  lists({ 'a.test': ['one', 'two'], 'b.test': ['one', 'three'] });
  let api = await load();
  const a = await api.saveProvider({ name: 'A', url: 'https://a.test/v1' }, 'ka');
  const b = await api.saveProvider({ name: 'B', url: 'https://b.test/v1' }, 'kb');
  await api.loadApiModels();
  // Several models and none named: the user chooses, the app does not guess.
  expect(api.apiPick()).toBeNull();
  api.setApiPick(b.id, 'one');
  api = await load();
  expect(api.apiPick()).toMatchObject({ provider: { name: 'B' }, model: { id: 'one' } });
  expect(await api.providerKey(a)).toBe('ka');
  expect([...local.kept.values()].join()).not.toMatch(/ka|kb/);
  await api.removeProvider(b.id);
  expect(api.apiPick()).toBeNull();
  expect(await api.providerKey(b)).toBe('');
});

it('keeps an effort only where the picked model takes it', async () => {
  const api = await load(DEEPSEEK);
  api.setApiEffort('max');
  expect(api.apiEffort()).toBe('max');
  api.setApiEffort('xhigh');
  expect(api.apiEffort()).toBe('');
});

it('keeps the known models when a service cannot be reached, and says so', async () => {
  lists({});
  const api = await load(DEEPSEEK);
  await api.loadApiModels();
  const [p] = api.providers();
  expect(api.modelsOf(p!)).toHaveLength(2);
  expect(api.providerState(p!.id).error).toMatchObject({ status: 0, service: 'DeepSeek' });
});

it('checks the key where the list is open to anyone', async () => {
  vi.stubGlobal('fetch', async (url: string) => (url.endsWith('/key') ? new Response('{}', { status: 401 }) : new Response('{"data":[{"id":"x"}]}')));
  const api = await load();
  await expect(api.askModels({ name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', preset: 'openrouter' }, 'bad')).rejects.toMatchObject({ status: 401 });
});

it('reads each vendor’s way of listing, without the models that answer no chat', async () => {
  const api = await load();
  const got = api.parseModels({
    data: [
      { id: 'models/gemini-3-flash' },
      { id: 'kimi-k3', supports_image_in: true },
      { id: 'or/x', name: 'X', architecture: { input_modalities: ['text'] } },
      { id: 'text-embedding-3' }, { id: 'gpt-image-1' }, { id: 'tts-1' }, { id: 'qwen3-asr-flash' }, { id: 'BAAI/bge-m3' },
      { id: 'grok-imagine-lite' }, { id: 'qwen-vl-max' },
    ],
  });
  expect(got.map((m) => [m.id, m.images])).toEqual([['gemini-3-flash', undefined], ['kimi-k3', true], ['or/x', false], ['qwen-vl-max', undefined]]);
});

it('accepts an address the way people paste it', async () => {
  const api = await load();
  expect(api.cleanUrl(' https://x.test/v1/chat/completions/ ')).toBe('https://x.test/v1');
  expect(api.cleanUrl('x.test')).toBeNull();
  expect(api.cleanUrl('file:///c:/')).toBeNull();
});
