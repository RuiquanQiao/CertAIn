import { DERIVED, FACTS, PAGES, SAID, STEPS, type Fact, type Page } from './spec';

/** docs/information-flow.md, written from the specification. */
const LAYER = { person: '随资料库', computer: '留在本机', ledger: '应用自记' };
const BY = { user: '用户', assistant: '助手', app: '应用' };
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const facts = Object.values(FACTS) as Fact[];
const pages = Object.values(PAGES) as Page[];

export function document(): string {
  return `# 信息流动

本文件由 \`src/lib/flow/spec.ts\` 生成，不手工修改；重新生成：\`FLOW_WRITE=1 npx vitest run src/lib/flow\`。

应用由四样东西构成：**事实**（存下来的）、**推算**（由事实现算，不保存）、**页面**、**自动步骤**。规格写明每一样；\`flow.test.ts\` 用 TypeScript 编译器读出源代码实际读写了什么，与规格逐条比对，不符即测试失败。因此下表说的就是代码所做的。

增加任何会保存、显示或自动运行的内容，先在规格中写下它。写不出由谁写入、在哪里看到、何时停止的，还不到动手的时候。

## 已证明的性质

1. **不漏不重**：保存的每个键、每个字段都恰好属于一项事实；规格中的每项事实都确实存在。
2. **一处改写**：每个键只由一个文件写入。
3. **分清两层**：关于用户的随资料库走，关于电脑的留在本机。
4. **看得见**：每项事实都能在所说的页面上看到，看不到的写明原因。
5. **一问一页**：每个问题只有一个主要页面；换一种看法的页面标明替代哪一页，并且没有哪项共用的事实只在那里才看得到。
6. **助手能代做**：用户能设定的，助手都能设定，例外写明原因。
7. **助手都知道**：关于用户的事实都能到达对话，例外写明原因。
8. **自动步骤全部登记**：改动了什么如实写明，每一步都有停下来的条件。
9. **一类话一个去处**：用户说的每一类内容只存一处。
10. **一个数一个出处**：多个页面显示的同一数字来自同一个函数。

没有证明的：页面上的文字是否好懂、模型的判断是否得当。前者靠界面测试与亲自查看，后者靠 \`*.live.test.ts\` 和用资料库副本走查（\`e2e/walk/\`）。

未采用：用 Lean 一类的证明工具。它证明的是另写的一份模型，代码改了而模型没改时，证明依然成立，却已与应用无关；直接从源代码取证没有这个缺口。

## 页面

${table(['页面', '回答的问题', '归属', '替代'], pages.map((p) => [p.name, p.asks, p.on.join(' · '), p.another ? PAGES[p.another].name : '']))}

## 事实

${table(['事实', '写入者', '在哪里看到', '归属'], facts.map((f) => [f.what, f.by.map((b) => BY[b]).join('、') + (f.userOnly ? `（助手不能改：${f.userOnly}）` : ''), Array.isArray(f.seen) ? f.seen.map((s) => PAGES[s].name).join('、') : f.seen.nowhere, LAYER[f.layer]]))}

## 用户说的话存到哪里

${table(['内容', '例如', '存为'], SAID.map((s) => [s.what, s.such, FACTS[s.to].what]))}

通用的做法写在代码和默认提示词中，对所有人一样；上表中「${FACTS.ways.what}」与「${FACTS.profile.what}」因人而异，与默认做法冲突时以用户的为准。

## 自动步骤

${table(['何时', '做什么', '改动', '怎样停下'], STEPS.map((s) => [s.when, s.does, s.writes.map((w) => FACTS[w].what).join('；'), s.ends]))}

用户没有来的日子，以上都不写、不说（ai-agent.md 5.4）。

## 推算

${table(['数字', '出处', '用在'], DERIVED.map((d) => [d.what, `\`${d.fn}\``, d.on.map((p) => PAGES[p].name).join('、')]))}
`;
}
