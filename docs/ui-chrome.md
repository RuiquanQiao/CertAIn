# CertAIn 界面外壳公理 —— 凡是显示信息的框，都必须由 app 自己画（U-Laws）

> 这份文档管的是**跨所有视图的"框"**：悬浮提示、确认框、下拉列表、右键菜单、表单控件的外观。
> 视图内部的行为规则在 `relation-graph.md`（V-Laws + 各视图公理），任务/agent 的规则在 `ai-agent.md`。
> **加任何一个"悬浮才看得到的信息"或"问用户要不要"的交互前，先读这里。**

---

## U0 · 铁律：显示信息的框，一律 app 自己画，绝不留给操作系统

原生 `title=` / `window.confirm` / `<select>` 的弹出部分**不是网页画的，是 Windows 画的**：灰色 Win32 外壳、系统字体、不吃主题（浅色/深色/护眼淡黄/护眼淡绿一律无视）、圆角和阴影全不对。它出现在一个终端质感的界面里，就像把记事本的一块贴到了画面上。原生 `title` 还额外慢：浏览器自己压 500–1000 ms 才弹。

**判据：这块内容只有悬浮/点击才看得到 → 它必须是 app 自己的组件。** 同一个界面里不许两种弹框风格并存。

**2026-08-13 全量清扫**：全项目 **130 处** DOM 上的原生 `title=`、**2 处** SVG `<title>`、**2 处** `window.confirm`、**1 处**原生 `<select>` 全部换掉，`document.querySelectorAll('[title]').length === 0` 已在运行时验证过。回归由 `src/lib/nativeChrome.test.ts` 守着——它扫源码，再出现一处就红。

---

## U1 · 悬浮提示：纯文字用 `tip()`，富内容用 `<Tooltip>`，两者长得一模一样

```tsx
import { tip } from '@/components/ui/tip';

<button {...tip(t('graph.fit'))} onClick={fit}><Maximize2 /></button>
```

- `tip(text)` 吐两个属性：`data-tip`（给全局 `<TipLayer/>` 认）和 `aria-label`（把原来 `title` 顺带提供的无障碍名字接回来，纯图标按钮不至于变哑巴）。
- **传 falsy 就什么都不加**，所以 `title={collapsed ? label : undefined}` 这种条件写法原样保留：`{...tip(collapsed ? label : undefined)}`。
- **富内容**（多行带自己的排版、图表明细、可钉住的面板）用 `<Tooltip content={…}>` 包一层；`pinnable` 让它变成按开的面板（时间块的 session 卡片就是这么来的，详见 `relation-graph.md` B2）。
- 两条路**共用 `tipCard.ts`** 的卡片样式和定位算法，所以视觉上分不出来，改一处就是改全部。

### 为什么是"一个全局层 + 一个属性"，而不是把 130 个元素都包进 `<Tooltip>`

`<Tooltip>` 靠 `cloneElement` 往子元素上挂 ref 和事件；这 130 个锚点里有大量是 dnd-kit 的拖拽把手、列宽拖条、虚拟化的行、SVG 图元——**它们要么已经有自己的 ref，要么处在每帧重渲染的热路径上**，多包一层组件是实打实的代价，也是实打实的出错面。换个属性名则是零结构变更，所以这次清扫能做全，而不是做一半。

### `<TipLayer/>` 的行为（`components/ui/TipLayer.tsx`）

