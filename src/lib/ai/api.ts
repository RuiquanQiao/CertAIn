import { apiFetch, ApiError } from './http';
import { deleteSecret, getSecret, setSecret } from './secrets';
import { notifyAi, readSetting, writeSetting } from './source';

/**
 * The API services the user has added, the models each offers, and the one
 * picked. Any number can be kept at once. A service's models come from its own
 * `GET /models`, so new ones show up here without a new version of the app.
 *
 * The list is kept on this machine (localStorage); keys go to the system's
 * credential store (secrets.ts).
 */
export interface Provider {
  id: string;
  name: string;
  url: string;
  preset?: string;
  /** A model to offer although the service does not list it. */
  model?: string;
  /** Set in `.env.local`: used, but not changed here. */
  fixed?: boolean;
}

export interface ApiModel {
  id: string;
  name: string;
  /** Whether it can look at pictures; absent when the service does not say. */
  images?: boolean;
  /** Effort levels it takes; empty when there is no such setting. */
  efforts: string[];
  defaultEffort?: string;
  /** It thinks as much as it sees fit, and cannot be told not to. */
  adaptive?: boolean;
  maxOutput?: number;
}

export interface Preset {
  id: string;
  name: { zh: string; en: string };
  url: string;
  /** Where the user gets a key. */
  keys?: string;
  /** A path that refuses a wrong key, where `/models` answers anyone. */
  check?: string;
  /** Used until the user picks one. */
  first?: string;
  noKey?: boolean;
  /** Spoken to in its own way (anthropicProvider.ts) instead of OpenAI's. */
  claude?: boolean;
}
export const PRESETS: Preset[] = [
  { id: 'deepseek', name: { zh: 'DeepSeek', en: 'DeepSeek' }, url: 'https://api.deepseek.com/v1', keys: 'https://platform.deepseek.com/api_keys', first: 'deepseek-flash' },
  { id: 'moonshot', name: { zh: 'Kimi（月之暗面）', en: 'Kimi (Moonshot, China)' }, url: 'https://api.moonshot.cn/v1', keys: 'https://platform.moonshot.cn/console/api-keys' },
  { id: 'qwen', name: { zh: '通义千问（阿里云百炼）', en: 'Qwen (Alibaba Cloud)' }, url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keys: 'https://bailian.console.aliyun.com/?tab=model#/api-key' },
  { id: 'zhipu', name: { zh: '智谱 GLM', en: 'Zhipu GLM' }, url: 'https://open.bigmodel.cn/api/paas/v4', keys: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys' },
  { id: 'siliconflow', name: { zh: '硅基流动', en: 'SiliconFlow' }, url: 'https://api.siliconflow.cn/v1', keys: 'https://cloud.siliconflow.cn/account/ak' },
  { id: 'anthropic', name: { zh: 'Claude（Anthropic）', en: 'Claude (Anthropic)' }, url: 'https://api.anthropic.com', keys: 'https://platform.claude.com/settings/keys', first: 'claude-opus-5-6', claude: true },
  { id: 'openai', name: { zh: 'OpenAI', en: 'OpenAI' }, url: 'https://api.openai.com/v1', keys: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', name: { zh: 'Google Gemini', en: 'Google Gemini' }, url: 'https://generativelanguage.googleapis.com/v1beta/openai', keys: 'https://aistudio.google.com/apikey' },
  { id: 'openrouter', name: { zh: 'OpenRouter', en: 'OpenRouter' }, url: 'https://openrouter.ai/api/v1', keys: 'https://openrouter.ai/settings/keys', check: '/key' },
  { id: 'ollama', name: { zh: 'Ollama（本机）', en: 'Ollama (this computer)' }, url: 'http://localhost:11434/v1', noKey: true },
];
const presetOf = (p: { preset?: string }) => PRESETS.find((x) => x.id === p.preset);
export const isClaudeApi = (p: { preset?: string }): boolean => !!presetOf(p)?.claude;

/** What the user typed, as the address requests are built on; null if it is none. */
export function cleanUrl(raw: string): string | null {
  const s = raw.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '').replace(/\/+$/, '');
  try {
    return /^https?:$/.test(new URL(s).protocol) ? s : null;
  } catch {
    return null;
  }
}

// ——— The list ———

const env = import.meta.env as Record<string, string | undefined>;
const envKey = env.VITE_AI_API_KEY || env.VITE_DEEPSEEK_API_KEY || '';
const ENV = 'env';
function envProvider(): Provider | null {
  if (!envKey) return null;
  const own = !!env.VITE_AI_API_KEY;
  const url = cleanUrl(env.VITE_AI_BASE_URL || (own ? PRESETS.find((p) => p.id === 'openai')!.url : PRESETS[0]!.url)) ?? '';
  const preset = PRESETS.find((p) => new URL(p.url).host === (url && new URL(url).host));
  const model = own ? env.VITE_AI_MODEL : env.VITE_DEEPSEEK_MODEL;
  return { id: ENV, name: preset?.name.en ?? (url && new URL(url).host), url, fixed: true, ...(preset ? { preset: preset.id } : {}), ...(model ? { model: currentName(model) } : {}) };
}
/** Retired names, which DeepSeek now answers with Flash. */
export const currentName = (id: string) =>
  /^deepseek-(chat|reasoner|v4-flash(-vision-exp)?)$/.test(id) ? 'deepseek-flash' : id;

const LIST_KEY = 'certain.ai.providers';
const MODELS_KEY = 'certain.ai.apiModels';
const PICK_KEY = 'certain.ai.apiPick';
const EFFORT_KEY = 'certain.ai.apiEffort';
function kept<T>(key: string, or: T): T {
  try {
    return (JSON.parse(readSetting(key)) as T) ?? or;
  } catch {
    return or;
  }
}

function keptProviders(): Provider[] {
  const list = kept<Provider[]>(LIST_KEY, []);
  return Array.isArray(list) ? list.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && !!cleanUrl(String(p.url))) : [];
}
const fixed = envProvider();
let list: Provider[] = [...(fixed ? [fixed] : []), ...keptProviders()];
export const providers = (): Provider[] => list;
const saveList = (next: Provider[]) => {
  list = next;
  writeSetting(LIST_KEY, JSON.stringify(next.filter((p) => !p.fixed)));
};

