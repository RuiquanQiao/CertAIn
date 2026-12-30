import { Dot } from '@/components/ui/Dot';
import { useLayoutEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { MessageSquareText, Plus, Settings, UserCircle2 } from 'lucide-react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import type { ViewKey } from '@/types/domain';
import { featureInfo, orderViews } from '@/lib/modules';
import { useChatActivity } from '@/lib/agent/chats';
import { useUnlooked } from '@/lib/agent/sources';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import { OWN_TITLE_BAR } from '@/lib/titleBar';
import { AppMark } from './AppMark';
import { FEATURE_ICONS } from './featureIcons';
import { ICON } from '@/lib/iconSize';

/** How much of a tab there is room for: icon and name, the name, or the icon
 *  (the open tab keeps its name). Every view stays in reach at any width. */
const DENSITIES = ['full', 'name', 'icon'] as const;
type Density = (typeof DENSITIES)[number];

/**
 * The strip along the top of the window: the conversation's switch, a tab for
 * each view that is on, and the way to the rest (docs/ui-chrome.md U10).
 * Tabs are dragged to reorder. In the desktop app it is also the title bar
 * (U12): its empty parts move the window, and its right end is left to
 * WindowControls.
 */
export function WorkspaceBar({
  active, views, order, onReorder, onSelect, chatShown, chatSide, onToggleChat, onOpenProfile, onOpenSettings, onAddFeature,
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
  onToggleChat: () => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onAddFeature: () => void;
}) {
  const t = useT();
  const listed = orderViews(views, order).filter((v) => v !== 'agent');
  // dnd-kit, not HTML5 drag and drop: Tauri swallows native drag events on
  // Windows. Under 4 px of movement it is still a click.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    if (over && dragged.id !== over.id) onReorder(dragged.id as ViewKey, over.id as ViewKey);
  };

  const box = useRef<HTMLElement | null>(null);
  const rulers = useRef<HTMLDivElement | null>(null);
  const [density, setDensity] = useState<Density>('full');
  useLayoutEffect(() => {
    const fit = () => {
      const room = box.current?.clientWidth ?? 0;
      const rows = [...(rulers.current?.children ?? [])] as HTMLElement[];
      setDensity(DENSITIES.find((_, i) => (rows[i]?.offsetWidth ?? 0) <= room) ?? 'icon');
    };
    fit();
    const watch = new ResizeObserver(fit);
    if (box.current) watch.observe(box.current);
    if (rulers.current) for (const row of rulers.current.children) watch.observe(row);
    return () => watch.disconnect();
  }, [listed.length]);

  // In a window too small for every tab, the open one is brought into sight.
  useLayoutEffect(() => {
    box.current?.querySelector('[data-view][data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, density]);

  const chat = (
    <button
      type="button"
      data-chat-toggle
      aria-pressed={chatShown}
      onClick={onToggleChat}
      {...tip(t(chatShown ? 'chat.panel.hide' : 'chat.panel.show'))}
      className="ws-tab relative shrink-0"
      data-on={chatShown || undefined}
    >
      <MessageSquareText size={ICON.lg} />
      <span>{t('chat.panel')}</span>
      <ChatMark />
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
      <nav ref={box} data-views data-layout-viewport data-tauri-drag-region className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={listed} strategy={horizontalListSortingStrategy}>
            {listed.map((key) => (
              <Tab key={key} id={key} on={key === active} density={density} onSelect={onSelect} />
            ))}
          </SortableContext>
        </DndContext>
        <button type="button" data-add-feature className={small} onClick={onAddFeature} {...tip(t('features.add'))}>
          <Plus size={ICON.lg} />
        </button>
      </nav>
      {/* The same tabs at each density, never seen: what the choice is made from. */}
      <div ref={rulers} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 h-0 overflow-hidden">
        {DENSITIES.map((d) => (
          <div key={d} className="flex w-max gap-1 pr-9">
            {listed.map((key) => (
              <span key={key} className="ws-tab shrink-0" data-on={key === active || undefined}>
                <TabFace id={key} density={d} on={key === active} />
              </span>
            ))}
          </div>
        ))}
      </div>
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

function TabFace({ id, density, on }: { id: ViewKey; density: Density; on: boolean }) {
  const t = useT();
  const Icon = FEATURE_ICONS[id];
  return (
    <>
      {density !== 'name' && <Icon size={ICON.lg} />}
      {(density !== 'icon' || on) && <span>{t(featureInfo(id).labelKey)}</span>}
    </>
  );
}

function Tab({ id, on, density, onSelect }: { id: ViewKey; on: boolean; density: Density; onSelect: (v: ViewKey) => void }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const name = t(featureInfo(id).labelKey);
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      data-view={id}
      data-on={on || undefined}
      aria-current={on ? 'page' : undefined}
      aria-label={name}
      {...(density === 'icon' && !on ? tip(name) : {})}
      onClick={() => onSelect(id)}
      style={{
        transform: transform ? `translate3d(${transform.x}px, 0, 0)` : undefined,
        transition,
        zIndex: isDragging ? 2 : undefined,
        opacity: isDragging ? 0.85 : undefined,
      }}
      className={clsx('ws-tab relative shrink-0 touch-none', isDragging && 'cursor-grabbing shadow-md')}
    >
      <TabFace id={id} density={density} on={on} />
      {id === 'desk' && !on && <DeskCount />}
    </button>
  );
}

/** News on the assistant's page that has not been looked at: a dot, not a
 *  number to be worked off. */
function DeskCount() {
  const t = useT();
  const n = useUnlooked();
  return n ? <span data-desk-news={n} role="img" aria-label={t('assistant.news.unlooked', { n })} className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-accent-fill)]" /> : null;
}

/** How many messages are waiting to be read. */
function NewsCount({ n }: { n: number }) {
  const t = useT();
  return (
    <span
      data-chat-news={n}
      aria-label={t('chat.news', { n })}
      className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-fill)] px-1 text-micro font-medium leading-none tabular-nums text-[var(--color-on-accent)]"
    >
      {n > 99 ? '99+' : n}
    </span>
  );
}

/** A reply is being written, or is there to read. */
function ChatMark() {
  const t = useT();
  const state = useChatActivity();
  if (!state) return null;
  if (state !== 'running') return <NewsCount n={state} />;
  return (
    <span
      data-chat-mark={state}
      {...tip(t('chat.running'))}
      className="flex shrink-0"
    >
      <Dot color="transparent" ring="var(--color-accent)" size="0.375rem" />
    </span>
  );
}
