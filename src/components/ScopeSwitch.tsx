import { Archive, Inbox, Layers2 } from 'lucide-react';
import clsx from 'clsx';
import type { TaskScope } from '@/lib/taskScope';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';

const SCOPES: Array<{ key: TaskScope; icon: React.ComponentType<{ size?: number }> }> = [
  { key: 'current', icon: Inbox },
  { key: 'archive', icon: Archive },
  { key: 'all', icon: Layers2 },
];

/** Which tasks the planning views show. Sits in the sidebar because it governs
 *  every one of them at once; the record views ignore it (V6). */
export function ScopeSwitch({
  scope,
  counts,
  collapsed,
  onChange,
}: {
  scope: TaskScope;
  counts: Record<TaskScope, number>;
  collapsed: boolean;
  onChange: (s: TaskScope) => void;
}) {
  const t = useT();
  const move = (step: number) => {
    const i = SCOPES.findIndex((s) => s.key === scope);
    onChange(SCOPES[(i + step + SCOPES.length) % SCOPES.length]!.key);
  };
  return (
    <div
      role="radiogroup"
      aria-label={t('scope.label')}
      data-scope-switch
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        move(step);
        const next = (SCOPES.findIndex((s) => s.key === scope) + step + SCOPES.length) % SCOPES.length;
        (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
      }}
      className={clsx('flex gap-0.5 rounded-md bg-[var(--color-bg)] p-0.5', collapsed && 'flex-col')}
    >
      {SCOPES.map(({ key, icon: Icon }) => {
        const on = key === scope;
        const label = t(`scope.${key}`);
        return (
          <button
            key={key}
            role="radio"
            aria-checked={on}
            aria-label={label}
            data-scope={key}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(key)}
            {...tip(t('scope.tip', { s: label, n: counts[key] }))}
            className={clsx(
              'flex h-7 flex-1 items-center justify-center whitespace-nowrap rounded text-xs transition-colors',
              collapsed && 'flex-none',
              on
                ? 'bg-[var(--color-bg-hover)] font-medium text-[var(--color-fg)]'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
            )}
          >
            {collapsed ? <Icon size={14} /> : label}
          </button>
        );
      })}
    </div>
  );
}
