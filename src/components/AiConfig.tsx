import { useEffect, useRef, useState } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import clsx from 'clsx';
import { format, isSameDay } from 'date-fns';
import {
  apiEffort, apiPick, loadApiModels, modelsOf, providers, providerState, setApiEffort, setApiPick, shortName,
} from '@/lib/ai/api';
import {
  canUseClaude, checkClaude, claudeEffort, claudeModel, claudeModels, claudePlan, claudeState, claudeUsage,
  setAiSource, setClaudeEffort, setClaudeModel, useAiSource, type AiSource,
} from '@/lib/ai/source';
import { loadClaudeModels } from '@/lib/ai/claudeCode';
import { RunIcon } from '@/components/ui/RunIcon';
import { aiErrorText } from '@/lib/ai/errors';
import { openSettings } from '@/lib/openSettings';
import { ClaudeAccess } from './ClaudeAccess';
import { useDateFmt, useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

/**
 * The two choices about the AI, each a panel of its own (the composer has a
 * button for each, Settings shows both): WHAT RUNS (Claude Code, an API, and
 * whatever comes next: one row each) and THE MODEL it uses. Under the API the
 * models are grouped by service, so picking one picks the service too.
 */
const dim = 'text-[var(--color-fg-dim)]';
export const smallButton =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:pointer-events-none disabled:opacity-40';

interface Option {
  value: string;
  label: string;
  note?: string;
  icon?: React.ReactNode;
}

/** One of several, as a group of the app's own radio buttons: Tab reaches the
 *  chosen one, the arrow keys move the choice. */
export function Choice({ label, value, groups, onPick, onCommit, className, item }: {
  label: string;
  value: string;
  groups: Array<{ id: string; head?: React.ReactNode; options: Option[] }>;
  onPick: (v: string) => void;
  /** Clicked or confirmed, rather than passed by with the arrow keys. */
  onCommit?: () => void;
  className: string;
  item: (o: Option, on: boolean) => { className: string; children: React.ReactNode };
}) {
  const all = groups.flatMap((g) => g.options);
  const reached = all.some((o) => o.value === value) ? value : all[0]?.value;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={className}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (!by || !all.length) return;
        e.preventDefault();
        const i = all.findIndex((o) => o.value === reached);
        const next = (i + by + all.length) % all.length;
        onPick(all[next]!.value);
        e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')[next]!.focus();
      }}
    >
      {groups.map((g) => (
        <div key={g.id} className="contents">
          {g.head}
          {g.options.map((o) => {
            const on = o.value === value;
            const { className: cls, children } = item(o, on);
            return (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={o.value === reached ? 0 : -1}
                onClick={() => {
                  onPick(o.value);
                  onCommit?.();
                }}
                className={clsx('outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--color-accent)]', cls)}
              >
                {children}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const row = (o: Option, on: boolean) => ({
  className: 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body hover:bg-[var(--color-bg-hover)]',
  children: (
    <>
      {o.icon}
      <span className={clsx('min-w-0 flex-1 truncate', on && 'font-medium')}>{o.label}</span>
      {o.note && <span className={`max-w-[60%] shrink-0 truncate text-caption ${dim}`}>{o.note}</span>}
      <Check size={ICON.md} className={clsx('shrink-0 text-[var(--color-accent)]', !on && 'invisible')} />
    </>
  ),
});

export const RUN_NAMES: Record<AiSource, string> = { claude: 'Claude Code', api: 'API' };

/** What runs the assistant. */
export function RunModes({ onPicked }: { onPicked?: () => void }) {
  const t = useT();
  const source = useAiSource();
  const state = claudeState();
  const plan = claudePlan();
  useEffect(() => void checkClaude(), []);
  const names = providers().map((p) => p.name);
  const notes: Record<AiSource, string> = {
    claude: state === 'ready' && plan ? t('ai.claude.readyPlan', { p: plan.charAt(0).toUpperCase() + plan.slice(1) }) : t(`ai.claude.${state}`),
    api: names.length > 2 ? t('ai.api.count', { n: names.length }) : names.join(t('ai.listSep')) || t('ai.api.none'),
  };
  return (
    <Choice
      label={t('ai.run')}
      value={source}
      groups={[{ id: 'all', options: (['claude', 'api'] as const).filter((s) => s === 'api' || canUseClaude()).map((s) => ({ value: s, label: RUN_NAMES[s], note: notes[s], icon: <RunIcon source={s} /> })) }]}
      onPick={(v) => setAiSource(v as AiSource)}
      className="flex flex-col"
      onCommit={onPicked}
      item={row}
    />
  );
}

/** The model, and how hard it thinks, for what is running now. */
export function ModelSettings({ inMenu }: { inMenu?: boolean }) {
  return <div className="space-y-3">{useAiSource() === 'claude' ? <ClaudeSettings /> : <ApiSettings inMenu={inMenu} />}</div>;
}

const Head = ({ children }: { children: React.ReactNode }) => <div className={`mb-1 px-2 text-label ${dim}`}>{children}</div>;

function Efforts({ value, preset, options, onPick }: { value: string; preset?: string; options: Option[]; onPick: (v: string) => void }) {
  const t = useT();
  return (
    <div>
      <Head>{t('chat.effort')}</Head>
      <Choice
        label={t('chat.effort')}
        value={value}
        groups={[{ id: 'all', options }]}
        onPick={onPick}
        className="flex flex-wrap gap-1"
        item={(o, on) => ({
          className: clsx(
            'min-h-7 min-w-14 whitespace-nowrap rounded-md px-2 text-label transition-colors',
            on ? 'bg-[var(--color-accent)]/15 text-[var(--color-fg)]' : `${dim} hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]`,
          ),
          children: (
            <>
              {o.label}
              {o.value === preset && <span className={clsx('ml-1.5 text-caption font-normal', on ? 'text-[color-mix(in_srgb,var(--color-fg)_80%,transparent)]' : dim)}>{t('ai.model.default')}</span>}
            </>
          ),
        })}
      />
    </div>
  );
}

function ClaudeSettings() {
  const t = useT();
  const { locale } = useDateFmt();
  const state = claudeState();
  useEffect(() => void checkClaude(), []);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (state === 'ready') void loadClaudeModels().then(() => setAsked(true));
  }, [state]);
  if (state === 'missing' || state === 'loggedOut')
    return (
      <div className="px-2 py-1"><ClaudeAccess /></div>
    );
  const usage = claudeUsage();
  const models = claudeModels();
  const model = claudeModel();
  return (
    <>
      {models.length > 0 ? (
        <Choice
          label={t('ai.model')}
          value={model?.value ?? ''}
          groups={[{ id: 'claude', options: models.map((m) => ({ value: m.value, label: m.name, ...(m.isDefault ? { note: t('ai.model.default') } : {}) })) }]}
          onPick={setClaudeModel}
          className="flex max-h-64 flex-col overflow-y-auto"
          item={row}
        />
      ) : (
        <p className={`px-2 py-1 text-label ${dim}`}>{t(asked ? 'ai.claude.noModels' : 'ai.claude.models')}</p>
      )}
      {model && model.efforts.length > 0 && (
        <Efforts value={claudeEffort()} preset={model.defaultEffort} onPick={setClaudeEffort} options={model.efforts.map((e) => ({ value: e, label: t(`chat.effort.${e}`) }))} />
      )}
      {usage.length > 0 && (
        <div>
          <Head>{t('chat.usage')}</Head>
          {usage.map((w) => {
            const name = t(`chat.usage.${w.id}`);
            const pct = Math.round(w.used * 100);
            return (
              <div key={w.id} className="px-2 pb-1.5 text-label">
                <div className="flex flex-wrap justify-between gap-x-2">
                  <span>{name === `chat.usage.${w.id}` ? w.id : name}</span>
                  <span className={`tabular-nums ${dim}`}>
                    {t('chat.usage.used', { p: pct })}
                    {w.resetsAt && t('chat.usage.resets', { d: format(w.resetsAt, isSameDay(w.resetsAt, Date.now()) ? 'HH:mm' : t('chat.fmt.dayTime'), { locale }) })}
                  </span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--color-bg-hover)]">
                  <div className={clsx('h-full rounded-full', pct >= 90 ? 'bg-[var(--color-blocked)]' : 'bg-[var(--color-accent)]')} style={{ width: `${Math.min(100, pct)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

/** More models than this and there is a search field. */
const SEARCH_FROM = 9;

function ApiSettings({ inMenu }: { inMenu?: boolean }) {
  const t = useT();
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => void loadApiModels(), []);
  const list = providers();
  const pick = apiPick();
  // Bring the model in use into sight: the list can be long.
  const chosen = pick && `${pick.provider.id}\n${pick.model.id}`;
  useEffect(() => {
    const on = box.current?.querySelector<HTMLElement>('[aria-checked=true]');
    const scroller = on?.closest<HTMLElement>('[role=radiogroup]');
    if (on && scroller) scroller.scrollTop = on.offsetTop - scroller.clientHeight / 2;
  }, []);

  if (!list.length)
    return (
      <div className="space-y-2 px-2 py-1">
        <p className={`text-label ${dim}`}>{t('agent.notConfigured')}</p>
        {inMenu && <button type="button" className={smallButton} onClick={() => openSettings('ai')}><Plus size={ICON.md} />{t('ai.provider.add')}</button>}
      </div>
    );

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const total = list.reduce((n, p) => n + modelsOf(p).length, 0);
  const groups = list.map((provider) => {
    const all = modelsOf(provider);
    const options = all
      .filter((m) => words.every((w) => `${provider.name} ${m.name} ${m.id}`.toLowerCase().includes(w)))
      .map((model) => ({
        value: `${provider.id}\n${model.id}`,
        label: shortName({ provider, model }),
        ...(model.images === undefined ? {} : { note: t(model.images ? 'ai.model.images' : 'ai.model.text') }),
      }));
    const { busy, error } = providerState(provider.id);
    const trouble = all.length ? null : busy ? t('ai.provider.testing') : error ? aiErrorText(t, error) : null;
    return { id: provider.id, options, trouble, name: provider.name };
  }).filter((g) => g.options.length || (g.trouble && !words.length));
  const choose = (v: string) => {
    const [provider, ...model] = v.split('\n');
    setApiPick(provider!, model.join('\n'));
  };
  const level = (e: string) => {
    const known = t(`chat.effort.${e}`);
    return known === `chat.effort.${e}` ? e : known;
  };
  const { efforts = [], defaultEffort } = pick?.model ?? {};

  return (
    <div ref={box} className="space-y-3">
      <div>
        {total >= SEARCH_FROM && (
          <label className="mb-1 flex items-center gap-2 border-b border-[var(--color-border)] px-2 pb-2 pt-1">
            <Search size={ICON.md} className={`shrink-0 ${dim}`} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                const first = groups[0]?.options[0];
                if (e.key === 'Enter' && words.length && first) choose(first.value);
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  box.current?.querySelector<HTMLElement>('[role=radio][tabindex="0"]')?.focus();
                }
              }}
              placeholder={t('ai.model.search')}
              aria-label={t('ai.model.search')}
              className="min-w-0 flex-1 bg-transparent text-body outline-none"
            />
          </label>
        )}
        <Choice
          label={t('ai.model')}
          value={chosen ?? ''}
          groups={groups.map((g) => ({
            id: g.id,
            options: g.options,
            head: (
              <div className={`px-2 pb-0.5 pt-2 text-label first:pt-1 ${dim}`}>
                <div className="truncate">{g.name}</div>
                {g.trouble && <div className="mt-0.5 text-caption [overflow-wrap:anywhere]">{g.trouble}</div>}
              </div>
            ),
          }))}
          onPick={choose}
          className="relative flex max-h-64 flex-col overflow-y-auto"
          item={row}
        />
        {!groups.length && <p className={`px-2 py-3 text-label ${dim}`}>{t('ai.model.noMatch')}</p>}
      </div>
      {efforts.length > 0 && (
        <Efforts
          value={apiEffort() || (defaultEffort ?? '')}
          preset={defaultEffort}
          onPick={setApiEffort}
          options={[
            // A service that does not say which level it uses by itself.
            ...(defaultEffort ? [] : [{ value: '', label: t('chat.effort.default') }]),
            ...[...(apiPick()?.model.adaptive ? [] : ['none']), ...efforts].map((e) => ({ value: e, label: level(e) })),
          ]}
        />
      )}
      {inMenu && (
        <button type="button" onClick={() => openSettings('ai')} className={`w-full rounded-md border-t border-[var(--color-border)] px-2 pb-1 pt-2 text-left text-label ${dim} outline-none hover:text-[var(--color-fg)] focus-visible:text-[var(--color-fg)]`}>
          {t('ai.provider.manage')}
        </button>
      )}
    </div>
  );
}