- 挂在 `main.tsx` 根上，**全 app 只有一个**，监听 `document` 上的 pointer/focus 事件。
- 悬停 **180ms** 才弹；如果已经有卡片开着，挪到相邻锚点只要 **60ms**（"要不要显示"这个问题已经问过了）。单点可用 `data-tip-delay` 覆盖。
- **按下任意位置、Escape、指针离开** 都收；卡片永远 `pointer-events-none`，挡不住底下的东西。
- 键盘 focus 也弹，但**只认 `:focus-visible`**——否则点一下按钮，刚被点击收掉的卡片会立刻被 focus 重新召唤回来。
- 开着的时候跑一个 rAF：**重新贴住会动的锚点**（关系图平移、时间线横向滚动、正在拖的列宽），锚点一旦离开 DOM 或塌成 0 尺寸就自己退场，`data-tip` 变了就当场换文字（会跳字的时长提示因此是活的）。这个循环只在卡片可见时跑，且**直接写 style，不走 React state**，所以每帧不产生渲染。
- 卡片 `z-[80]`，**压在模态层 `z-[70]` 之上**——提示也用在模态里（时间块检查器、目标评定），画在遮罩下面等于看不见。旧的 `<Tooltip>` 原本是 `z-[60]`，这次一并修了。

---

## U2 · 问用户要不要：`useConfirm()`，不用 `window.confirm`

```tsx
const confirm = useConfirm();
const ok = await confirm({
  message: t('graph.batchDeleteConfirm', { n: ids.length }),
  detail: '任务：…\n开始：…',   // 可选：被删记录本身，装在自己的小框里
  confirmLabel: t('common.delete'),
  danger: true,                 // 红按钮 + 警告图标
});
if (!ok) return;
```

- `<ConfirmProvider>` 在 `main.tsx` 里包着 `<App/>`，用 app 自己的 `<Modal>` 画。
- **返回值语义和 `window.confirm` 一致**（确定=true，取消/Esc/点遮罩=false），所以调用点还是一行判断，不需要改控制流；只是从同步变成 `await`——顺带把"原生框把渲染线程冻住"的问题也一起解决了。
- 比原生多出来的能力：标题和正文分开、被删记录单独成块（不再是一坨 `\n` 拼出来的长文）、危险操作红按钮、按钮文案可换、Enter 直接确定。
- **一次只有一个问题**：再开一个会把上一个按 `false` 结掉，不会留下永远不 resolve 的 promise。

---

## U3 · 下拉：`<Select>`，不用原生 `<select>`

原生 `<select>` 最坑的地方是**关着的框可以随便样式化，但打开后的列表是操作系统画的**——不管外面写多少 CSS，弹出来的还是 Win32 灰列表。`components/ui/Select.tsx` 自己画列表：portal 到 body（不被 `overflow:hidden` 剪掉）、下方放不下自动翻到上方、跟着滚动重定位。

**键盘行为按原生对齐**（这才是真正被依赖的部分）：↑↓ 移动、Home/End 跳、Enter/空格 选定、Escape 关掉且不改值、Tab 关掉；打开时高亮**默认落在当前值**上。

---

## U4 · 输入控件：不露出系统外观，保留打字

- 日期：一律 `DateTimePicker`（只要日期时 `showTime={false}`）。2026-12-29 起不再有 `input[type=date]`。
- 时间：一律 `<TimeField>`（U18），能直接打字。2026-12-30 起不再有 `input[type=time]`。
- 滑块、数字框、复选框：`styles.css` 重绘，行为仍是原生的。

规定（2026-12-07）：任何组件都不准露出系统外观。

---

## U5 · 右键菜单：一个 `<ContextMenu>`，宽度跟着内容走、位置永远在窗口里

`src/components/ui/ContextMenu.tsx`（+ 内容 `taskMenu.ts` + 定位纯函数 `src/lib/menuPlacement.ts`，后者有单测）。

**2026-08-22 之前，表格和关系图各自手搓了一份**，两份都有同样两个毛病：宽度固定不变；位置可能超出窗口：

| 毛病 | 病根 | 现在 |
| --- | --- | --- |
| 宽度死板 | 只有 `min-w-[168px]`、没有上界也没有 `nowrap`——短文案留一大片空、长文案折行 | `w-max` + `min-w` + `max-w`，每行 `whitespace-nowrap`：菜单**正好等于最长那一行的宽度** |
| 跑到窗口外 | 直接用点击坐标定位，压根不知道自己多大、窗口多大；graph 那份还用的是**容器相对坐标**且 `absolute`，被 `overflow:hidden` 一剪就更歪 | portal 到 body + `fixed`，**先量真实尺寸再定位**：右边放不下就翻到光标左侧，下边放不下就翻到上方，然后**无条件夹进视口**（光标本身落在边距带里时，光翻转还不够）；超高就限高内部滚动 |

