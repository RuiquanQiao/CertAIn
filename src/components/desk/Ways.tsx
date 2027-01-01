import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { useAgentRules } from '@/hooks/useAgentRules';
import { ASPECTS, setRules, type Aspect, type Rule } from '@/lib/agent/rules';
import { strike, useHabits } from '@/lib/agent/craft';
import { useT } from '@/lib/i18n';
import { localDateString } from '@/lib/calendarDays';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';
import { LearnedList } from './LearnedList';
import { act, dim, head } from './parts';

const DEFAULTS = ['finish', 'dates', 'results', 'blocks', 'fill', 'three', 'count', 'elsewhere', 'habit'] as const;
const field =
  'field-sizing-content block w-full min-w-0 flex-1 resize-none bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]';
const list = 'mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]';
/** Leaves the field on Enter, which keeps what was written. */
const onEnter = (then: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void) => (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  e.preventDefault();
  then(e);
};

/**
 * How the assistant works (docs/ai-agent.md 4.2): what this user has asked of
 * it, what it has concluded from his choices, and under both what it does for
 * everyone. Ways of working only; what he wants done is with the matters of the
 * conversation, and who he is, in his profile.
 */
export function Ways() {
  const t = useT();
  const rules = useAgentRules();
  const [draft, setDraft] = useState('');
  const box = useRef<HTMLTextAreaElement | null>(null);
  const save = () => {
    if (!draft.trim()) return;
    setRules([...rules, { text: draft, at: Date.now() }]);
    setDraft('');
  };
  const add = () => {
    save();
    box.current?.focus();
  };
  const groups = [...(Object.keys(ASPECTS) as Aspect[]), undefined]
    .map((about) => ({ about, of: rules.filter((r) => r.about === about) }))
    .filter((g) => g.of.length);
  return (
    <div className="space-y-9">
      <div data-rules>
        <h3 className={head}>{t('rules.mine')}</h3>
        <p className={clsx(dim, 'mt-1')}>{t('rules.mine.hint')}</p>
        {groups.map((g) => (
          <section key={g.about ?? ''} data-aspect={g.about ?? ''} className="mt-5">
            {(g.about || groups.length > 1) && <h4 className="text-body font-medium">{t(`rules.about.${g.about ?? 'other'}`)}</h4>}
            <ul className={clsx(list, 'mt-2!')}>{g.of.map((r) => <Requirement key={r.text} r={r} rules={rules} />)}</ul>
          </section>
        ))}
        <div className="mt-5 flex items-start gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] py-1 pl-3 pr-1 focus-within:border-[var(--color-accent)]">
          <textarea
            ref={box}
            rows={1}
            data-rule-new
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={onEnter(add)}
            placeholder={t('rules.placeholder')}
            aria-label={t('rules.new')}
            className={clsx(field, 'py-1.5')}
          />
          {/* Keeps the focus: saving the draft would redraw the row under the click. */}
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={add} className={act} {...tip(t('rules.add'))}><Plus size={ICON.lg} /></button>
        </div>
      </div>
      <Habits />
      <LearnedList way title={<><h3 className={head}>{t('rules.changes')}</h3><p className={clsx(dim, 'mb-3 mt-1')}>{t('rules.changes.hint')}</p></>} />
      <section data-defaults>
        <h3 className={head}>{t('rules.default')}</h3>
        <p className={clsx(dim, 'mt-1')}>{t('rules.default.hint')}</p>
        <ul className={list}>
          {DEFAULTS.map((k) => {
            const own = rules.find((r) => r.over === k);
            return (
              <li key={k} className="py-2.5 text-body [overflow-wrap:anywhere]">
                {t(`rules.default.${k}`)}
                {own && <p data-replaced className={clsx(dim, 'mt-0.5')}>{t('rules.replaced', { x: own.text })}</p>}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function Requirement({ r, rules }: { r: Rule; rules: Rule[] }) {
  const t = useT();
  const note = [r.at && localDateString(r.at), r.said && `“${r.said}”`].filter(Boolean).join(' · ');
  return (
    <li data-rule className="flex items-start gap-1 py-1.5">
      <div className="min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]">
        <textarea
          rows={1}
          defaultValue={r.text}
          aria-label={t('rules.item')}
          className={field}
          onBlur={(e) => {
            if (e.target.value.trim() !== r.text) setRules(rules.map((x) => (x.text === r.text ? { ...x, text: e.target.value } : x)));
          }}
          onKeyDown={onEnter((e) => e.currentTarget.blur())}
        />
        {note && <p data-said className={clsx(dim, 'mt-0.5')}>{note}</p>}
        {r.over && <p data-over className={clsx(dim, 'mt-0.5')}>{t('rules.over', { t: t(`rules.short.${r.over}`), d: r.since ? localDateString(r.since) : '' })}</p>}
      </div>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setRules(rules.filter((x) => x.text !== r.text))} className={act} {...tip(t('common.delete'))}>
        <Trash2 size={ICON.md} />
      </button>
    </li>
  );
}

/** Concluded from what was accepted, trimmed and declined. */
function Habits() {
  const t = useT();
  const habits = useHabits();
  return (
    <section data-habits>
      <h3 className={head}>{t('craft.title')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t(habits.length ? 'craft.hint' : 'craft.none')}</p>
      {habits.length > 0 && (
        <ul className={list}>
          {habits.map((h) => (
            <li key={h.id} className="flex items-start gap-1 py-2">
              <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
                <p className="text-body">{h.text}</p>
                {h.from && <p className={dim}>{t('craft.from', { x: h.from })}</p>}
              </div>
              <button type="button" className={act} onClick={() => void strike(h.id)} {...tip(t('craft.strike'))}><Trash2 size={ICON.md} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
