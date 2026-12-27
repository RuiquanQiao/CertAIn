import { readSetting, writeSetting } from './source';

/**
 * The API the user has set up (`.env.local`): which service it is, the models
 * it offers, and the ones picked. The list comes from the service's own
 * `GET /models`, so a new model shows up here without a new version of the app.
 */
const env = import.meta.env as Record<string, string | undefined>;
const own = env.VITE_AI_API_KEY;
/** Without an endpoint of its own, the assistant uses the DeepSeek key. */
const deepseek = !own && env.VITE_DEEPSEEK_API_KEY;
export const API_KEY = own || deepseek || '';
export const API_URL = (env.VITE_AI_BASE_URL || (deepseek ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1')).replace(/\/$/, '');
const isDeepSeek = /(^|\/\/|\.)api\.deepseek\.com/.test(API_URL);

export interface ApiModel {
  id: string;
  name: string;
  /** Whether it can look at pictures; absent when the service does not say. */
  images?: boolean;
  /** Effort levels it takes; empty when there is no such setting. */
  efforts: string[];
  defaultEffort?: string;
}

/** What DeepSeek offered on 2026-12-28: shown until its own list is here. */
const DEEPSEEK: ApiModel[] = [
  { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', images: true, efforts: ['low', 'high', 'max'], defaultEffort: 'high' },
  { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', images: false, efforts: ['low', 'high', 'max'], defaultEffort: 'high' },
];
/** Retired names, which DeepSeek now answers with Flash. */
export const currentName = (id: string) =>
  /^deepseek-(chat|reasoner|v4-flash(-vision-exp)?)$/.test(id) ? 'deepseek-flash' : id;

const configured = own
  ? env.VITE_AI_MODEL || (isDeepSeek ? 'deepseek-flash' : 'gpt-4o-mini')
  : env.VITE_DEEPSEEK_MODEL || 'deepseek-flash';
const DEFAULT_MODEL = isDeepSeek ? currentName(configured) : configured;

// The last list is kept, so a model picked from it still counts after a restart.
const LIST_KEY = 'certain.ai.apiModels';
function keptModels(): ApiModel[] {
  try {
    const kept = JSON.parse(readSetting(LIST_KEY)) as { url: string; models: ApiModel[] };
    return kept.url === API_URL && Array.isArray(kept.models) ? kept.models : [];
  } catch {
    return [];
  }
}
const kept = keptModels();
let models: ApiModel[] = kept.length ? kept : isDeepSeek ? DEEPSEEK : [{ id: DEFAULT_MODEL, name: DEFAULT_MODEL, efforts: [] }];
export const apiModels = () => models;

export function parseModels(raw: unknown): ApiModel[] {
  const data = (raw as { data?: unknown } | undefined)?.data;
  if (!Array.isArray(data)) return [];
  return (data as Array<Record<string, any>>).flatMap((m) => {
    if (typeof m?.id !== 'string') return [];
    const levels = m.effort?.supported_levels;
    return [{
      id: m.id,
      name: typeof m.name === 'string' ? m.name : m.id,
      efforts: Array.isArray(levels) ? levels.filter((x): x is string => typeof x === 'string') : [],
      ...(Array.isArray(m.input_modalities) ? { images: m.input_modalities.includes('image') } : {}),
      ...(typeof m.effort?.default_level === 'string' ? { defaultEffort: m.effort.default_level } : {}),
    }];
  });
}

let loading: Promise<void> | null = null;
/** Ask the service what it offers. On failure the known ones stay. */
export function loadApiModels(): Promise<void> {
  if (!API_KEY) return Promise.resolve();
  loading ??= fetch(`${API_URL}/models`, { headers: { Authorization: `Bearer ${API_KEY}` } })
    .then(async (r) => {
      const got = r.ok ? parseModels(await r.json()) : [];
      if (!got.length) throw new Error(`models ${r.status}`);
      // The configured one always stays, even where the list leaves it out.
      models = got.some((m) => m.id === DEFAULT_MODEL) ? got : [{ id: DEFAULT_MODEL, name: DEFAULT_MODEL, efforts: [] }, ...got];
      writeSetting(LIST_KEY, JSON.stringify({ url: API_URL, models }));
    })
    .catch(() => {
      loading = null; // the next look tries again
    });
  return loading;
}

const MODEL_KEY = 'certain.ai.apiModel';
const EFFORT_KEY = 'certain.ai.apiEffort';
export function apiModel(): ApiModel {
  const picked = readSetting(MODEL_KEY);
  return models.find((m) => m.id === picked) ?? models.find((m) => m.id === DEFAULT_MODEL) ?? models[0]!;
}
export const setApiModel = (id: string) => writeSetting(MODEL_KEY, id);
/** '' = the model's own default, 'none' = no thinking. Only what the picked
 *  model takes counts. */
export function apiEffort(): string {
  const e = readSetting(EFFORT_KEY);
  const { efforts } = apiModel();
  return efforts.length && (e === 'none' || efforts.includes(e)) ? e : '';
}
export const setApiEffort = (e: string) => writeSetting(EFFORT_KEY, e);

/** What to call the service. */
export const apiName = (): string => (!API_KEY ? 'API' : isDeepSeek ? 'DeepSeek' : /api\.openai\.com/.test(API_URL) ? 'OpenAI' : new URL(API_URL).hostname);
/** A model's name next to its service's: "V4.1 Flash", not "DeepSeek-V4.1-Flash". */
export const shortName = (m: ApiModel): string => {
  const cut = m.name.toLowerCase().startsWith(apiName().toLowerCase()) ? m.name.slice(apiName().length).replace(/^[-\s]+/, '') : m.name;
  return cut && cut !== m.name ? cut.replace(/-/g, ' ') : m.name;
};