其余契约：

- **每行可以带图标**（`ContextMenuAction.icon`），只要有一行带，没图标的行也留出同宽的占位，标签保持在同一列。
- **关闭逻辑归组件自己**（外部按下 / Escape / 页面滚动）。调用方**不许**再挂一份自己的关闭监听——两份会打架，本地那份会在捕获阶段先把菜单关掉，导致"点了菜单没反应"（迁移时表格和 graph 的旧监听都删了）。
- 键盘按原生菜单对齐：↑↓ 移动（跳过禁用项、两端回绕）、Enter 执行、Escape 关闭。
- 菜单**内容**统一在 `taskMenuEntries()`：加一行就是所有视图都加了一行，顺序、文案、图标不会再各写各的。

---

## U6 · 空闲零成本：开着不动的 App 不许每帧重画

2026-10-21 在任务管理器里看到，CertAIn 的 WebView2 GPU 进程空闲时占 **28% 3D**。实测（CDP trace，装机版）：计时器在跑、没人碰，页面每秒画 **~32 帧**。病根全是装饰：

| 来源 | 为什么每帧都画 | 现在 |
| --- | --- | --- |
| 计时按钮 / Timeline / Time Blocks 正在计时的块、两个视图的麦克风按钮、AI 流式输出的光标上的 `animate-pulse` | 无限循环的动画，只要状态在就每帧重绘；graph 里那颗按钮还在 `will-change: transform` 的大世界层里 | 静止的琥珀底 + 描边 / 发光，**状态靠颜色表达，不靠闪** |
| 计时窗比赛时钟条 `transition-[width] duration-500`（`MatchTimeline.tsx`） | width 是**布局**属性，不走合成器；每秒变一次 → 每秒有半秒在逐帧 layout + paint | 每个 tick 直接跳到新宽度（3px 的条每秒动 ≤1%，过渡肉眼看不出） |
| 计时窗 `backdrop-blur` | 背景本来不透明，模糊根本看不见，但仍要对身后（graph 画布）逐帧重算 | 删掉 |
| Timeline 视图每秒整表重渲（~55–70ms/次） | `TimelineRow` 没 memo，`now` 每秒变 → 所有行重跑 | `memo` + 只有含**未结束块**的行拿到真 `now`，其余行拿常量 |

结果：空闲 6 秒内 190 帧 → 6 帧（=计时数字每秒一跳）；不计时时 **0 帧**；GPU 3D 28% → 0–4%。graph 缩放基准（`ab2.sh`）未受影响——这些改动都不碰 graph 的相机 / 剔除 / memo（relation-graph.md P4）。

规矩：

- **不许无限循环的装饰动画**（`animate-pulse / ping / bounce`、`animation: … infinite`）。"正在进行"用静态的颜色 / 描边 / 发光表达。`animate-spin` 加载圈可以：它只在真的在等东西时转，等到就停。
- **不许给布局属性加过渡**（width / height / top / left / margin / padding），尤其是被时钟驱动的值。要动画就用 `transform`；时钟驱动的值干脆不动画。例外要写进测试的白名单并说明理由。
- **每秒 tick 只许重渲染真正在变的那一小块**（`useNow` 放在最小的组件里，或只把真 `now` 传给含进行中块的行，见 `TimerDisplay.tsx` 的 `LiveDuration` 注释）。
- **不透明背景上不加 `backdrop-blur`**。**底下的内容会动的地方也不加**(2026-10-22):关系图的周标尺底条、左下图例下面是每帧都在平移 / 缩放的世界,模糊每帧重算,去掉后缩放延迟 p90 明显下降(relation-graph.md P4 第六轮)。要半透明就用 ~95% 不透明的底色。
- 怎么测：`.cache/bench/relaunch-debug.ps1` 起带调试口的装机版，`node .cache/bench/idle.mjs`（可加 `VIEW=Timeline`）看空闲 trace 里的 Paint / BeginMainFrame 次数；`inval.mjs` 列出是谁在触发重画。

