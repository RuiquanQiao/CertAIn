import { useRef, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import { tidyProject } from '@/lib/projects';
import { Popover } from './ui/Popover';

/** The project a task belongs to: typed, or chosen from those in use. */
export function ProjectInput({ value, inherited, known, onCommit }: { value: string; inherited?: string; known: string[]; onCommit: (v: string) => void }) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLInputElement | null>(null);
  const q = draft.trim().toLowerCase();
  const list = known.filter((k) => (q === value.toLowerCase() ? true : k.toLowerCase().includes(q))).slice(0, 8);
  const commit = (v: string) => {
    const next = v ? tidyProject(v, known) : '';
    setDraft(next);
    setOpen(false);
    setAt(-1);
    if (next !== value) onCommit(next);
  };
  return (
    <>
      <input
        ref={box}
        role="combobox"
        aria-expanded={open && list.length > 0}
        aria-label={t('project.label')}
        value={draft}
        placeholder={inherited ?? t('detail.empty')}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setDraft(e.target.value);
          setOpen(true);
          setAt(-1);
        }}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) {
            e.preventDefault();
            setOpen(true);
            setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : list.length - (i < 0 ? 0 : 1))) % list.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            commit(at >= 0 ? list[at]! : draft);
          } else if (e.key === 'Escape' && open) {
            e.preventDefault();
            setOpen(false);
          }
        }}
        className="h-[1.875rem] min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 text-body outline-none placeholder:text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] focus:bg-[var(--color-bg-hover)]"
      />
      {open && list.length > 0 && (
        <Popover anchor={box.current} onClose={() => setOpen(false)} className="p-1" role="listbox" data-projects>
          {list.map((p, i) => (
            // Before the field loses the focus, which would keep what was typed so far.
            <button key={p} type="button" role="option" aria-selected={i === at} onPointerDown={(e) => { e.preventDefault(); commit(p); }} className={clsx('block w-full max-w-[18rem] truncate rounded-md px-3 py-1.5 text-left text-body hover:bg-[var(--color-bg-hover)]', i === at && 'bg-[var(--color-bg-hover)]')}>
              {p}
            </button>
          ))}
        </Popover>
      )}
    </>
  );
}
