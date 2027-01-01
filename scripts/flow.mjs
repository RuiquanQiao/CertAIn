/**
 * Nobody has to run this: the job `map` of .github/workflows/tests.yml does it for
 * every push. By hand, `npm run flow`: measure again what every page tells, and draw it.
 * Makes every change of e2e/shows on the app in a browser (about five minutes),
 * puts the result in src/lib/flow/measured.json, then writes
 * docs/information-flow.md and docs/information-flow.html from it.
 * `npm run flow -- gather` starts from parts already measured in .cache/flow,
 * `npm run flow -- draw` only writes the two files.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const run = (line, env) => { const r = spawnSync(line, { shell: true, stdio: 'inherit', env: { ...process.env, ...env } }); if (r.status) process.exit(r.status ?? 1); };
if (!process.argv.includes('draw')) {
  const dir = '.cache/flow';
  if (!process.argv.includes('gather')) {
    rmSync(dir, { recursive: true, force: true });
    run('npx playwright test e2e/shows --workers=6', { FLOW_RECORD: dir });
  }
  const parts = readdirSync(dir).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
  const all = (k, name) => parts.flatMap((p) => p[k] ?? []).sort((a, b) => (name(a) < name(b) ? -1 : 1)).map((x) => `    ${JSON.stringify(x)}`).join(',\n');
  writeFileSync('src/lib/flow/measured.json', `{\n  "told": [\n${all('told', (t) => `${t.fact} ${t.what} ${t.of ?? ''}`)}\n  ],\n  "values": [\n${all('values', (v) => `${v.when ?? ''} ${v.what}`)}\n  ],\n  "live": [\n${all('live', (l) => l.act)}\n  ]\n}\n`);
  rmSync(dir, { recursive: true, force: true });
}
run('npx vitest run src/lib/flow', { FLOW_WRITE: '1' });