export const providerKey = async (p: Provider): Promise<string> => (p.id === ENV ? envKey : getSecret(p.id));

/** Add a service, or change one. An empty key keeps the one there is. */
export async function saveProvider(p: Omit<Provider, 'id'> & { id?: string }, key: string): Promise<Provider> {
  const saved: Provider = { ...p, id: p.id ?? crypto.randomUUID() };
  if (key) await setSecret(saved.id, key);
  // Another address has other models.
  if (list.some((x) => x.id === saved.id && x.url !== saved.url)) setModels(saved.id, null);
  saveList(list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved]);
  return saved;
}
export async function removeProvider(id: string): Promise<void> {
  await deleteSecret(id);
  setModels(id, null);
  states.delete(id);
  saveList(list.filter((p) => p.id !== id));
}

// ——— The models ———

/** What DeepSeek offered on 2026-12-28: shown until its own list is here. */
const DEEPSEEK: ApiModel[] = [
  { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', images: true, efforts: ['low', 'high', 'max'], defaultEffort: 'high' },
  { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', images: false, efforts: ['low', 'high', 'max'], defaultEffort: 'high' },
];
// The last lists are kept, so a model picked from one still counts after a restart.
let models = kept<Record<string, ApiModel[]>>(MODELS_KEY, {});
if (typeof models !== 'object' || Array.isArray(models)) models = {};
function setModels(id: string, got: ApiModel[] | null) {
  const { [id]: _, ...rest } = models;
  models = got ? { ...rest, [id]: got } : rest;
  writeSetting(MODELS_KEY, JSON.stringify(models));
}

export function modelsOf(p: Provider): ApiModel[] {
  const got = Array.isArray(models[p.id]) ? models[p.id]! : p.preset === 'deepseek' ? DEEPSEEK : [];
  // The one the user named always stays, even where the list leaves it out.
  return p.model && !got.some((m) => m.id === p.model) ? [{ id: p.model, name: p.model, efforts: [] }, ...got] : got;
}

/** Models that answer no chat: they only make the list longer. */
const NOT_CHAT = /embed|rerank|moderation|whisper|transcri|dall-?e|sora|imagen|imagine|veo-|cogview|cogvideo|realtime|(^|[-/_.])(tts|asr|ocr|bge|audio|speech|image|video|t2i|t2v|i2v)([-/_.:]|\d|$)/i;

export function parseModels(raw: unknown): ApiModel[] {
  const data = (raw as { data?: unknown } | undefined)?.data;
  if (!Array.isArray(data)) return [];
  const all = (data as Array<Record<string, any>>).flatMap((m) => {
    if (typeof m?.id !== 'string') return [];
    const id = m.id.replace(/^models\//, ''); // Gemini
    const levels = m.effort?.supported_levels;
    const input = m.input_modalities ?? m.architecture?.input_modalities;
    const images = Array.isArray(input) ? input.includes('image') : typeof m.supports_image_in === 'boolean' ? m.supports_image_in : undefined;
    return [{
      id,
      name: typeof m.name === 'string' && m.name ? m.name : id,
      efforts: Array.isArray(levels) ? levels.filter((x): x is string => typeof x === 'string') : [],
      ...(images === undefined ? {} : { images }),
      ...(typeof m.effort?.default_level === 'string' ? { defaultEffort: m.effort.default_level } : {}),
    }];
  });
  const chat = all.filter((m) => !NOT_CHAT.test(m.id));
  return chat.length ? chat : all;
}

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** Claude's own list says what each model can do. */
export const fromClaude = (m: { id: string; display_name: string; max_tokens: number | null; lifecycle?: string; capabilities: null | { image_input: { supported: boolean }; effort: { supported: boolean } & { [L in (typeof LEVELS)[number]]: { supported: boolean } | null }; thinking: { types: { adaptive: { supported: boolean } } } } }): ApiModel => {
  const c = m.capabilities;
  return {
    id: m.id,
    name: m.display_name || m.id,
    efforts: c?.effort.supported ? LEVELS.filter((l) => c.effort[l]?.supported) : [],
    ...(c ? { images: c.image_input.supported, adaptive: c.thinking.types.adaptive.supported } : {}),
    ...(m.max_tokens ? { maxOutput: m.max_tokens } : {}),
  };
};

/** Ask a service what it offers, with this key. Throws ApiError. */
export async function askModels(p: Omit<Provider, 'id'>, key: string): Promise<ApiModel[]> {
  if (isClaudeApi(p)) {
    const { askClaudeModels } = await import('./anthropicProvider');
    const got = (await askClaudeModels(p.name, p.url, key)).filter((m) => m.lifecycle !== 'retired').map(fromClaude);
    if (!got.length && !p.model) throw new ApiError(-1, p.name, '');
    return got;
  }
  const init: RequestInit = { headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(20_000) };
  const ask = async (path: string) => {
    try {
      return await apiFetch(p.name, p.url + path, init);
    } catch (e) {
      throw e instanceof ApiError ? e : new ApiError(0, p.name, '');
    }
  };
  const check = presetOf(p)?.check;
  if (check) await ask(check);
  const res = await ask('/models');
  const got = parseModels(await res.json().catch(() => null));
  if (!got.length && !p.model) throw new ApiError(-1, p.name, '');
  return got;
}

export type ProviderState = { busy?: boolean; error?: unknown };
const states = new Map<string, ProviderState>();
export const providerState = (id: string): ProviderState => states.get(id) ?? {};
const asked = new Map<string, Promise<void>>();

/** Refresh one service's models; its state tells how it went. */
export function testProvider(p: Provider): Promise<void> {
  const going = (async () => {
    states.set(p.id, { busy: true });
    notifyAi();
    try {
      const got = await askModels(p, await providerKey(p));
      if (!list.some((x) => x.id === p.id && x.url === p.url)) return; // gone or changed meanwhile
      states.set(p.id, {});
      setModels(p.id, got);
    } catch (error) {
      states.set(p.id, { error });
      asked.delete(p.id); // the next look tries again
      notifyAi();
    }
  })();
  asked.set(p.id, going);
  return going;
}
/** Refresh every service not asked yet in this session. */
export const loadApiModels = (): Promise<unknown> => Promise.all(list.map((p) => asked.get(p.id) ?? testProvider(p)));

// ——— The choice ———

export interface Picked {
  provider: Provider;
  model: ApiModel;
}
/** The model the API answers with; null until there is one to use. */
export function apiPick(): Picked | null {
  const find = (provider: Provider | undefined, id: string | undefined): Picked | null => {
    const model = provider && id ? modelsOf(provider).find((m) => m.id === id) : undefined;
    return model ? { provider: provider!, model } : null;
  };
  const picked = kept<{ provider?: string; model?: string }>(PICK_KEY, {});
  const chosen = find(list.find((p) => p.id === picked.provider), picked.model)
    // Where the choice was kept while there was one service only.
    ?? (picked.provider ? null : find(list.find((p) => p.fixed), readSetting('certain.ai.apiModel')));
  if (chosen) return chosen;
  for (const p of list) {
    const all = modelsOf(p);
    const first = find(p, p.model) ?? find(p, presetOf(p)?.first) ?? (all.length === 1 ? find(p, all[0]!.id) : null);
    if (first) return first;
  }
  return null;
}
const SMALL = /(^|[-_/.:])(flash|mini|nano|lite|haiku|air|turbo)(?=$|[-_/.:\d])/i;
/** "claude", "gpt", "qwen": a service that resells others has many families. */
const family = (id: string) => (/^(?:.*\/)?([a-z]+)/i.exec(id)?.[1] ?? id).toLowerCase();
/** The newest small model of the same make as `picked`; itself when it is one
 *  already, or when the service has none that can be told by its name. */
export function smallOf(picked: Picked): ApiModel {
  const { provider, model } = picked;
  if (SMALL.test(model.id)) return model;
  const small = modelsOf(provider).filter((m) => SMALL.test(m.id) && family(m.id) === family(model.id));
  return small.sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }))[0] ?? model;
}
export const setApiPick = (provider: string, model: string) => writeSetting(PICK_KEY, JSON.stringify({ provider, model }));

/** '' = the model's own default, 'none' = no thinking. Only what the picked
 *  model takes counts. */
export function apiEffort(): string {
  const e = readSetting(EFFORT_KEY);
  const efforts = apiPick()?.model.efforts ?? [];
  return efforts.length && ((e === 'none' && !apiPick()?.model.adaptive) || efforts.includes(e)) ? e : '';
}
export const setApiEffort = (e: string) => writeSetting(EFFORT_KEY, e);

/** A model's name under its service's: "V4.1 Flash", not "DeepSeek-V4.1-Flash". */
export function shortName({ provider, model }: Picked): string {
  const { name } = model;
  // An id is written as it is: "kimi-k3" is that model's whole name.
  if (name === model.id || !name.toLowerCase().startsWith(provider.name.toLowerCase())) return name;
  const cut = name.slice(provider.name.length).replace(/^[-:\s]+/, '');
  return cut ? cut.replace(/-/g, ' ') : name;
}