---

## U7 · 任务详情面板的宽度是"占主区的比例"，不是像素

2026-10-21 病根：`TaskDetailPanel` 的宽度存的是 px（`certain.taskDetailPanelWidth.v1`，默认 460、夹在 320–900），小窗里占一大半、最大化后只剩一条。

现在：

- 存的是**比例**（`certain.taskDetailPanelRatio.v2`，默认 0.4），渲染成 CSS `width: N%`——窗口缩放 / 最大化时浏览器自己按比例重排，**不跑任何 JS、不加 resize 监听**（U6）。
- 拖左边缘照旧能调（自由不变），拖的结果换算成比例存下。上限 90%（总留一条能点回视图的缝），下限 `min(320px, 100%)`，窄窗里字段不至于挤坏。
- 老的 px 值第一次打开时按当时窗口宽度换算成比例，用户调过的宽度不丢。
- 关系图"把任务居中到面板之外的区域"要的是实际 px：面板用 `ResizeObserver` 量自己的 `offsetWidth` 往上报（拖动、窗口缩放都会触发）。

---

## U8 · 一处出错只坏一处：每个视图都包着 `<ErrorBoundary>`

React 渲染时抛错，默认会卸掉整棵树，整个窗口白屏（2026-10-22：对话记录里一条旧版 `createGoal` 操作让点开 AI 助手就全白）。所以：

- `App.tsx` 里每个视图（表格、关系图……AI 助手，含浮动的助手窗）、任务详情面板、计时器、设置和用户画像窗口，各自包一层 `components/ui/ErrorBoundary.tsx`。某一块崩了，只有那一块换成报错卡片：写明是哪一块、错误信息，提供「重试」「复制错误信息」，浮在界面上的部分（详情面板、设置、用户画像）还有「关闭」。侧边栏和其他视图照常能用。
- `main.tsx` 在整个应用外面再包一层，只兜侧边栏这种外壳本身出错的情况。
- `resetKey` 变了就自动清掉报错：详情面板换一个任务、对话框关了再开，都会重新渲染。
- 新加视图或浮层时照这个样子包上。边界只接得住渲染时的错误；事件处理和异步代码里的错误本来就不会让页面白屏。

## U9 · 字号只在一张表里，按用途命名（2026-12-28）

`src/styles.css` 开头的 `@theme` 是唯一写字号的地方。Tailwind 自带的 `text-xs/sm/base…` 已全部关闭。

| 名字 | 用在哪 | 大小（标准） |
| --- | --- | --- |
| `text-micro` | 图表和时间轴刻度、密集节点里的数字 | 12 |
| `text-caption` | 次要信息：时间、提示、控件下的说明 | 13 |
| `text-label` | 控件：按钮、菜单、标签、表格单元 | 14 |
| `text-body` | 用户操作的内容：任务标题、字段、输入框 | 15 |
| `text-prose` | 长段阅读：对话正文 | 16 |
| `text-heading` | 小节标题 | 18 |
| `text-title` | 页面标题、关键数字 | 22 |
| `text-display` | 运行中的时钟 | 36 |

- 设置里的「字号」改 `--type-scale`，整张表一起缩放。
- 画布量字宽用 `textPx('body')`（`lib/typeScale.ts`），读的是同一张表。
- Markdown 和笔记的标题用相对正文的比例（`em` / `calc(var(--text-body) * …)`）。
- `lib/typeScale.test.ts`：别处出现写死的字号就失败。

