import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Comments send the reader to a numbered rule in docs/; a rule that has moved
 *  or gone leaves them nowhere. And the docs say how things are, not how they
 *  came to be so (docs/README.md). */
const ROOT = path.resolve(__dirname, '../..');
const walk = (dir: string, ok: RegExp): string[] =>
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    return e.isDirectory() ? (/node_modules|target|gen$/.test(e.name) ? [] : walk(p, ok)) : ok.test(e.name) ? [p] : [];
  });
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const DOCS = [...['README', 'users', 'ai-agent', 'ai-runtime', 'ui-chrome', 'looks', 'library', 'information-flow'].map((n) => `docs/${n}.md`), ...walk('docs/views', /\.md$/)];
const byName = new Map(DOCS.map((d) => [d.replace(/^docs\//, ''), read(d)] as const));

/** Numbers a doc defines: `### 3.3 …`, `## P0 · …`, `## P1 推论`. */
const rules = (text: string) => new Set([...text.matchAll(/^#{2,4} ([A-Z]?\d+(?:\.\d+)*)/gm)].map((m) => m[1]!));

const readers = [
  ...walk('src', /\.(tsx?|css)$/), ...walk('src-tauri/src', /\.rs$/), ...walk('e2e', /\.ts$/), ...walk('scripts', /\.\w+$/),
  'CLAUDE.md', 'README.md', 'README.zh-CN.md', ...DOCS,
].filter((f) => !f.endsWith('docs.test.ts'));

describe('docs', () => {
  it('every rule referred to exists', () => {
    const lost: string[] = [];
    for (const f of readers) {
      const text = read(f);
      for (const m of text.matchAll(/(?:docs\/)?((?:views\/)?[\w-]+\.md)[`)\]]*(?:\([^)\s]*\.md\)?\)?)?[,\s*/`]{0,12}([A-Z]?\d+(?:\.\d+)*)?/g)) {
        const name = m[1]!;
        const doc = byName.get(name) ?? byName.get(`views/${name}`);
        if (!doc) {
          if (m[0].startsWith('docs/')) lost.push(`${f}: ${m[0].trim()}`);
          continue;
        }
        if (m[2] && /^([A-Z]\d|\d\.\d)/.test(m[2]) && !rules(doc).has(m[2])) lost.push(`${f}: ${name} ${m[2]}`);
      }
    }
    expect([...new Set(lost)]).toEqual([]);
  });

  it('links between docs lead somewhere', () => {
    const dead = DOCS.flatMap((d) =>
      [...read(d).matchAll(/\]\((?!https?:)([^)#]+)/g)].map((m) => m[1]!).filter((to) => !fs.existsSync(path.join(ROOT, path.dirname(d), to))).map((to) => `${d}: ${to}`));
    expect(dead).toEqual([]);
  });

  it('they hold no log of what was done when', () => {
    const log = DOCS.filter((d) => d !== 'docs/README.md').flatMap((d) =>
      read(d).split('\n').filter((l) => /\[x\]|20\d\d-\d\d-\d\d/i.test(l)).map((l) => `${d}: ${l.slice(0, 60)}`));
    expect(log).toEqual([]);
  });
});
