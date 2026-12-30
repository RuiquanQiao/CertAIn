import { useLayoutEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Plus, Settings, UserCircle2 } from 'lucide-react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import type { ViewKey } from '@/types/domain';
import { featureInfo, orderViews } from '@/lib/modules';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import { OWN_TITLE_BAR } from '@/lib/titleBar';
import { AppMark } from './AppMark';
import { Avatar, useAssistantName } from './chat/Avatar';
import { ChatMark, NewsDot } from './marks';
import { FEATURE_ICONS } from './featureIcons';
import { ICON } from '@/lib/iconSize';

/**
 * The strip along the top of the window: the conversation's switch, a tab for
 * each view that is on, and the way to the rest (docs/ui-chrome.md U10).
 * Tabs keep their icon and name at any width; more than fit are scrolled
 * sideways. They are dragged to reorder. In the desktop app it is also the title bar
 * (U12): its empty parts move the window, and its right end is left to
 * WindowControls.
 */
export function WorkspaceBar({
  active, views, order, onReorder, onSelect, chatShown, chatSide, chatPage, onToggleChat, onOpenProfile, onOpenSettings, onAddFeature,
}: {
  active: ViewKey;
  /** The views that are on (AppPrefs.modules.views). */
  views: readonly ViewKey[];
  /** The user's order (AppPrefs.sidebarOrder). */
  order: readonly ViewKey[];
  onReorder: (from: ViewKey, to: ViewKey) => void;
  onSelect: (v: ViewKey) => void;
  chatShown: boolean;
  chatSide: 'left' | 'right';
  /** The conversation is a page like the views, not a panel to show and hide. */
  chatPage: boolean;
  onToggleChat: () => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onAddFeature: () => void;
}) {
  const t = useT();
  const name = useAssistantName();
  const listed = orderViews(views, order).filter((v) => v !== 'agent');
  // dnd-kit, not HTML5 drag and drop: Tauri swallows native drag events on
  // Windows. Under 4 px of movement it is still a click.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    if (over && dragged.id !== over.id) onReorder(dragged.id as ViewKey, over.id as ViewKey);
  };

  const box = useRef<HTMLElement | null>(null);
  /** Tabs are hidden past this end. */
  const [cut, setCut] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const el = box.current!;
    const look = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setCut((c) => (c.left === left && c.right === right ? c : { left, right }));
    };
    // The wheel turns up and down; there is only sideways to go here.
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaMode ? e.deltaY * 32 : e.deltaY;
    };
    look();
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth !== width) showOpen(el);
      width = el.clientWidth;
      look();
    });
    watch.observe(el);
    for (const tab of el.children) watch.observe(tab);
    el.addEventListener('scroll', look, { passive: true });
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      watch.disconnect();
      el.removeEventListener('scroll', look);
      el.removeEventListener('wheel', wheel);
    };
  }, [listed.length]);

  // In a window too small for every tab, the open one is brought into sight.
  useLayoutEffect(() => {
    if (box.current) showOpen(box.current);
  }, [active, listed.length]);

  const chat = (
    <button
      type="button"
      data-chat-toggle
      {...(chatPage ? { 'aria-current': active === 'agent' ? ('page' as const) : undefined } : { 'aria-pressed': chatShown, ...tip(t(chatShown ? 'chat.panel.hide' : 'chat.panel.show')) })}
      onClick={onToggleChat}
      className="ws-tab relative shrink-0"
      data-on={(chatPage ? active === 'agent' : chatShown) || undefined}
    >
      <Avatar size="1.375rem" />
      <span>{name}</span>
      <ChatMark />
      {active !== 'agent' && <NewsDot />}
    </button>
  );
  const small = 'ws-icon';

  return (
    <header
      data-workspace-bar
      data-tauri-drag-region
      className={clsx('ws-bar relative z-[1] flex h-11 shrink-0 items-center gap-1.5 px-2', OWN_TITLE_BAR && 'wc-room')}
    >
      {OWN_TITLE_BAR && <AppMark />}
      {chatSide === 'left' && (
        <>
          {chat}
          <span className="mx-1 h-4 w-px shrink-0 bg-[var(--color-border)]" />
        </>
      )}
      <nav
        ref={box}
        data-views
        data-layout-viewport
        data-tauri-drag-region
        data-cut={[cut.left && 'left', cut.right && 'right'].filter(Boolean).join(' ') || undefined}
        className="ws-tabs flex h-full min-w-0 items-center gap-1 overflow-x-auto px-px [scrollbar-width:none]"
      >
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={listed} strategy={horizontalListSortingStrategy}>
            {listed.map((key) => (
              <Tab key={key} id={key} on={key === active} onSelect={onSelect} />
            ))}
          </SortableContext>
        </DndContext>
      </nav>
      <button type="button" data-add-feature className={small} onClick={onAddFeature} {...tip(t('features.add'))}>
        <Plus size={ICON.lg} />
      </button>
      <div data-tauri-drag-region className="h-full min-w-0 flex-1" />
      <button type="button" className={small} onClick={onOpenProfile} {...tip(t('sidebar.profile'))}>
        <UserCircle2 size={ICON.lg} />
      </button>
      <button type="button" data-open-settings className={small} onClick={onOpenSettings} {...tip(t('sidebar.settings'))}>
        <Settings size={ICON.lg} />
      </button>
      {chatSide === 'right' && (
        <>
          <span className="mx-1 h-4 w-px shrink-0 bg-[var(--color-border)]" />
          {chat}
        </>
      )}
    </header>
  );
}

const showOpen = (el: HTMLElement): void => {
  el.querySelector('[data-view][data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};

function Tab({ id, on, onSelect }: { id: ViewKey; on: boolean; onSelect: (v: ViewKey) => void }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const Icon = FEATURE_ICONS[id];
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      data-view={id}
      data-on={on || undefined}
      aria-current={on ? 'page' : undefined}
      onClick={() => onSelect(id)}
      style={{
        transform: transform ? `translate3d(${transform.x}px, 0, 0)` : undefined,
        transition,
        zIndex: isDragging ? 2 : undefined,
        opacity: isDragging ? 0.85 : undefined,
      }}
      className={clsx('ws-tab relative shrink-0 touch-none', isDragging && 'cursor-grabbing shadow-md')}
    >
      <Icon size={ICON.lg} />
      <span>{t(featureInfo(id).labelKey)}</span>
    </button>
  );
}
