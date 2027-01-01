/** A copy of a whole library in a throw-away browser profile, with the real
 *  Claude Code behind it: what a change comes to with data somebody has lived
 *  with for weeks, which no made-up set shows.
 *
 *  Only ever reads the folder. Nothing goes back, and nothing is kept: the
 *  profile goes with the run, and what is photographed goes where WALK_OUT says.
 *  Skipped unless WALK_LIBRARY names a library's folder. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { READY, open } from '../fakeClaude';

export const LIBRARY = process.env.WALK_LIBRARY ?? '';
export const OUT = process.env.WALK_OUT ?? '';
const TABLES = ['tasks', 'relations', 'estimates', 'delays', 'timeBlocks', 'journals', 'scheduleLogs', 'sessionResults', 'sessionKda', 'manualGames', 'stackEvents', 'kv'];
/** Private writing has no part in any of this. */
const PRIVATE = /^diary:/;

export async function openCopy(page: Page, real = false): Promise<void> {
  const rows = Object.fromEntries(TABLES.map((t) => {
    const f = path.join(LIBRARY, 'data', `${t}.jsonl`);
    return [t, existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : []];
  })) as Record<string, any[]>;
  rows.kv = rows.kv!.filter((r) => !PRIVATE.test(r.key));
  const prefs = rows.kv.filter((r) => r.key.startsWith('prefs:certain.')).map((r) => [r.key.slice(6), r.value.raw] as const);
  if (real) await realClaude(page);
  await page.addInitScript((prefs) => {
    if (localStorage.getItem('walk')) return;
    localStorage.setItem('walk', '1');
    for (const [k, v] of prefs) localStorage.setItem(k, v);
  }, prefs);
  await open(page, READY);
  await page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((ok, no) => {
      const r = indexedDB.open('certain');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const names = Object.keys(rows).filter((t) => db.objectStoreNames.contains(t));
    const tx = db.transaction(names, 'readwrite');
    for (const t of names) {
      tx.objectStore(t).clear();
      for (const row of rows[t]!) tx.objectStore(t).put(row);
    }
    await new Promise((ok, no) => ((tx.oncomplete = ok), (tx.onerror = no)));
    db.close();
  }, rows);
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
}

/** The page's `claude_*` commands go to the program itself, started as the app starts it. */
async function realClaude(page: Page): Promise<void> {
  const runs = new Map<string, ChildProcessWithoutNullStreams>();
  const tell = (id: string, m: unknown) => void page.evaluate(([id, m]) => (window as any).fromClaude(id, m), [id, m] as const).catch(() => {});
  await page.exposeFunction('claudeStart', (id: string, model: string, effort: string, web: boolean) => {
    const config = JSON.stringify(JSON.stringify({ mcpServers: { certain: { type: 'sdk', name: 'certain' } } }));
    const p = spawn('claude.cmd', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence', '--disable-slash-commands', '--setting-sources', '""', '--strict-mcp-config', '--mcp-config', config, '--allowedTools', 'mcp__certain__*,WebSearch,WebFetch', '--tools', web ? 'WebSearch,WebFetch' : '""', ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])], { shell: true, cwd: OUT });
    runs.set(id, p);
    let rest = Buffer.alloc(0);
    let err = '';
    p.stdout.on('data', (d: Buffer) => {
      rest = Buffer.concat([rest, d]);
      for (let i = rest.indexOf(10); i >= 0; i = rest.indexOf(10)) {
        const text = rest.subarray(0, i).toString('utf8').trim();
        rest = rest.subarray(i + 1);
        if (text) tell(id, { kind: 'line', text });
      }
    });
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => (runs.delete(id), tell(id, { kind: 'exit', code, stderr: err })));
  });
  await page.exposeFunction('claudeSend', (id: string, line: string) => void runs.get(id)?.stdin.write(`${line.trimEnd()}\n`));
  // It is let finish by itself: stopped halfway it may lose its sign-in.
  await page.exposeFunction('claudeEnd', (id: string) => void runs.get(id)?.stdin.end());
  await page.addInitScript(() => {
    const w = window as any;
    const on = new Map<string, { id: number; n: number; cb: (x: unknown) => void }>();
    w.fromClaude = (id: string, message: unknown) => {
      const c = on.get(id);
      c?.cb({ index: c.n++, message });
    };
    // After the stand-in of fakeClaude.ts has been put in place.
    queueMicrotask(() => setTimeout(wrap));
    function wrap() {
      const shell = w.__TAURI_INTERNALS__;
      if (!shell) return void setTimeout(wrap);
      const cbs = new Map<number, (x: unknown) => void>();
      const [callback, invoke] = [shell.transformCallback, shell.invoke];
      shell.transformCallback = (cb: (x: unknown) => void) => {
        const id = callback(cb);
        cbs.set(id, cb);
        return id;
      };
      shell.invoke = async (cmd: string, a: any) => {
        if (cmd === 'claude_start') return on.set(a.id, { id: a.onEvent.id, n: 0, cb: cbs.get(a.onEvent.id)! }), w.claudeStart(a.id, a.model, a.effort, a.web);
        if (cmd === 'claude_send') return w.claudeSend(a.id, a.line);
        if (cmd === 'claude_stop') return w.claudeEnd(a.id);
        return invoke(cmd, a);
      };
    }
  });
}
/** Once every program started here has ended by itself. */
export const settled = (page: Page, ms: number) => page.waitForTimeout(ms);
