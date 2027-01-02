import {
  Archive,
  ArchiveRestore,
  ArrowDownToLine,
  ArrowUpFromLine,
  CalendarCheck,
  CalendarX,
  LayoutGrid,
  PanelRight,
  Play,
  Plus,
  Square,
  Trash2,
  Unlink,
} from 'lucide-react';
import { isOutOfPlay, type Task } from '@/types/domain';
import type { TodayControl } from '@/hooks/useToday';
import type { FeatureKey } from '@/lib/modules';
import type { ContextMenuEntry } from './ContextMenu';

/**
 * The right-click menu for a task — built once, used by every view that has one.
 *
 * It used to be copy-pasted per view, which is how the table and the graph ended
 * up with menus that were subtly different and had to be extended twice for
 * every new action. One builder means a row added here shows up everywhere, in
 * the same order, with the same wording and the same icon.
 */
export function taskMenuEntries({
  task,
  t,
  isTimerActive,
  hasParent,
  stackMember,
  today,
  features,
  onOpen,
  onAddChild,
  onToggleTimer,
  onToggleStack,
  onDetach,
  onTidy,
  onToggleArchive,
  onDelete,
}: {
  task: Task;
  t: (key: string) => string;
  isTimerActive: boolean;
  hasParent: boolean;
  /** The stack member this task belongs to: its own id when it was the task
   *  pushed, an ancestor's id when it's on the stack through one, `undefined`
   *  when it isn't on the stack. */
  stackMember: string | undefined;
  /** Today's picks (`lib/today.ts`) and how to add or take off this task. */
  today: TodayControl;
  /** What the user has on: rows of a feature that is off are left out. */
  features: ReadonlySet<FeatureKey>;
  onOpen: () => void;
  onAddChild: () => void;
  onToggleTimer: () => void;
  /** Pick up for / put down from the current campaign (`hooks/useStack.ts`). */
  onToggleStack: () => void;
  onDetach: () => void;
  /** On the graph, where what is in this task was placed by hand: have it arranged. */
  onTidy?: () => void;
  /** Archive the task with its subtree, or bring it back. */
  onToggleArchive: () => void;
  onDelete: () => void;
}): ContextMenuEntry[] {
  // Three states, not two: not on the stack / pushed in its own right / on the
  // stack because an ancestor was pushed. The third can't be toggled — a task
  // has no membership of its own to give back, and silently popping the ancestor
  // (taking its whole subtree with it) would be a much bigger action than the
  // row appears to offer. So it reports the fact and stays disabled.
  const isMember = stackMember === task.id;
  const viaParent = stackMember !== undefined && !isMember;
  return [
    { key: 'open', label: t('graph.menu.open'), icon: PanelRight, onSelect: onOpen },
    { key: 'addChild', label: t('graph.addChild'), icon: Plus, onSelect: onAddChild },
    ...(onTidy ? [{ key: 'tidy', label: t('graph.menu.tidy'), icon: LayoutGrid, onSelect: onTidy }] : []),
    ...(features.has('timer') || isTimerActive
      ? [{
          key: 'timer',
          label: t(isTimerActive ? 'timerCell.stop' : 'timerCell.start'),
          icon: isTimerActive ? Square : Play,
          onSelect: onToggleTimer,
        }]
      : []),
    { key: 'sep-stack', separator: true },
    {
      key: 'today',
      label: t(today.ids.has(task.id) ? 'today.remove' : 'today.add'),
      icon: today.ids.has(task.id) ? CalendarX : CalendarCheck,
      disabled: !today.ids.has(task.id) && isOutOfPlay(task),
      onSelect: () => today.toggle(task.id),
    },
    ...(features.has('stack')
      ? [{
          // The whole point of picking a task up is that it costs one click from
          // wherever you already are — so this row is in every view's menu, not
          // only the stack's own.
          key: 'stack',
          label: t(viaParent ? 'stack.viaParent' : isMember ? 'stack.drop' : 'stack.push'),
          // Down-onto-a-line / up-off-a-line: the item settling onto the top of the
          // stack, and lifting back off it. A backpack read as luggage, not as a
          // push and a pop.
          icon: isMember || viaParent ? ArrowUpFromLine : ArrowDownToLine,
          disabled: viaParent,
          onSelect: onToggleStack,
        }]
      : []),
    ...(hasParent
      ? ([
          { key: 'sep-detach', separator: true },
          { key: 'detach', label: t('graph.menu.detach'), icon: Unlink, onSelect: onDetach },
        ] as ContextMenuEntry[])
      : []),
    { key: 'sep-delete', separator: true },
    {
      key: 'archive',
      label: t(task.archivedAt !== undefined ? 'archive.restore' : 'archive.archive'),
      icon: task.archivedAt !== undefined ? ArchiveRestore : Archive,
      onSelect: onToggleArchive,
    },
    {
      key: 'delete',
      label: t('graph.menu.delete'),
      icon: Trash2,
      onSelect: onDelete,
      danger: true,
    },
  ];
}
