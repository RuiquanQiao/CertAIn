import { useEffect, useState } from 'react';
import {
  BarChart3,
  Calendar,
  CalendarCheck,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Columns3,
  GanttChart,
  GitBranch,
  Layers,
  LayoutList,
  ListChecks,
  Settings,
  Sparkles,
  TableProperties,
  Target,
  UserCircle2,
} from 'lucide-react';
import clsx from 'clsx';
import { useChatActivity } from '@/lib/agent/chats';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { ViewKey } from '@/types/domain';
import { orderViews } from '@/lib/modules';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';

const VIEWS: Array<{
  key: ViewKey;
  labelKey: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { key: 'today', labelKey: 'view.today', icon: CalendarCheck },
  { key: 'checklist', labelKey: 'view.checklist', icon: ListChecks },
  { key: 'table', labelKey: 'view.table', icon: LayoutList },
  { key: 'calendar', labelKey: 'view.calendar', icon: Calendar },
  { key: 'kanban', labelKey: 'view.kanban', icon: Columns3 },
  { key: 'graph', labelKey: 'view.graph', icon: GitBranch },
  // Stack sits directly above the swimlane on purpose: the two are the same
  // question at two ranges — what am I carrying this week, and where does that
  // put the big things by next month.
  { key: 'stack', labelKey: 'view.stack', icon: Layers },
  { key: 'swimlane', labelKey: 'view.swimlane', icon: Target },
  { key: 'timeline', labelKey: 'view.timeline', icon: GanttChart },
  { key: 'timeBlocks', labelKey: 'view.timeBlocks', icon: CalendarClock },
  // 课表紧跟时间块：同一段时间的两种说法——时间块是机器记下的投入，课表是
  // 你自己给那段时间写的话（docs/relation-graph.md 第八部分 K1）。
  { key: 'schedule', labelKey: 'view.schedule', icon: TableProperties },
  { key: 'analytics', labelKey: 'view.analytics', icon: BarChart3 },
  { key: 'agent', labelKey: 'view.agent', icon: Sparkles },
];

const VIEW_BY_KEY = new Map(VIEWS.map((v) => [v.key, v]));

const COLLAPSED_KEY = 'certain.sidebarCollapsed.v1';

