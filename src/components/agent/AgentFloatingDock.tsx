import { useEffect, useRef, useState } from 'react';
import { GripHorizontal } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import { persistDisposable } from '@/lib/persistedPrefs';
import { ICON } from '@/lib/iconSize';

/**
 * Draggable floating frame the agent view rents while the user works in
 * another view. Position + size persist to localStorage so it shows up where
 * you left it.
 *
 * Contract:
 *   - Renders `children` (in practice `<TaskAgentView />`) inside a
 *     fixed-position card sized to `width` × `height`.
 *   - A thin header strip with a grip icon is the drag handle — the dock
 *     itself stays click-through-safe for the chat textarea / buttons inside.
 *   - The actual minimise / maximise / clear / TTS buttons live inside
 *     `TaskAgentView`'s own header; the dock doesn't second-guess them.
 */

const POS_KEY = 'certain.agentDockPos.v1';
const DEFAULT_WIDTH = 420;
const DEFAULT_HEIGHT = 560;
const MIN_WIDTH = 320;
const MIN_HEIGHT = 360;
const EDGE_PAD = 8;

interface DockPos {
  x: number;
  y: number;
  w: number;
  h: number;
}

function clampPos(pos: DockPos): DockPos {
  const maxX = Math.max(EDGE_PAD, window.innerWidth - pos.w - EDGE_PAD);
  const maxY = Math.max(EDGE_PAD, window.innerHeight - pos.h - EDGE_PAD);
  return {
    w: Math.max(MIN_WIDTH, Math.min(window.innerWidth - EDGE_PAD * 2, pos.w)),
    h: Math.max(MIN_HEIGHT, Math.min(window.innerHeight - EDGE_PAD * 2, pos.h)),
    x: Math.max(EDGE_PAD, Math.min(maxX, pos.x)),
    y: Math.max(EDGE_PAD, Math.min(maxY, pos.y)),
  };
}

function loadPos(): DockPos {
  // SSR / non-browser: nothing to clamp against, return a neutral default.
  // Real browser path runs below — Tauri webview always hits it.
  if (typeof window === 'undefined') {
    return { x: 0, y: 0, w: DEFAULT_WIDTH, h: DEFAULT_HEIGHT };
  }
  // Default: bottom-right corner, with a small margin.
  const fallback: DockPos = {
    w: DEFAULT_WIDTH,
    h: DEFAULT_HEIGHT,
    x: window.innerWidth - DEFAULT_WIDTH - 24,
    y: window.innerHeight - DEFAULT_HEIGHT - 24,
  };
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (!raw) return clampPos(fallback);
    const parsed = JSON.parse(raw) as Partial<DockPos>;
    return clampPos({
      x: typeof parsed.x === 'number' ? parsed.x : fallback.x,
      y: typeof parsed.y === 'number' ? parsed.y : fallback.y,
      w: typeof parsed.w === 'number' ? parsed.w : fallback.w,
      h: typeof parsed.h === 'number' ? parsed.h : fallback.h,
    });
  } catch {
    return clampPos(fallback);
  }
}

export function AgentFloatingDock({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [pos, setPos] = useState<DockPos>(loadPos);
  // Persist as the user drags / resizes the window — keeps the next mount
  // landing where the user left it.
  useEffect(() => {
    persistDisposable(POS_KEY, pos);
  }, [pos]);

  // Keep the dock in-bounds when the OS window resizes around it.
  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Drag from the header strip. PointerEvents + capture so the drag survives
  // a fast pointer that leaves the strip mid-flight.
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const onDragDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };
  };
  const onDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setPos((p) => clampPos({ ...p, x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) }));
  };
  const onDragUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      dragRef.current = null;
    }
  };

  // Resize from the bottom-right corner.
  const resizeRef = useRef<{ sx: number; sy: number; ow: number; oh: number } | null>(null);
  const onResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    resizeRef.current = { sx: e.clientX, sy: e.clientY, ow: pos.w, oh: pos.h };
  };
  const onResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeRef.current;
    if (!r) return;
    setPos((p) =>
      clampPos({ ...p, w: r.ow + (e.clientX - r.sx), h: r.oh + (e.clientY - r.sy) }),
    );
  };
  const onResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizeRef.current) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      resizeRef.current = null;
    }
  };

  return (
    <div
      data-agent-dock
      className="fixed z-[60] flex flex-col rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] shadow-2xl overflow-hidden"
      style={{ left: pos.x, top: pos.y, width: pos.w, height: pos.h }}
    >
      {/* Drag handle — short strip above the agent's own header. */}
      <div
        onPointerDown={onDragDown}
        onPointerMove={onDragMove}
        onPointerUp={onDragUp}
        onPointerCancel={onDragUp}
        className="flex items-center justify-center h-5 cursor-grab active:cursor-grabbing bg-[var(--color-bg-elev)] border-b border-[var(--color-border)] text-[var(--color-fg-dim)] select-none"
        {...tip(t('agent.dragHandle'))}
      >
        <GripHorizontal size={ICON.md} />
      </div>
      <div className="flex-1 min-h-0">{children}</div>
      {/* Bottom-right resize handle */}
      <div
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        onPointerCancel={onResizeUp}
        className="absolute bottom-0 right-0 h-3 w-3 cursor-nwse-resize"
      />
    </div>
  );
}
