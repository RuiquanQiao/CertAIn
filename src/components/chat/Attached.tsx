import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { FileText, X } from 'lucide-react';
import type { ChatAttachment } from '@/lib/ai/provider';
import { prettyBytes } from '@/lib/agent/attachments';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

/** Files, as chips. With `onRemove` each can be taken off again. */
export function FileChips({ files, onRemove }: { files: ChatAttachment[]; onRemove?: (i: number) => void }) {
  const t = useT();
  return files.map((a, i) => (
    <div
      key={i}
      className="flex h-9 min-w-0 max-w-full items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 text-label"
      {...tip(a.text === undefined ? t('agent.attach.binaryHint') : undefined)}
    >
      <FileText size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
      <span className="min-w-0 truncate">{a.name}</span>
      <span className="shrink-0 text-caption tabular-nums text-[var(--color-fg-dim)]">
        {prettyBytes(a.size)}
        {a.text === undefined && ` ${t('agent.attach.binaryTag')}`}
      </span>
      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(i)}
          className="-mr-1 shrink-0 rounded p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          {...tip(t('agent.attach.remove'))}
        >
          <X size={ICON.sm} />
        </button>
      )}
    </div>
  ));
}

export function Pictures({ images, onOpen, onRemove }: { images: string[]; onOpen: (src: string) => void; onRemove?: (i: number) => void }) {
  const t = useT();
  return images.map((src, i) => (
    <div key={i} className="relative">
      <button
        type="button"
        onClick={() => onOpen(src)}
        aria-label={t('chat.image.open')}
        className="block overflow-hidden rounded-lg border border-[var(--color-border)] transition-opacity hover:opacity-85"
      >
        <img src={src} alt="" className={onRemove ? 'h-14 w-14 object-cover' : 'max-h-56 max-w-full object-contain'} />
      </button>
      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(i)}
          className="absolute -right-1.5 -top-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-1 hit text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
          {...tip(t('chat.image.remove'))}
        >
          <X size={ICON.sm} />
        </button>
      )}
    </div>
  ));
}

export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  const t = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return createPortal(
    <div role="dialog" aria-label={t('chat.image.open')} onClick={onClose} className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-8">
      <img src={src} alt="" onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-lg object-contain" />
      <button type="button" onClick={onClose} className="absolute right-4 top-14 rounded-full bg-black/50 p-2 text-white hover:bg-black/80" {...tip(t('common.closeEsc'))}>
        <X size={ICON.xl} />
      </button>
    </div>,
    document.body,
  );
}
