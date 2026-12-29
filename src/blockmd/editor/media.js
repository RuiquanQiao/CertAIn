/**
 * Media links: Notion's video and audio blocks, for Markdown.
 *
 * Markdown can only store these as links, so that is what the file keeps. A paragraph
 * whose whole content is one link gets a player under it, drawn as a widget
 * decoration, so the document and the saved bytes are exactly the link.
 */

import { $prose } from '@milkdown/kit/utils';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration } from '@milkdown/kit/prose/view';
import { blockwise } from './blockwise.js';
import { imageUrl } from '../platform.js';
import { text } from '../text.js';

const VIDEO = /\.(mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;
const AUDIO = /\.(mp3|wav|ogg|oga|m4a|flac|aac|opus)(?:[?#].*)?$/i;

export function mediaKind(href) {
  if (VIDEO.test(href)) return 'video';
  if (AUDIO.test(href)) return 'audio';
  return null;
}

/** The link a paragraph consists of, if it is nothing but one link. */
function soleLink(node) {
  if (node.type.name !== 'paragraph' || node.childCount === 0) return null;
  let href = null;
  let ok = true;
  node.forEach((child) => {
    const link = child.marks.find((m) => m.type.name === 'link');
    if (!child.isText || !link) { if (child.text?.trim() || !child.isText) ok = false; return; }
    if (href !== null && link.attrs.href !== href) ok = false;
    href = link.attrs.href;
  });
  return ok ? href : null;
}

function render(kind, href) {
  const box = document.createElement('div');
  box.className = `bmd-media bmd-media-${kind}`;
  box.contentEditable = 'false';
  box.dataset.href = href;
  const el = document.createElement(kind);
  el.controls = true;
  el.className = 'bmd-media-el';
  box.append(el);
  imageUrl(href).then(
    (url) => { el.src = url; },
    () => { box.classList.add('bmd-media-missing'); box.textContent = text('media.failed', { url: href }); },
  );
  return box;
}

/** A preview after a top-level paragraph that is nothing but one media link. */
function decorateBlock(node, pos) {
  const href = soleLink(node);
  const kind = href && mediaKind(href);
  if (!kind) return [];
  const end = pos + node.nodeSize;
  return [Decoration.widget(end, () => render(kind, href), {
    side: -1, key: `${kind}:${href}`, ignoreSelection: true,
  })];
}

const decorations = blockwise(decorateBlock);
/** Every preview in `doc` (tests compare the incremental set to this). */
export const buildPreviews = decorations.all;

const key = new PluginKey('bmdMedia');

export const mediaPlugin = $prose(
  () =>
    new Plugin({
      key,
      state: { init: decorations.init, apply: decorations.apply },
      props: { decorations: (state) => key.getState(state) },
    }),
);