## U10 · 外壳：顶部一条栏，对话是单独的一页（2026-12-29，2026-12-31 改）

- `WorkspaceBar`：左端是对话开关（有新回复时带标记），中间是各视图的标签页，「＋」去设置里加功能，右端是用户画像和设置。标签页可拖动排序（`AppPrefs.sidebarOrder`）；图标和名称在任何宽度下都显示，**不得为节省空间省去其中任何一个**；放不下时左右滚动（滚轮上下转动也有效），不显示滚动条，两端以渐隐表示还有内容，当前页始终完整可见，「＋」固定在滚动区之外（`e2e/blueprint.e2e.ts`）。
- 对话的位置存在 `AppPrefs.chat`：单独一页（默认，2026-12-31）、左栏、右栏、浮窗；`view === 'agent'` 时铺满窗口。单独一页时，左端的助手（头像与名称）是标签页，不是开关；从其他页面提问时临时出现在左侧，收起后不保留。理由见 `ai-agent.md` 4.4。栏宽可拖（300 px 起，给工作区至少留 460 px），双击恢复 380 px，也可用方向键。窗口窄于 720 px 时对话盖在工作区上，默认收起。
- 对话只画一份，状态都在 `lib/agent/chats.ts`，换位置不丢内容。
- 没有可用的 AI 服务时照样能打字；发送会打开 AI 设置，写下的内容保留。
- 视图都关掉时，工作区显示「选择功能」。

## U11 · 设置：一次一页（2026-12-29）

- 五页：功能 / 外观 / AI 服务 / 日期与时间 / 数据。从任何地方打开某一页：`openSettings('ai')`（`lib/openSettings.ts`）。
- 对话框高度固定，不随内容跳动；窄窗口里导航移到上方。
- 组件里的 `useEffect` 不要直接返回 `scrollTo` / `scrollIntoView` 的结果：新版 Chromium 返回 Promise，React 会把它当清理函数调用而崩溃。

## U12 · 标题栏自己画（2026-12-29，Windows 桌面版）

- 窗口不带系统标题栏（`src-tauri/tauri.windows.conf.json`：`decorations: false`，保留阴影、圆角和拖边缩放）。`WorkspaceBar` 就是标题栏：左端标志，空白处拖动窗口、双击最大化（`data-tauri-drag-region`），右端留给窗口按钮。macOS / Linux 仍用系统的；浏览器和在线演示没有窗口按钮（`lib/titleBar.ts` 的 `OWN_TITLE_BAR`）。
- `WindowControls`：最小化 / 最大化（还原）/ 关闭，46×44，样式在 `looks.css` 的 `.wc*`，跟随各套风格和明暗。它在根错误边界之外、层级高于一切对话框：对话框打开时、界面崩溃时，窗口照样能移动和关闭。右键标题栏空白处弹出应用自己的窗口菜单，不出现系统菜单。
- Windows 11 的「贴靠布局」只认 `WM_NCHITTEST → HTMAXBUTTON`，网页给不了，所以 `src-tauri/src/titlebar.rs` 在最大化按钮上盖一个不绘制任何内容的原生小窗口：它负责回答这条消息、执行点击，并把悬停 / 按下用 `titlebar-max` 事件告诉页面。按钮位置由页面在布局变化时通过 `titlebar_max_button` 上报。
- 新的全屏浮层：右上角 138×44 是窗口按钮的位置，不要在那里放控件。
- 测试：`e2e/titlebar.e2e.ts`；真实窗口用 `.cache/bench-app/titlebar.ps1`（只发窗口消息，不动鼠标），布局弹出层本身要用真实鼠标才能看到。

## U13 · 装得下：任何文字和控件都不得超出所在的框（2026-12-29）

起因：统计分栏后，对局记录的 Win / Loss / Void 挂到了卡片外面。根因是「行内容宽度写死 + 断点看窗口宽度而不是所在列的宽度」，旧的布局测试又只看带时间的短标签。

