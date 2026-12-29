/** One note, opened in the editor. */
import { editorViewCtx } from '@milkdown/kit/core';
import { DocumentSession } from './session.js';
import { createEditor } from './editor/create-editor.js';
import { setLanguage } from './text.js';
import './blockmd.css';

/** The empty line one is about to write on is not part of the note. */
const trimEnd = (md) => md.replace(/(?:\s*<br \/>)*\s*$/, '').replace(/^(?:<br \/>\s*)+$/, '');

export async function openNote({ root, markdown, placeholder, language, onChange }) {
  setLanguage(language);
  const session = new DocumentSession(markdown);
  const editor = await createEditor({ root, value: session.doc.body, tree: session.doc.tree, placeholder, onChange });
  editor.action((ctx) => session.attach(ctx));
  if (session.mappingError) console.error('[notes]', session.mappingError);
  return {
    read() {
      if (session.mapping?.ok) return trimEnd(session.save());
      // The blocks could not be matched to the text: write all of them anew, with the
      // link definitions the editor does not show, rather than lose an edit.
      const hidden = session.doc.hiddenIndices().map((i) => session.doc.sourceOf(i));
      return trimEnd([session.serializeAll(), ...hidden].filter(Boolean).join('\n\n'));
    },
    focus: () => editor.action((ctx) => ctx.get(editorViewCtx).focus()),
    destroy: async () => { await editor.destroy(); },
  };
}
