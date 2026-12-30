import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useAgentRules } from '@/hooks/useAgentRules';
import { setRules } from '@/lib/agent/rules';
import { useT } from '@/lib/i18n';
import { localDateString } from '@/lib/calendarDays';
import { ICON } from '@/lib/iconSize';
import { tip } from './ui/tip';

const DEFAULTS = ['finish', 'dates', 'results', 'blocks', 'fill', 'three', 'count', 'elsewhere', 'habit'] as const;
const field =
  'field-sizing-content block w-full min-w-0 flex-1 resize-none bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]';

/** What the user asks of the assistant, above what it does unless told
 *  otherwise (docs/ai-agent.md 2.11). */
export function RulesSection() {
  const t = useT();
  const rules = useAgentRules();
  const [draft, setDraft] = useState('');
  const box = useRef<HTMLTextAreaElement | null>(null);
  const save = () => {
    if (!draft.trim()) return;
    setRules([...rules, { text: draft }]);
    setDraft('');
  };
  const add = () => {
    save();
    box.current?.focus();
  };
  return (
    <div data-rules>
      <h3 className="text-body font-medium">{t('rules.mine')}</h3>
      <p className="mt-0.5 text-label text-[var(--color-fg-dim)]">{t('rules.mine.hint')}</p>
      <div className="mt-3 divide-y divide-[var(--color-border)] rounded-md border border-[var(--color-border)] bg-[var(--color-bg)]">
        {rules.map((r, i) => (
          <div key={`${i}:${r.text}`} data-rule className="flex items-start gap-2 py-1.5 pl-3 pr-1.5">
            <div className="min-w-0 flex-1 py-1">
              <textarea
              rows={1}
              defaultValue={r.text}
              aria-label={t('rules.item', { n: i + 1 })}
              className={field}
              onBlur={(e) => {
                if (e.target.value.trim() !== r.text) setRules(rules.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)));
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
            />
            {r.over && (
              <p className="mt-0.5 text-label text-[var(--color-fg-dim)]">
                {t('rules.over', { t: t(`rules.short.${r.over}`), d: r.since ? localDateString(r.since) : '' })}
              </p>
            )}
            </div>
            <button
              type="button"
              aria-label={t('rules.remove', { n: i + 1 })}
              // Keeps the focus: saving the edit would redraw the row under the click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setRules(rules.filter((_, j) => j !== i))}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              {...tip(t('common.delete'))}
            >
              <Trash2 size={ICON.md} />
            </button>
          </div>
        ))}
        <div className="flex items-start gap-2 py-1.5 pl-3 pr-1.5">
          <textarea
            ref={box}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add();
              }
            }}
            placeholder={t('rules.placeholder')}
            aria-label={t('rules.new')}
            className={`${field} py-1`}
          />
          <button
            type="button"
            aria-label={t('rules.add')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={add}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            {...tip(t('rules.add'))}
          >
            <Plus size={ICON.lg} />
          </button>
        </div>
      </div>

      <h3 className="mt-8 text-body font-medium">{t('rules.default')}</h3>
      <p className="mt-0.5 text-label text-[var(--color-fg-dim)]">{t('rules.default.hint')}</p>
      <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {DEFAULTS.map((k) => (
          <li key={k} className="px-1 py-2.5 text-body">
            {t(`rules.default.${k}`)}
            {rules.some((r) => r.over === k) && (
              <p className="mt-0.5 text-label text-[var(--color-fg-dim)]">{t('rules.replaced', { n: rules.findIndex((r) => r.over === k) + 1 })}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
