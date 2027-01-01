import { TOO_MUCH } from './judge';
import { ELSEWHERE, SHOWN } from './shown';
import { DERIVED, FACTS, PAGES, SAID, STEPS, type Fact, type FactId, type Page, type PageId } from './spec';

/** docs/information-flow.md, written from the specification. */
const LAYER = { person: '随资料库', computer: '留在本机', ledger: '应用自记' };
const BY = { user: '用户', assistant: '助手', app: '应用' };
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const facts = Object.entries(FACTS) as [FactId, Fact][];
/** Where it was measured to show; for what is not measured, where the specification says. */
const seenOn = (id: FactId, f: Fact) => {
  const on = [...new Set(SHOWN.filter((s) => s.fact === id).flatMap((s) => [...s.says, ...s.looks]))].filter((p) => !PAGES[p].another);
  const said = Array.isArray(f.seen) ? f.seen : [];
  return Array.isArray(f.seen) ? [...said, ...on.filter((p) => !said.includes(p))].map((p) => PAGES[p].name).join('、') : f.seen.nowhere;
};
const pages = Object.values(PAGES) as Page[];

export function document(): string {
  return `# 信息流动

本文件与节点图不由人维护：每次提交代码后，GitHub 在浏览器中重新实测各页，生成这两个文件并提交回来；发现重合过多、缺漏、矛盾或不同步时测试失败。

**先看图**：[information-flow.html](information-flow.html) 双击即可打开，是同一份内容的节点图。单击一个页面，可以看到它传达哪些事实、与其他页面重合多少；还可以假设去掉或合并某个页面，当场重新判定。

应用由四样东西构成：**事实**（存下来的）、**推算**（由事实现算，不保存）、**页面**、**自动步骤**。规格写明每一样，由两道检查对照，不符即测试失败：

- **存取**：\`flow.test.ts\` 用 TypeScript 编译器读出源代码实际读写了什么。
- **显示**：\`e2e/shows/\` 在浏览器中打开真实的应用，每次只改动一项事实，逐页比较改动前后的画面。按信息论，画面因此而不同，这一页才传达了这项事实；画面相同，就是没有传达，无论代码是否读取了它。结果记录在 \`measured.json\`，由 \`judge.ts\` 判定。

增加任何会保存、显示或自动运行的内容，先在规格中写下它。写不出由谁写入、在哪里看到、何时停止的，还不到动手的时候。

## 已证明的性质

1. **不漏不重**：保存的每个键、每个字段都恰好属于一项事实；规格中的每项事实都确实存在。
2. **一处改写**：每个键只由一个文件写入。
3. **分清两层**：关于用户的随资料库走，关于电脑的留在本机。
4. **看得见**：每项事实改动后，所说的页面画面都会变，没有说的主要页面都不变；看不到的写明原因。
5. **不缺**：除了只属于某一种看法的摆放，每项事实都能在一个主要页面上看到，不必打开默认关闭的页面。
6. **不冗余**：没有哪个主要页面回应的改动中，有 ${Math.round(TOO_MUCH * 100)}% 以上另一个主要页面也回应。到了这一界限，两页就应当合并。
7. **不矛盾**：同一个量在各页数值相同；同样的工作量与速度，各页推算出同一天。
8. **同步**：在一页上改动之后，其他已经打开的页面与重新打开应用后的画面完全一致。
9. **一问一页**：每个问题只有一个主要页面；换一种看法的页面标明替代哪一页，并且没有哪项共用的事实只在那里才看得到。
10. **助手能代做**：用户能设定的，助手都能设定，例外写明原因。
11. **助手都知道**：关于用户的事实都能到达对话，例外写明原因。
12. **自动步骤全部登记**：改动了什么如实写明，每一步都有停下来的条件。
13. **一类话一个去处**：用户说的每一类内容只存一处。
14. **一个数一个出处**：多个页面显示的同一数字来自同一个函数。

第 4 至 8 条在一份包含每项事实的虚构资料上量得；第 8 条查的是勾选完成与移出今天两种改动。

第 6 条的界限由实测定出。「今天」与「蓝图」曾是两个页面，后来合并为一页；合并前那一版实测为 92%，而各版本中其余主要页面两两之间最高为 85%。那一版的实测结果保留在 \`separate.json\`，测试要求判定规则始终能把它指出来。界限只由这一个应用得出，不宜直接用于其他应用；它说的是「多半应当合并」，是否合并仍由人决定。

没有证明的：页面上的文字是否好懂、主次是否得当、模型的判断是否正确。前两者靠界面测试与亲自查看，后者靠 \`*.live.test.ts\` 和用资料库副本走查（\`e2e/walk/\`）。

未采用：IFML（OMG 的界面信息流建模标准）。它描述页面与数据的关系，但模型由人手工绘制，也不判断页面是否重合。

未采用：用 Lean 一类的证明工具。它证明的是另写的一份模型，代码改了而模型没改时，证明依然成立，却已与应用无关；直接从源代码取证没有这个缺口。

## 页面

${table(['页面', '回答的问题', '归属', '替代'], pages.map((p) => [p.name, p.asks, p.on.join(' · '), p.another ? PAGES[p.another].name : '']))}

## 各页传达什么

改动左边一项，这些页面的画面会变；括号中的只变位置、大小或颜色，文字不变。

${table(['改动的事实', '主要页面', '换一种看法的页面'], SHOWN.map((s) => {
  const of = (another: boolean) => [...s.says.filter((p) => !!PAGES[p as PageId].another === another).map((p) => PAGES[p].name), ...(s.looks ?? []).filter((p) => !!PAGES[p as PageId].another === another).map((p) => `（${PAGES[p].name}）`)].join('、');
  return [s.what, of(false), of(true)];
}))}

不在此表中的：${Object.entries(ELSEWHERE).map(([id, why]) => `${FACTS[id as keyof typeof FACTS].what}（${why}）`).join('；')}；日记（内容可加密，由 e2e/diary.e2e.ts 检查）。

## 事实

${table(['事实', '写入者', '在哪里看到', '归属'], facts.map(([id, f]) => [f.what, f.by.map((b) => BY[b]).join('、') + (f.userOnly ? `（助手不能改：${f.userOnly}）` : ''), seenOn(id, f), LAYER[f.layer]]))}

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
