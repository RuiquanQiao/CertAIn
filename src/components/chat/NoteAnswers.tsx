import { Check } from 'lucide-react';
import type { ChatMessage, NoteChoice } from '@/lib/ai/provider';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

/** The answers to a note the app wrote by itself, or what became of it. */
export function NoteAnswers({ m, busy, onPick }: { m: ChatMessage; busy: boolean; onPick: (c: NoteChoice) => void }) {
  const t = useT();
  if (m.chosen || m.settled)
    return (
      <div data-note-answered className="flex items-start gap-1.5 text-label text-[var(--color-fg-dim)]">
        <Check size={ICON.md} className="mt-0.5 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{m.chosen ? t('chat.desk.chosen', { x: m.chosen }) : t('chat.desk.settled')}</span>
      </div>
    );
  if (!m.choices?.length) return null;
  return (
    <div data-note-choices className="flex flex-wrap gap-2">
      {m.choices.map((c) => (
        <button
          key={c.label}
          type="button"
          disabled={busy}
          onClick={() => onPick(c)}
          className="rounded-xl border border-[var(--color-accent)]/45 px-3 py-1.5 text-left text-body transition-colors [overflow-wrap:anywhere] hover:bg-[var(--color-accent)]/10 disabled:opacity-40"
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}
