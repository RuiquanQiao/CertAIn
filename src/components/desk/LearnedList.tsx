import { useEffect, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { useAgentMemory } from '@/hooks/useAgentMemory';
import { useAgentRules } from '@/hooks/useAgentRules';
import { loadLearned, unlearn, useLearned, withWay, type Learned } from '@/lib/agent/learn';
import { withFact } from '@/lib/agent/memory';
import { localDateString } from '@/lib/calendarDays';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';
import { act, button } from './parts';

const SHOWN = 5;
/** What the assistant has changed by itself, on whose words: in what it knows
 *  of the user, or (`way`) in how he wants to be worked with. */
export function LearnedList({ title, way = false }: { title: React.ReactNode; way?: boolean }) {
  const t = useT();
  const log = useLearned().filter((x) => !!x.way === way);
  const { memory } = useAgentMemory();
  const rules = useAgentRules();
  const [all, setAll] = useState(false);
  useEffect(() => void loadLearned().catch(() => {}), []);
  if (!log.length) return null;
  const undoable = (x: Learned) => (way ? withWay(rules, { was: x.now, now: x.was }, 0) : withFact(memory, { was: x.now, now: x.was, section: x.section })) !== null;
  return (
    <div data-learned>
      {title}
      <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)]">
        {(all ? log : log.slice(0, SHOWN)).map((x) => (
          <li key={x.id} className="flex items-start gap-3 py-2 pl-3 pr-1.5">
            <div className="min-w-0 flex-1 break-words py-1 text-label leading-relaxed">
              {x.was && <div className="text-[var(--color-fg-dim)] line-through">{x.was}</div>}
              {x.now && <div>{x.now}</div>}
              <div className="mt-0.5 text-caption text-[var(--color-fg-dim)]">
                {[t(`profile.learned.${!x.was ? 'new' : x.now ? 'changed' : x.way || !x.said ? 'moved' : 'gone'}`), x.section, localDateString(x.at)].filter(Boolean).join(' · ')}
                {x.said && <div>{t('profile.learned.said', { said: x.said })}</div>}
              </div>
            </div>
            {/* Not when it has been rewritten since. */}
            {undoable(x) && <button type="button" onClick={() => void unlearn(x.id)} className={act} {...tip(t('profile.learned.undo'))}><Undo2 size={ICON.md} /></button>}
          </li>
        ))}
      </ul>
      {!all && log.length > SHOWN && <button type="button" onClick={() => setAll(true)} className={`${button} mt-3`}>{t('profile.learned.all', { n: log.length })}</button>}
    </div>
  );
}
