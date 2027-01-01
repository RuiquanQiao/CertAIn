import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Plus } from 'lucide-react';
import clsx from 'clsx';
import {
  askModels, cleanUrl, loadApiModels, modelsOf, PRESETS, providerKey, providers, providerState, removeProvider, saveProvider, testProvider,
  type Provider,
} from '@/lib/ai/api';
import { aiErrorText } from '@/lib/ai/errors';
import { useAiSource } from '@/lib/ai/source';
import { deleteSecret, getSecret, setSecret } from '@/lib/ai/secrets';
import { SEARCH_KEY, searchTavily } from '@/lib/agent/webTools';
import { openExternal } from '@/lib/openExternal';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useT } from '@/lib/i18n';
import { smallButton } from './AiConfig';
import { useConfirm } from './ui/ConfirmProvider';
import { Select } from './ui/Select';
import { tip } from './ui/tip';
import { ICON } from '@/lib/iconSize';

const dim = 'text-[var(--color-fg-dim)]';
const field =
  'w-full min-w-0 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-label outline-none focus:border-[var(--color-accent)]';
const primary =
  'whitespace-nowrap rounded-md bg-[var(--color-accent-fill)] px-3 py-1.5 text-label text-[var(--color-on-accent)] transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-40';
const link = `rounded text-label ${dim} outline-none hover:text-[var(--color-fg)] focus-visible:text-[var(--color-fg)] focus-visible:underline disabled:pointer-events-none disabled:opacity-40`;

