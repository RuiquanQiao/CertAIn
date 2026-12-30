import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.tsx$/.test(e.name) ? [p] : [];
  });

it('icon sizes come from ICON, never a number', () => {
  const bad = files(SRC).flatMap((f) =>
    [...fs.readFileSync(f, 'utf8').matchAll(/<(?!PieChart|RankEmblem)(?:[A-Z]|[a-z]\w*\.)[\w.]*(?:[^<>{}]|\{[^{}]*\})*?\bsize=\{[^}]*\d[^}]*\}/g)].map((m) => `${path.relative(SRC, f)}: ${m[0].slice(0, 80)}`),
  );
  expect(bad).toEqual([]);
});
