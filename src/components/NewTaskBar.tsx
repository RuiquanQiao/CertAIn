import { useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { store } from '@/db';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

export function NewTaskBar({
  onCreated,
  trailing,
}: {
  onCreated: () => void;
  /** Optional controls rendered at the right edge of the bar (e.g. table toolbar). */
  trailing?: ReactNode;
}) {
  const t = useT();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const v = title.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      await store.createTask({ title: v, status: 'todo' });
      setTitle('');
      onCreated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-[var(--color-border)] bg-[var(--color-bg)]">
      <Plus size={ICON.lg} className="text-[var(--color-fg-dim)]" />
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit();
        }}
        placeholder={t('newTask.placeholder')}
        className="min-w-[12rem] flex-1 bg-transparent outline-none text-body placeholder:text-[var(--color-fg-dim)]"
      />
      {trailing}
    </div>
  );
}