export function Sidebar({
  active,
  views,
  order,
  onReorder,
  onSelect,
  taskCount,
  onOpenProfile,
  onOpenSettings,
}: {
  active: ViewKey;
  /** The user's modules (AppPrefs.modules.views) — only these are listed. */
  views: readonly ViewKey[];
  /** The user's sidebar order (AppPrefs.sidebarOrder). */
  order: readonly ViewKey[];
  /** A view dragged onto another's slot. */
  onReorder: (from: ViewKey, to: ViewKey) => void;
  onSelect: (v: ViewKey) => void;
  taskCount: number;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
}) {
  const t = useT();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(COLLAPSED_KEY) === '1';
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch {
      /* swallow */
    }
  }, [collapsed]);

  const listed = orderViews(views, order);
  // Drag any row up or down to reorder (dnd-kit, not HTML5 DnD — Tauri eats
  // native drag events on Windows). The 4 px threshold keeps a plain click a
  // click: press-and-release still switches view.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = (e: DragEndEvent) => {
    const { active: dragged, over } = e;
    if (!over || dragged.id === over.id) return;
    onReorder(dragged.id as ViewKey, over.id as ViewKey);
  };

  // Shared item styling for nav + bottom buttons (icon-only when collapsed).
  // A FIXED height (h-8) — not padding — keeps every row the same height with
  // or without its text label (text line-height > icon), so the footer never
  // changes height and nothing below shifts when toggling. Only alignment
  // changes between states.
  const itemCls = (extra?: string) =>
    clsx(
      'flex h-8 w-full items-center gap-2.5 overflow-hidden rounded-md px-2.5 text-body transition-colors',
      collapsed && 'justify-center',
      extra,
    );

  return (
    <aside
      className={clsx(
        'flex h-full shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-bg-elev)] transition-[width] duration-200',
        collapsed ? 'w-14' : 'w-56',
      )}
    >
      {/* Header: brand + collapse toggle. Fixed height in BOTH states so the
          nav below never jumps vertically while the width animates — the
          core to a smooth collapse. */}
      <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[var(--color-border)] px-3">
        {!collapsed && (
          <div className="min-w-0">
            <div className="text-body font-semibold tracking-wide">
              Cert<span className="text-[var(--color-accent)]">AI</span>n
            </div>
            <div className="text-label text-[var(--color-fg-dim)] mt-0.5 truncate">
              {t('sidebar.version', { v: '0.1', n: taskCount })}
            </div>
          </div>
        )}
        <button
          onClick={() => setCollapsed((c) => !c)}
          {...tip(t(collapsed ? 'sidebar.expand' : 'sidebar.collapse'))}
          className={clsx(
            'flex shrink-0 items-center justify-center rounded-md p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] transition-colors',
            collapsed && 'mx-auto',
          )}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      {/* overflow-x-hidden: during the width animation the labels briefly
          exceed the narrowing width — clip them instead of flashing a
          transient horizontal scrollbar. Vertical scroll stays available. */}
      <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto overflow-x-hidden">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={listed} strategy={verticalListSortingStrategy}>
            {listed.map((key) => {
              const v = VIEW_BY_KEY.get(key);
              if (!v) return null;
              const label = t(v.labelKey);
              return (
                <NavItem
                  key={key}
                  id={key}
                  icon={v.icon}
                  label={collapsed ? null : label}
                  tipText={collapsed ? label : undefined}
                  className={itemCls(
                    key === active
                      ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                      : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                  )}
                  onSelect={onSelect}
                />
              );
            })}
          </SortableContext>
        </DndContext>
      </nav>

      <div className="border-t border-[var(--color-border)] p-2 space-y-0.5">
        <button
          onClick={onOpenProfile}
          {...tip(collapsed ? t('sidebar.profile') : undefined)}
          className={itemCls(
            'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          )}
        >
          <UserCircle2 size={15} />
          {!collapsed && <span className="whitespace-nowrap">{t('sidebar.profile')}</span>}
        </button>
        <button
          onClick={onOpenSettings}
          {...tip(collapsed ? t('sidebar.settings') : undefined)}
          className={itemCls(
            'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          )}
        >
          <Settings size={15} />
          {!collapsed && <span className="whitespace-nowrap">{t('sidebar.settings')}</span>}
        </button>
      </div>
    </aside>
  );
}

/** One sidebar row: click to open the view, press and drag to move it. */
/** On the assistant's entry: a reply is being written, or is there to read. */
function ChatMark() {
  const t = useT();
  const state = useChatActivity();
  if (!state) return null;
  return (
    <span
      data-chat-mark={state}
      {...tip(t(state === 'running' ? 'chat.running' : 'chat.unread'))}
      className={clsx(
        'absolute right-2.5 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full',
        state === 'running' ? 'ring-1 ring-[var(--color-accent)]' : 'bg-[var(--color-accent)]',
      )}
    />
  );
}

function NavItem({
  id,
  icon: Icon,
  label,
  tipText,
  className,
  onSelect,
}: {
  id: ViewKey;
  icon: React.ComponentType<{ size?: number }>;
  label: string | null;
  tipText: string | undefined;
  className: string;
  onSelect: (v: ViewKey) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <button
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => onSelect(id)}
      {...tip(tipText)}
      // Vertical only: the list is one column, so the row never wanders
      // sideways out of the sidebar while dragged.
      style={{
        transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined,
        transition,
        position: 'relative',
        zIndex: isDragging ? 2 : undefined,
        opacity: isDragging ? 0.85 : undefined,
      }}
      className={clsx(className, 'touch-none', isDragging && 'cursor-grabbing shadow-md')}
    >
      <Icon size={15} />
      {label !== null && <span className="whitespace-nowrap">{label}</span>}
      {id === 'agent' && <ChatMark />}
    </button>
  );
}
