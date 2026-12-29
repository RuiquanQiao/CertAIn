/**
 * Typora's clipboard extras, and links that open on a click.
 *
 *   Ctrl+Shift+C  Copy as Markdown — the selection as Markdown source text.
 *   Ctrl+Shift+V  Paste as plain text — lines become paragraphs, nothing is parsed.
 *   Click         Open a web link in the browser, as in Notion. Its address is changed
 *                 with Ctrl+K on the selected text.
 */

import { $prose } from '@milkdown/kit/utils';
import { parserCtx, serializerCtx } from '@milkdown/kit/core';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Fragment, Slice } from '@milkdown/kit/prose/model';
import { toStandardMarkdown } from '@/lib/noteMarkdown';
import { openExternal } from '../platform.js';

let serialize = null;

/** Copy the selection as Markdown source text. */
export function copyAsMarkdown(view) {
  const { from, to, empty } = view.state.selection;
  if (empty || !serialize) return;
  const slice = view.state.doc.slice(from, to);
  const doc = view.state.schema.topNodeType.createAndFill(null, slice.content) ??
    view.state.schema.topNodeType.create(null, view.state.schema.nodes.paragraph.create(null, slice.content));
  const markdown = serialize(doc).replace(/\n+$/, '');
  // Through a copy event rather than navigator.clipboard: no permission involved.
  const onCopy = (e) => { e.clipboardData.setData('text/plain', markdown); e.preventDefault(); };
  document.addEventListener('copy', onCopy, { once: true });
  document.execCommand('copy');
  document.removeEventListener('copy', onCopy);
}

function openLink(href) {
  const url = /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(href) ? `https://${href}` : href;
  if (/^(https?:|mailto:)/i.test(url)) openExternal(url).catch(() => {});
}

let plainPaste = false;

export const clipboardExtrasPlugin = $prose(
  (ctx) =>
    new Plugin({
      key: new PluginKey('bmdClipboardExtras'),
      view: () => {
        serialize = (doc) => ctx.get(serializerCtx)(doc);
        return {};
      },
      props: {
        handleKeyDown(view, e) {
          const mod = e.ctrlKey || e.metaKey;
          if (mod && e.shiftKey && !e.altKey && e.code === 'KeyC') { copyAsMarkdown(view); return true; }
          // The paste itself is the browser's (it needs no clipboard permission);
          // remember that this one should stay plain text.
          if (mod && e.shiftKey && !e.altKey && e.code === 'KeyV') { plainPaste = true; setTimeout(() => { plainPaste = false; }, 500); }
          return false;
        },
        handlePaste(view, e) {
          const text = e.clipboardData?.getData('text/plain');
          if (!text) return false;
          const { schema, selection } = view.state;
          if (!plainPaste) {
            // Several lines are several blocks, as if typed with Enter between them.
            // One line, rich text and code from an editor go to the clipboard plugin.
            const elsewhere = !text.trim().includes('\n') || e.clipboardData.getData('text/html') ||
              e.clipboardData.getData('vscode-editor-data') || selection.$from.parent.type.spec.code;
            const doc = !elsewhere && ctx.get(parserCtx)(toStandardMarkdown(text.trim()));
            if (!doc || typeof doc === 'string' || !doc.childCount) return false;
            const open = (node) => (node.type.name === 'paragraph' ? 1 : 0);
            view.dispatch(view.state.tr
              .replaceSelection(new Slice(doc.content, open(doc.firstChild), open(doc.lastChild))).scrollIntoView());
            return true;
          }
          plainPaste = false;
          const paras = text.replace(/\r\n?/g, '\n').split('\n').map((line) =>
            schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
          view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(paras), 1, 1)).scrollIntoView());
          return true;
        },
        handleClick(_view, _pos, e) {
          const href = e.button === 0 && e.target instanceof Element && e.target.closest('a')?.getAttribute('href');
          if (!href) return false;
          openLink(href);
          return true;
        },
      },
    }),
);
