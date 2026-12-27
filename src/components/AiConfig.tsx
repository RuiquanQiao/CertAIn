import { useEffect } from 'react';
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { format, isSameDay } from 'date-fns';
import { API_KEY, apiEffort, apiModel, apiModels, apiName, loadApiModels, setApiEffort, setApiModel, shortName } from '@/lib/ai/api';
import {
  canUseClaude, checkClaude, CLAUDE_EFFORTS, CLAUDE_MODELS, claudeEffort, claudeModel, claudePlan, claudeState, claudeUsage,
  setAiSource, setClaudeEffort, setClaudeModel, useAiSource, type AiSource,
} from '@/lib/ai/source';
import { openExternal } from '@/lib/openExternal';
import { useDateFmt, useT } from '@/lib/i18n';

const INSTALL_URL = 'https://code.claude.com/docs/en/setup';
export const CLAUDE_NAMES: Record<string, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
const dim = 'text-[var(--color-fg-dim)]';

interface Option {
  value: string;
  label: string;
  note?: string;
}

/** One of several, as a group of the app's own radio buttons: Tab reaches the
 *  chosen one, the arrow keys move the choice. */
function Choice({ label, value, options, onPick, className, item }: {
  label: string;
  value: string;
  options: Option[];
  onPick: (v: string) => void;
  className: string;
  item: (o: Option, on: boolean) => { className: string; children: React.ReactNode };
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={className}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (!by) return;
        e.preventDefault();
        const i = options.findIndex((o) => o.value === value);
        const next = (i + by + options.length) % options.length;
        onPick(options[next]!.value);
        (e.currentTarget.children[next] as HTMLElement).focus();
      }}
    >
      {options.map((o) => {
        const on = o.value === value;
        const { className: cls, children } = item(o, on);
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-value={o.value}
            tabIndex={on ? 0 : -1}
            onClick={() => onPick(o.value)}
            className={clsx('outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-accent)]', cls)}
          >
            {children}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Which AI answers, and how. Two levels, drawn as such: first the service
 * (Claude Code or the API), a switch at the top; below it, only the settings
 * of the one that is on. The composer's menu and Settings show the same thing.
 *
 * `steady` keeps the height of the taller service, so a panel that grows
 * upwards does not move the switch from under the pointer.
 */
export function AiConfig({ steady }: { steady?: boolean }) {
  const t = useT();
  const source = useAiSource();
  const state = claudeState();
  const plan = claudePlan();
  useEffect(() => {
    void checkClaude();
    void loadApiModels();
  }, []);

  const services: Array<Option & { value: AiSource }> = [
    {
      value: 'claude',
      label: 'Claude Code',
      note: state === 'ready' && plan ? t('ai.claude.readyPlan', { p: plan.charAt(0).toUpperCase() + plan.slice(1) }) : t(`ai.claude.${state}`),
    },
    { value: 'api', label: API_KEY ? `${apiName()} API` : 'API', note: t(API_KEY ? 'ai.api.ready' : 'ai.api.none') },
  ];

  return (
    <div data-ai-config className="space-y-3">
      {canUseClaude() && (
        <Choice
          label={t('ai.service')}
          value={source}
          options={services}
          onPick={(v) => setAiSource(v as AiSource)}
          className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--color-bg-hover)] p-1"
          item={(o, on) => ({
            className: clsx(
              'min-w-0 rounded-lg px-2.5 py-1.5 text-left transition-colors',
              on ? 'bg-[var(--color-bg)] shadow-sm' : `${dim} hover:text-[var(--color-fg)]`,
            ),
            children: (
              <>
                <span className={clsx('flex items-center gap-1.5 text-body', on && 'font-medium')}>
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {on && <Check size={13} className="shrink-0 text-[var(--color-accent)]" />}
                </span>
                <span className={`mt-0.5 block text-caption ${dim}`}>{o.note}</span>
              </>
            ),
          })}
        />
      )}
      <div className="grid">
        {(['claude', 'api'] as const).map(
          (s) =>
            (s === source || (steady && canUseClaude())) && (
              <div key={s} data-ai-settings={s} aria-hidden={s !== source} className={clsx('col-start-1 row-start-1 min-w-0 space-y-3', s !== source && 'invisible')}>
                {s === 'claude' ? <ClaudeSettings /> : <ApiSettings />}
              </div>
            ),
        )}
      </div>
    </div>
  );
}

const Head = ({ children }: { children: React.ReactNode }) => <div className={`mb-1 px-1 text-label ${dim}`}>{children}</div>;

function Models({ value, options, onPick }: { value: string; options: Option[]; onPick: (v: string) => void }) {
  const t = useT();
  return (
    <div>
      <Head>{t('ai.model')}</Head>
      <Choice
        label={t('ai.model')}
        value={value}
        options={options}
        onPick={onPick}
        className="max-h-56 overflow-y-auto rounded-lg border border-[var(--color-border)] p-1"
        item={(o, on) => ({
          className: clsx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body hover:bg-[var(--color-bg-hover)]', on && 'font-medium'),
          children: (
            <>
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.note && <span className={`shrink-0 text-caption font-normal ${dim}`}>{o.note}</span>}
              <Check size={13} className={clsx('shrink-0 text-[var(--color-accent)]', !on && 'invisible')} />
            </>
          ),
        })}
      />
    </div>
  );
}