- 会被放进窄列的内容用容器查询（`@container` + `@md:`），不用 `md:`。
- 一行里放不下就换行（`flex-wrap`），名称给最小宽度；七列的周视图每列至少 7rem，不够就横向滚动，左侧时间列固定。
- 从按钮弹出的面板一律用 `components/ui/DropPanel.tsx`（或 `Popover`）：始终在窗口内，下方放不下就到上方，再放不下就内部滚动。不再写 `absolute top-full`。
- 行高随字号走，不写死像素。
- 检查器 `e2e/fit.ts` 量屏幕上每段文字、每个控件：超出边框、被裁、省略到只剩一两个字、互相覆盖、短标签折行。`e2e/fit.e2e.ts` 把它用在每个视图（四种宽度、三种字体设置）、工具栏打开的每个面板、设置各页、任务详情、计时器、五套风格下的对话。确属有意的例外写 `data-layout-ok="理由"`。

## U14 · 文字旁的圆点：一律用 `<Dot>`，对齐字而不是行（2026-12-29）

起因：圆点按整个行框的中线对齐，而字的上下范围并不在行框正中；任务标题前的圆点又和列表里的一样大，沉在大字下方。

- 状态点用 `StatusBadge`，其他颜色点用 `components/ui/Dot.tsx`：点立在同字号文字的基线上，圆心位于大写字母高度的一半（`1cap`），换字体、字号都成立。不再手写 `h-2 w-2 rounded-full`，也不靠 `items-center` 对齐。
- 点所在的行与文字同字号、同行高。大标题旁的点用 `em` 尺寸，随标题放大。
- `e2e/dots.e2e.ts` 量圆心与字形墨迹中心的距离，四种风格、三种字体、中英文标题，误差不得超过 1 px。

## 回归防线

`src/lib/idleCost.test.ts` 守 U6：扫 `.tsx` / `.css`，禁 `animate-pulse|ping|bounce` / `infinite`，禁布局属性过渡（白名单：Analytics 里随数据变的条）。



`src/lib/nativeChrome.test.ts` 扫全部 `.tsx`（先把注释抹掉，免得讲解禁令的文字自己触发禁令），四条断言：

| 断言 | 出错时该改成 |
| --- | --- |
| DOM 元素上没有 `title=`（大写开头的组件 prop 不算） | `{...tip(text)}` |
| 没有 SVG `<title>` 子元素 | `{...tip(text)}` |
| 没有 `window.confirm / alert / prompt` | `useConfirm()` |
| 没有原生 `<select>` | `<Select/>` |

判断"是 DOM 元素还是组件 prop"的办法：从 `title=` 往回走到开标签的 `<`，标签名小写才算 DOM。`<Modal title=…>`、`<PaceCard title=…>` 这类照旧。

## U15 · 光标全部用应用自带的一套（2026-12-29）

- **原因**：Windows 和 Chromium 自带的光标多是没有透明度的老式黑白位图（AND/XOR 掩码）。页面被 AMD 显卡放进独立叠加层时，两者混合出错，黑边变白，在浅色页面上找不到光标（Chromium 问题 40239916，未修复）。抓取手是内核自带的，Windows 的「指针阴影」管不到它。CSS 提供的图片会成为带透明度的光标，不受影响。
- **范围**：起初只换了小手，与系统的箭头、竖线混用，前后割裂，于是全部统一：箭头、竖线、小手、抓取手、十字、调整大小、禁止、帮助。只在 Windows 上生效。
- **可以改回系统光标**：设置 → 外观 → 鼠标指针（`prefs.cursors`），留给在系统里放大或改过光标颜色的人。
- **图案**只在 `src/lib/cursors.ts`，写入 `--cursor-*` 变量；`styles.css` 有同名默认值、`cursor-*` 类和基础规则：默认为箭头；输入框、可编辑区、对话正文与 Markdown 正文为竖线；链接为小手。其他文字仍可选中，但显示箭头。
- **窗口边缘和最大化按钮**归 Windows 管，页面样式管不到：`cursors.ts` 把同一套图案按屏幕缩放转成像素交给 `src-tauri/src/pointers.rs`，由它回答 WM_SETCURSOR。Tauri 的边缘子窗口不询问主窗口，要单独接上。
- **写法**：组件用 `cursor-grab` 这类 class；CSS 用 `var(--cursor-grab)`；代码里用 `cursor('grab')`。`src/lib/cursors.test.ts` 与 `e2e/cursors.e2e.ts`（逐个视图检查每个元素）会拦住漏网的；窗口部分用 `.cache/bench-app/frame.py` 查。

