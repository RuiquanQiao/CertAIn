// npm run people: writes the made-up users of e2e/people as libraries that the
// app can open, dated from today. Never inside this project (CLAUDE.md).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// CERTAIN_PEOPLE_DIR, or certain-data beside the repository.
const out = process.env.CERTAIN_PEOPLE_DIR ?? fileURLToPath(new URL('../../certain-data/虚构用户', import.meta.url));
const vite = await createServer({ server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
try {
  const { STAGES } = await vite.ssrLoadModule('/e2e/people/stages.ts');
  const { buildStage } = await vite.ssrLoadModule('/e2e/people/build.ts');
  const { encodeLibrary, decodeLibrary } = await vite.ssrLoadModule('/src/lib/library/format.ts');
  const lines = ['# 虚构用户', '', '全部内容均为虚构，用于体验不同的人在不同阶段看到的 CertAIn。', '', '打开方法：CertAIn 设置 → 数据 → 打开或导入 → 打开资料库文件夹，选择其中一个文件夹。在里面随意操作都不影响自己的资料库；在同一处可切换回去。', '', '| 资料库 | 打开后看什么 | 任务 | 已完成 | 记录时长 |', '|---|---|---|---|---|'];
  for (const s of STAGES) {
    const dir = path.join(out, s.name.replace(/[·]/g, '-').replace(/\s*-\s*/g, ' - '));
    // A folder the app has been working in is left as it is.
    const mark = path.join(dir, 'library.json');
    if (fs.existsSync(mark) && JSON.parse(fs.readFileSync(mark, 'utf8')).id !== `fictional-${s.id}`) throw new Error(`not one of ours: ${dir}`);
    const dump = buildStage(s, Date.now());
    const files = encodeLibrary({ id: `fictional-${s.id}`, name: s.name }, dump);
    decodeLibrary(files);
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    const h = dump.timeBlocks.reduce((a, b) => a + (b.endedAt - b.startedAt) / 3_600_000, 0);
    lines.push(`| ${s.name} | ${s.look} | ${dump.tasks.length} | ${dump.tasks.filter((t) => t.status === 'done').length} | ${h ? `${h.toFixed(h < 10 ? 1 : 0)} 小时` : '无'} |`);
  }
  fs.writeFileSync(path.join(out, '说明.md'), `${lines.join('\n')}\n`);
  console.log(`${STAGES.length} libraries in ${out}`);
} finally {
  await vite.close();
}