function Efforts({ value, options, onPick }: { value: string; options: Option[]; onPick: (v: string) => void }) {
  const t = useT();
  return (
    <div>
      <Head>{t('chat.effort')}</Head>
      <Choice
        label={t('chat.effort')}
        value={value}
        options={options}
        onPick={onPick}
        className="grid grid-cols-3 gap-1"
        item={(o, on) => ({
          className: clsx(
            'h-7 truncate rounded-md px-1 text-label transition-colors',
            on ? 'bg-[var(--color-accent)]/15 font-medium text-[var(--color-accent)]' : `${dim} hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]`,
          ),
          children: o.label,
        })}
      />
    </div>
  );
}

const helpButton =
  'whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';

function ClaudeSettings() {
  const t = useT();
  const { locale } = useDateFmt();
  const state = claudeState();
  if (state === 'missing' || state === 'loggedOut')
    return (
      <div className="space-y-2 px-1">
        <p className={`text-label ${dim}`}>{t(`ai.claude.${state}Help`)}</p>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={helpButton} onClick={() => void checkClaude()}>{t('ai.claude.recheck')}</button>
          {state === 'missing' && (
            <button type="button" className={helpButton} onClick={() => void openExternal(INSTALL_URL)}>{t('ai.claude.install')}</button>
          )}
        </div>
      </div>
    );
  const usage = claudeUsage();
  return (
    <>
      <Models value={claudeModel()} onPick={setClaudeModel} options={CLAUDE_MODELS.map((m) => ({ value: m, label: m ? CLAUDE_NAMES[m]! : t('ai.model.default') }))} />
      <Efforts value={claudeEffort()} onPick={setClaudeEffort} options={CLAUDE_EFFORTS.map((e) => ({ value: e, label: t(`chat.effort.${e || 'default'}`) }))} />
      {usage.length > 0 && (
        <div>
          <Head>{t('chat.usage')}</Head>
          {usage.map((w) => {
            const name = t(`chat.usage.${w.id}`);
            const pct = Math.round(w.used * 100);
            return (
              <div key={w.id} className="px-1 pb-1.5 text-label">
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

function ApiSettings() {
  const t = useT();
  if (!API_KEY) return <p className={`px-1 text-label [overflow-wrap:anywhere] ${dim}`}>{t('agent.notConfigured')}</p>;
  const model = apiModel();
  const level = (e: string) => {
    const key = `chat.effort.${e}`;
    const known = t(key);
    return known === key ? e : known;
  };
  return (
    <>
      <Models
        value={model.id}
        onPick={setApiModel}
        options={apiModels().map((m) => ({ value: m.id, label: shortName(m), ...(m.images === undefined ? {} : { note: t(m.images ? 'ai.model.images' : 'ai.model.text') }) }))}
      />
      {model.efforts.length > 0 && (
        <Efforts
          value={apiEffort()}
          onPick={setApiEffort}
          options={[
            { value: '', label: model.defaultEffort ? t('chat.effort.defaultOf', { e: level(model.defaultEffort) }) : t('chat.effort.default') },
            ...['none', ...model.efforts].map((e) => ({ value: e, label: level(e) })),
          ]}
        />
      )}
    </>
  );
}