## U16 · 看得清、点得准（2026-12-29）

- 标准字号下任何文字不小于 12 px（Windows 设计规范的下限）。此前刻度 10、说明 11，全应用约六成的字号标注低于或等于 12。
- 图标尺寸只在 `src/lib/iconSize.ts` 的 `ICON` 表里，按位置取用（xs 12 … xxl 24），不准写数字；`iconSize.test.ts` 会拦。
- 只有图标的按钮，可点区域不小于 24 × 24（WCAG 2.5.8）。行内放不下大按钮时用 `hit`：外观不变，点击区向四周扩 8 px。
- 叉号只表示「关闭 / 移除」。收起一栏用面板图标（`PanelLeftClose` / `PanelRightClose`），悬浮对话用向下箭头。
- 标题不用全大写。
- 图表：数据的颜色有含义，在所有风格下相同，集中为 `--data-*`（`styles.css`）；数据周围的部分跟随风格：`data-title`、`data-card`、`data-seg`、`data-bar`、`data-swatch`、`data-verdict`（`looks.css`）。图例文字用正文色，颜色只由色块表达；用户在配色方案里选了标题着色时除外。
- 统计页的栏最窄 240 px，拖动和已保存的比例都不会更窄，栏内不出现横向滚动条。
- 检查：`e2e/sizes.e2e.ts` 逐个视图量文字和按钮。

## U17 列表各行对齐，按钮只露最常用的（2026-12-29）



- **同一列表的各行共用一套列**（`.data-rows` + CSS subgrid，见 `looks.css`），列宽由内容决定。不准用 `w-5`、`min-w-[6.5rem]` 这类猜出来的宽度给缺少的按钮留空位：按钮尺寸一改就错位。
- **选中不改变宽度**：选中后加粗的按钮要预留加粗后的宽度（`.data-verdict::after`），分段按钮选中时不加粗。
- **一行只露一个最常用的操作，其余放进「⋯」菜单**（`ContextMenu`）；破坏性操作单独分组。菜单打开时按 Esc 只关菜单，不关下面的对话框。
- `e2e/align.e2e.ts` 逐行比较位置；`e2e/library.e2e.ts` 核对资料库一节可见的文字按钮只有三个。

## U18 · 控件用对、大小合适（2026-12-30）



- **开 / 关一律用 `<Switch>`**（`components/ui/Switch.tsx`），不用两个按钮。
- 二至五个并列取值用一个分段控件（共用外框）；更多用 `<Select>`；文字按钮只用于执行动作，标题已写明对象时只写动词。
- **数字框用 `num-field` + `digits(最大值)`**，宽度由位数决定，不手写宽度。
- **时间框用 `<TimeField>`**：24 小时制，可直接输入（`8`、`830`、`8:30`），上下键调整小时或分钟。不用系统的 `type="time"`，它跟随系统语言。这一条取代 U4 中保留原生时间框的做法，打字的自由保留。
- **标题旁的 `<Select>` 加 `fit`**：按最长选项定宽，换选项时宽度不变。不加 `fit` 时撑满所在的框，不要再从外面传宽度类名，会被盖住。
- 检查：`src/lib/controls.test.ts`（写法）和 `e2e/controls.e2e.ts`（逐页量宽度、右边缘、是否落到标题下方）。