/** Settings: the API services the user has set up. Any number at once. */
export function ApiProviders() {
  const t = useT();
  const confirm = useConfirm();
  useAiSource(); // re-render when the list or a state changes
  useEffect(() => void loadApiModels(), []);
  const [editing, setEditing] = useState<string | null>(null); // a service's id, or 'new'
  const [failed, setFailed] = useState<string | null>(null);
  const list = providers();

  const remove = async (p: Provider) => {
    if (!(await confirm({ title: t('ai.provider.removeTitle'), message: t('ai.provider.removeBody', { s: p.name }), confirmLabel: t('ai.provider.remove'), danger: true }))) return;
    try {
      setFailed(null);
      await removeProvider(p.id);
    } catch (e) {
      setFailed(t('ai.provider.storeFailed', { e: String(e) }));
    }
  };

  return (
    <div data-api-providers className="space-y-2">
      {list.length > 0 && (
        <ul className="divide-y divide-[var(--color-border)] rounded-md border border-[var(--color-border)]">
          {list.map((p) => {
            const { busy, error } = providerState(p.id);
            if (editing === p.id) return <li key={p.id} className="p-3"><Form provider={p} onDone={() => setEditing(null)} /></li>;
            return (
              <li key={p.id} data-provider={p.name} className="space-y-1 px-3 py-2.5">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate text-body font-medium">{p.name}</span>
                  <span className={`min-w-0 flex-1 truncate text-caption ${dim}`}>{new URL(p.url).host}</span>
                </div>
                <p role="status" className={clsx('text-label [overflow-wrap:anywhere]', error && !busy ? 'text-[var(--color-blocked-text)]' : dim)}>
                  {busy ? t('ai.provider.testing') : error ? aiErrorText(t, error) : t('ai.provider.models', { n: modelsOf(p).length })}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <button type="button" className={link} disabled={busy} onClick={() => void testProvider(p)}>{t('ai.provider.test')}</button>
                  {p.fixed ? (
                    <span className={`text-caption ${dim}`}>{t('ai.provider.fixed')}</span>
                  ) : (
                    <>
                      <button type="button" className={link} onClick={() => setEditing(p.id)}>{t('ai.provider.edit')}</button>
                      <button type="button" className={link} onClick={() => void remove(p)}>{t('ai.provider.remove')}</button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {failed && <p role="alert" className="text-label text-[var(--color-blocked-text)] [overflow-wrap:anywhere]">{failed}</p>}
      {editing === 'new' ? (
        <div className="rounded-md border border-[var(--color-border)] p-3"><Form onDone={() => setEditing(null)} /></div>
      ) : (
        <button type="button" className={smallButton} onClick={() => setEditing('new')}><Plus size={ICON.md} />{t('ai.provider.add')}</button>
      )}
    </div>
  );
}

/** Web search for a service that has none of its own: the free ways are often
 *  closed to programs. */
export function SearchKey() {
  const t = useT();
  const [has, setHas] = useState<boolean | null>(null);
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => void getSecret(SEARCH_KEY).then((k) => setHas(!!k), () => setHas(false)), []);
  const store = async (next: string) => {
    setBusy(true);
    setProblem('');
    try {
      if (next) await searchTavily('CertAIn', next, 1).catch((e: unknown) => Promise.reject(t('ai.search.refused', { e: e instanceof Error ? e.message : String(e) })));
      await (next ? setSecret(SEARCH_KEY, next) : deleteSecret(SEARCH_KEY)).catch((e: unknown) => Promise.reject(t('ai.provider.storeFailed', { e: String(e) })));
      setHas(!!next);
      setEditing(false);
      setKey('');
    } catch (e) {
      setProblem(String(e));
    }
    setBusy(false);
  };
  if (has === null) return null;
  return (
    <div data-search-key className="mt-5 space-y-2">
      <div className="text-body font-medium">{t('ai.search.title')}</div>
      <p className={`text-label ${dim}`}>{t(has ? 'ai.search.on' : 'ai.search.off')}</p>
      {editing ? (
        <form className="flex flex-wrap items-center gap-2" noValidate onSubmit={(e) => (e.preventDefault(), key.trim() && void store(key.trim()))}>
          <input type="password" aria-label={t('ai.search.key')} placeholder={t('ai.search.key')} autoComplete="off" autoFocus className={`${field} min-w-[12rem] flex-1 [&::-ms-reveal]:hidden`} value={key} onChange={(e) => setKey(e.target.value)} />
          <button type="submit" className={primary} disabled={busy || !key.trim()}>{t(busy ? 'ai.provider.testing' : 'ai.provider.save')}</button>
          <button type="button" className={smallButton} onClick={() => (setEditing(false), setKey(''), setProblem(''))}>{t('common.cancel')}</button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" className={smallButton} onClick={() => setEditing(true)}>{t(has ? 'ai.search.change' : 'ai.search.add')}</button>
          {has && <button type="button" className={link} disabled={busy} onClick={() => void store('')}>{t('ai.provider.remove')}</button>}
          <button type="button" className={link} onClick={() => void openExternal('https://app.tavily.com')}>{t('ai.provider.getKey')}</button>
        </div>
      )}
      {problem && <p role="alert" className="text-label text-[var(--color-blocked-text)] [overflow-wrap:anywhere]">{problem}</p>}
    </div>
  );
}

const CUSTOM = 'custom';

/** One service's settings. Saving asks the service first, so a wrong key is
 *  found here and not in the middle of a conversation. */
function Form({ provider, onDone }: { provider?: Provider; onDone: () => void }) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const lang = prefs.language === 'en' ? 'en' : 'zh';
  const [preset, setPreset] = useState(provider ? provider.preset ?? CUSTOM : PRESETS[0]!.id);
  const from = PRESETS.find((p) => p.id === preset);
  const [name, setName] = useState(provider?.name ?? '');
  const [url, setUrl] = useState(provider?.url ?? from?.url ?? '');
  const [key, setKey] = useState('');
  const [shown, setShown] = useState(false);
  const [model, setModel] = useState(provider?.model ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; canSave?: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setProblem(null);
  };

  const save = async (anyway = false) => {
    const clean = cleanUrl(url);
    const title = name.trim() || (from ? from.name[lang] : clean ? new URL(clean).host : '');
    if (!clean) return setProblem({ text: t('ai.provider.badUrl') });
    if (!key.trim() && !provider && from && !from.noKey) return setProblem({ text: t('ai.provider.needKey') });
    // The stored key belongs to the address it was entered for.
    if (!key.trim() && provider && new URL(provider.url).host !== new URL(clean).host && !from?.noKey) return setProblem({ text: t('ai.provider.needKeyAgain') });
    const next = { ...(provider ? { id: provider.id } : {}), name: title, url: clean, ...(from ? { preset } : {}), ...(model.trim() ? { model: model.trim() } : {}) };
    setBusy(true);
    setProblem(null);
    try {
      if (!anyway) await askModels(next, key.trim() || (provider ? await providerKey(provider) : ''));
    } catch (e) {
      if (alive.current) setProblem({ text: aiErrorText(t, e), canSave: true });
      return setBusy(false);
    }
    // Closed or cancelled while it was being checked: nothing is saved.
    if (!alive.current) return;
    try {
      const saved = await saveProvider(next, key.trim());
      void testProvider(saved);
      onDone();
    } catch (e) {
      setProblem({ text: t('ai.provider.storeFailed', { e: String(e) }) });
      setBusy(false);
    }
  };

  const line = 'grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 text-label';
  return (
    <form
      data-provider-form
      className="space-y-2.5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {!provider && (
        <div className={line}>
          <span className={dim}>{t('ai.provider.service')}</span>
          <Select
            value={preset}
            options={[...PRESETS.map((p) => ({ value: p.id, label: p.name[lang] })), { value: CUSTOM, label: t('ai.provider.custom') }]}
            onChange={edit((id: string) => {
              setPreset(id);
              setUrl(PRESETS.find((p) => p.id === id)?.url ?? '');
              setModel('');
            })}
          />
        </div>
      )}
      <label className={line}>
        <span className={dim}>{t('ai.provider.name')}</span>
        <input className={field} value={name} placeholder={from?.name[lang] ?? t('ai.provider.optional')} onChange={(e) => edit(setName)(e.target.value)} />
      </label>
      <label className={line}>
        <span className={dim}>{t('ai.provider.url')}</span>
        <input className={field} value={url} spellCheck={false} placeholder={from?.url ?? 'https://…/v1'} onChange={(e) => edit(setUrl)(e.target.value)} />
      </label>
      <div className={line}>
        <label htmlFor="ai-provider-key" className={dim}>{t('ai.provider.key')}</label>
        <div className="relative">
          <input
            id="ai-provider-key"
            type={shown ? 'text' : 'password'}
            className={`${field} pr-8 [&::-ms-reveal]:hidden`}
            value={key}
            autoComplete="off"
            spellCheck={false}
            placeholder={provider ? t('ai.provider.keepKey') : from?.noKey ? t('ai.provider.noKey') : ''}
            onChange={(e) => edit(setKey)(e.target.value)}
          />
          <button type="button" className={`absolute inset-y-0 right-0 px-2 ${dim} hover:text-[var(--color-fg)]`} {...tip(t(shown ? 'ai.provider.hideKey' : 'ai.provider.showKey'))} onClick={() => setShown((v) => !v)}>
            {shown ? <EyeOff size={ICON.md} /> : <Eye size={ICON.md} />}
          </button>
        </div>
      </div>
      <label className={line}>
        <span className={dim}>{t('ai.provider.model')}</span>
        <input className={field} value={model} spellCheck={false} placeholder={t('ai.provider.modelHint')} onChange={(e) => edit(setModel)(e.target.value)} />
      </label>
      <p className={`text-caption ${dim}`}>
        {t('ai.provider.keyNote')}
        {from?.keys && (
          <button type="button" className="ml-1 text-[var(--color-accent)] outline-none hover:underline focus-visible:underline" onClick={() => void openExternal(from.keys!)}>{t('ai.provider.getKey')}</button>
        )}
      </p>
      {problem && <p role="alert" className="text-label text-[var(--color-blocked-text)] [overflow-wrap:anywhere]">{problem.text}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primary} disabled={busy}>{t(busy ? 'ai.provider.testing' : 'ai.provider.save')}</button>
        <button type="button" className={smallButton} onClick={onDone}>{t('common.cancel')}</button>
        {problem?.canSave && <button type="button" className={link} onClick={() => void save(true)}>{t('ai.provider.saveAnyway')}</button>}
      </div>
    </form>
  );
}
