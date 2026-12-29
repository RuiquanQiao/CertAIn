/** The block types' icons, drawn from the app's icon set. */
import { __iconNode as type } from 'lucide-react/dist/esm/icons/type.mjs';
import { __iconNode as h1 } from 'lucide-react/dist/esm/icons/heading-1.mjs';
import { __iconNode as h2 } from 'lucide-react/dist/esm/icons/heading-2.mjs';
import { __iconNode as h3 } from 'lucide-react/dist/esm/icons/heading-3.mjs';
import { __iconNode as h4 } from 'lucide-react/dist/esm/icons/heading-4.mjs';
import { __iconNode as ul } from 'lucide-react/dist/esm/icons/list.mjs';
import { __iconNode as ol } from 'lucide-react/dist/esm/icons/list-ordered.mjs';
import { __iconNode as todo } from 'lucide-react/dist/esm/icons/list-todo.mjs';
import { __iconNode as quote } from 'lucide-react/dist/esm/icons/text-quote.mjs';
import { __iconNode as callout } from 'lucide-react/dist/esm/icons/lightbulb.mjs';
import { __iconNode as code } from 'lucide-react/dist/esm/icons/code.mjs';
import { __iconNode as hr } from 'lucide-react/dist/esm/icons/minus.mjs';
import { __iconNode as toggle } from 'lucide-react/dist/esm/icons/list-collapse.mjs';
import { __iconNode as col2 } from 'lucide-react/dist/esm/icons/columns-2.mjs';
import { __iconNode as col3 } from 'lucide-react/dist/esm/icons/columns-3.mjs';
import { __iconNode as emoji } from 'lucide-react/dist/esm/icons/smile.mjs';
import { __iconNode as math } from 'lucide-react/dist/esm/icons/sigma.mjs';
import { __iconNode as repeat } from 'lucide-react/dist/esm/icons/repeat-2.mjs';
import { __iconNode as copy } from 'lucide-react/dist/esm/icons/copy.mjs';
import { __iconNode as trash } from 'lucide-react/dist/esm/icons/trash-2.mjs';

const NODES = {
  text: type, h1, h2, h3, h4, ul, ol, todo, quote, callout, code, hr, toggle, col2, col3, emoji,
  math, imath: math, turnInto: repeat, duplicate: copy, delete: trash,
};

export function icon(id) {
  const el = document.createElement('span');
  el.className = 'bmd-icon';
  const parts = (NODES[id] ?? []).map(([tag, { key: _key, ...attrs }]) =>
    `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`);
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${parts.join('')}</svg>`;
  return el;
}
