/**
 * What a note in a side panel needs beyond BlockMD's page: a prompt on an empty line,
 * Tab that never leaves the editor, and a click under the last block to go on writing.
 */
import { $prose } from '@milkdown/kit/utils';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { liftListItem, sinkListItem } from '@milkdown/kit/prose/schema-list';
import { INDENT } from '@/lib/noteMarkdown';
import { blockwise } from './blockwise.js';
import { isImeKey } from './ime.js';
import { text } from '../text.js';

const isEmptyParagraph = (node) => node?.type.name === 'paragraph' && node.content.size === 0;

export const placeholderPlugin = (placeholder) => $prose(() => new Plugin({
  key: new PluginKey('bmdPlaceholder'),
  props: {
    decorations({ doc, selection }) {
      const promptAt = (pos, node, cls, words) => DecorationSet.create(doc, [
        Decoration.node(pos, pos + node.nodeSize, { class: cls, 'data-placeholder': words }),
      ]);
      if (doc.childCount === 1 && isEmptyParagraph(doc.firstChild)) return promptAt(0, doc.firstChild, 'bmd-prompt', placeholder);
      const { $from, empty } = selection;
      if (!empty || $from.depth !== 1 || !isEmptyParagraph($from.parent)) return null;
      return promptAt($from.before(), $from.parent, 'bmd-prompt bmd-prompt-line', text('line'));
    },
  },
}));

const levels = (node) => {
  let n = 0;
  if (node.type.name === 'paragraph') while (node.textContent.startsWith(INDENT, n * INDENT.length)) n++;
  return n;
};
const indents = blockwise((node, pos) => {
  const n = levels(node);
  return n ? [Decoration.node(pos, pos + node.nodeSize, { class: 'bmd-indent', style: `--level:${n}` })] : [];
});

function handleKey(view, e) {
  if (isImeKey(e) || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.key !== 'Tab' && e.key !== 'Backspace') return false;
  const { state } = view;
  const { $from, empty } = state.selection;
  const start = $from.start();
  const outdent = () => view.dispatch(state.tr.delete(start, start + INDENT.length));

  if (e.key === 'Backspace') {
    if (e.shiftKey || !empty || $from.depth !== 1) return false;
    const n = levels($from.parent);
    if (!n || $from.parentOffset !== n * INDENT.length) return false;
    outdent();
    return true;
  }
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if (name === 'table') return false; // Tab goes to the next cell there
    if (name === 'list_item') {
      (e.shiftKey ? liftListItem : sinkListItem)($from.node(d).type)(state, view.dispatch);
      return true;
    }
  }
  if ($from.parent.type.spec.code) {
    if (!e.shiftKey) view.dispatch(state.tr.insertText('  '));
  } else if ($from.depth === 1 && $from.parent.type.name === 'paragraph') {
    if (!e.shiftKey) view.dispatch(state.tr.insertText(INDENT, start));
    else if (levels($from.parent)) outdent();
  }
  return true;
}

const indentKey = new PluginKey('bmdIndent');
export const indentPlugin = $prose(() => new Plugin({
  key: indentKey,
  state: { init: indents.init, apply: indents.apply },
  props: { decorations: (state) => indentKey.getState(state), handleKeyDown: handleKey },
}));

export const continuePlugin = $prose(() => new Plugin({
  key: new PluginKey('bmdContinue'),
  props: {
    handleDOMEvents: {
      mousedown(view, e) {
        const last = view.dom.lastElementChild;
        if (e.button !== 0 || e.target !== view.dom || !last || e.clientY <= last.getBoundingClientRect().bottom) return false;
        e.preventDefault();
        const { state } = view;
        const tr = state.tr;
        if (!isEmptyParagraph(state.doc.lastChild)) tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create());
        view.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView());
        view.focus();
        return true;
      },
    },
  },
}));
