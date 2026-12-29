import { useEffect, useRef, useState } from 'react';
import type { NoteEditor } from '@/blockmd';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useT } from '@/lib/i18n';
import { toStandardMarkdown } from '@/lib/noteMarkdown';

// Its own chunk: the editor is large, and the views do not need it.
const load = () => import('@/blockmd');

/**
 * A task's notes, in BlockMD's editor (src/blockmd). Mount it with `key={task.id}`.
 *
 * Edits are written shortly after typing stops and when the editor goes away. Text that
 * was changed elsewhere (the assistant, an undo) is loaded in place of what is shown.
 */
export function NotesEditor({
  markdown,
  placeholder,
  onWrite,
  onCommit,
}: {
  markdown: string;
  placeholder: string;
  onWrite: (markdown: string) => Promise<void> | void;
  /** Called on leaving the editor after a write, for the rest of the app to catch up. */
  onCommit: () => void;
}) {
  const { language } = useAppPrefs().prefs;
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const calls = useRef({ onWrite, onCommit });
  calls.current = { onWrite, onCommit };

  // Versions this editor wrote come back as props, sometimes late; they are no news.
  const [shown, setShown] = useState(markdown);
  const own = useRef(new Set([markdown]));
  const latest = useRef(markdown);
  const pending = useRef(false);
  if (!own.current.has(markdown) && !pending.current) {
    own.current = new Set([markdown]);
    latest.current = markdown;
    setShown(markdown);
  }

  useEffect(() => {
    const host = document.createElement('div');
    root.current!.replaceChildren(host);
    const text = toStandardMarkdown(latest.current);
    let last = '';
    let editor: NoteEditor | null = null;
    let gone = false;
    let written = false;

    const write = () => {
      pending.current = false;
      if (!editor) return;
      const next = editor.read();
      if (next === last) return;
      last = next;
      latest.current = next;
      own.current.add(next);
      written = true;
      void calls.current.onWrite(next);
    };
    const onInput = () => { pending.current = true; };
    const onLeave = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && host.contains(e.relatedTarget)) return;
      write();
      if (written) calls.current.onCommit();
      written = false;
    };
    host.addEventListener('beforeinput', onInput);
    host.addEventListener('focusout', onLeave);

    load()
      .then(({ openNote }) => gone ? null : openNote({ root: host, markdown: text, placeholder, language, onChange: write }))
      .then((opened) => {
        if (gone) void opened?.destroy();
        else if (opened) {
          editor = opened;
          last = opened.read(); // as the editor writes it: only a difference from this is an edit
        }
      })
      .catch((err) => {
        console.error('[notes] could not open the editor', err);
        if (!gone) setFailed(true);
      });

    return () => {
      gone = true;
      write();
      const closing = editor;
      const commit = written;
      editor = null;
      void closing?.destroy();
      if (commit) calls.current.onCommit();
    };
    // `placeholder` follows the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, language]);

  return (
    <>
      <div ref={root} className="note-editor" data-notes-editor />
      {failed && <div className="whitespace-pre-wrap text-body">{t('detail.notesFailed')}{'\n\n'}{markdown}</div>}
    </>
  );
}
