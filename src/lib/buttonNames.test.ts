import { expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** A button with only a picture on it says what it does in a tip or an aria-label:
 *  otherwise a screen reader says "button" and nothing more. */
const SRC = path.resolve(__dirname, '..');
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx$/.test(e.name) && !/\.test\./.test(e.name) ? [path.join(dir, e.name)] : []));

/** Whether what is inside could put words on the button. */
function words(n: ts.Node): boolean {
  if (ts.isJsxText(n)) return !!n.text.trim();
  if (ts.isJsxExpression(n)) return !!n.expression && words(n.expression);
  if (ts.isParenthesizedExpression(n)) return words(n.expression);
  if (ts.isConditionalExpression(n)) return words(n.whenTrue) || words(n.whenFalse);
  if (ts.isBinaryExpression(n)) return words(n.right);
  if (ts.isJsxFragment(n)) return n.children.some(words);
  if (ts.isJsxElement(n)) return n.children.some(words) || named(n.openingElement);
  // A picture, unless it is a part of ours, which may hold anything but is then not an icon with a size.
  if (ts.isJsxSelfClosingElement(n)) return !/^(svg|span|div|i)$/.test(n.tagName.getText()) && !/\bsize=/.test(n.getText());
  if (n.kind === ts.SyntaxKind.NullKeyword || n.kind === ts.SyntaxKind.FalseKeyword) return false;
  return true;
}
const named = (o: ts.JsxOpeningLikeElement) => o.attributes.properties.some((p) => (ts.isJsxSpreadAttribute(p) ? true : /^aria-(label|labelledby)$/.test(p.name.getText())));

it('every button has a name', () => {
  const bare: string[] = [];
  for (const f of files(SRC)) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const see = (n: ts.Node): void => {
      const o = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
      if (o && o.tagName.getText() === 'button' && !named(o) && !(ts.isJsxElement(n) && n.children.some(words))) bare.push(`${path.relative(SRC, f).replace(/\\/g, '/')}:${sf.getLineAndCharacterOfPosition(o.getStart()).line + 1}`);
      ts.forEachChild(n, see);
    };
    see(sf);
  }
  expect(bare).toEqual([]);
});
