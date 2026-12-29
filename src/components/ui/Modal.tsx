import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { OWN_TITLE_BAR } from '@/lib/titleBar';
import { tip } from './tip';
import { ICON } from '@/lib/iconSize';

/**
 * Centered modal dialog with backdrop. Esc and backdrop-click close it.
 * Portals into document.body so no parent overflow can clip it.
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  widthClass = 'w-[480px]',
  heightClass = '',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  widthClass?: string;
  /** For a dialog whose height must not follow its content. */
  heightClass?: string;
}) {
  const t = useT();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    // Lock body scroll while open
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* The title bar's place: the window can be moved while a dialog is open. */}
      {OWN_TITLE_BAR && <div data-tauri-drag-region className="absolute inset-x-0 top-0 h-11" />}
      <div
        className={`relative ${widthClass} ${heightClass} max-w-[calc(100vw-32px)] max-h-[calc(100vh-48px)] flex flex-col rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl overflow-hidden`}
      >
        <div className="flex items-center px-4 py-3 border-b border-[var(--color-border)]">
          <div className="look-title text-heading flex-1">{title}</div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
            {...tip(t('common.closeEsc'))}
          >
            <X size={ICON.lg} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
