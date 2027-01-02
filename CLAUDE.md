# CertAIn — 项目级规矩

Tauri 2 + React + Vite + Dexie(IndexedDB)桌面应用。各视图 / Agent / UI 的设计法则在 `docs/`,改对应部分前先读;各文档的用途见 `docs/README.md`。

## 文档只写现状(2026-12-31 定)

- **文档写现在是什么样、为什么这样,不写做过什么。** 行为改了就改写原句,不追加「某日改为」;不写完成清单、日期、修复经过和测试数字,这些由提交记录和测试负责。写法见 `docs/README.md`。
- 代码改动影响文档时在同一次提交中更新;规则编号(P4、V0、S5……)被代码注释引用,不改名。`src/lib/docs.test.ts` 检查引用是否有效、文档中是否混入流水账。
- `docs/` 默认被 git 忽略,新增公开文档要在 `.gitignore` 中加例外。

## 改完代码 → 自动更新维护者的安装版(2026-09-28 定为常规步骤)

维护者日常用的是**安装版**(桌面图标 `CertAIn`,装在 `%LOCALAPPDATA%\CertAIn\app.exe`),不是 `npm run tauri:dev`,也不是浏览器预览。安装版是打包时的快照,不会自己更新。

- **类型检查、单元测试和本次改动的相关测试一通过,就先跑 `npm run app:update`,再跑全套测试**:装上去的版本随时可以退回,及早使用才能及早发现问题,不等 GitHub 上的结果。全套测试发现问题就修好再更新一次。命令(`scripts/update-app.ps1`):打包 → 优雅关闭正在运行的 App → 提交并推送资料库(`scripts/save-libraries.ps1`);远端未存全时才把数据库原样备份到 与仓库同级的 `certain-data\backups\<时间戳>\` 并校验哈希,只留最近 5 份 → 静默安装 → 原来开着就重新打开。任何一步失败都会中止,已安装的版本不受影响。有游戏在运行时不更新;CertAIn 窗口正在使用时先等待(最多 8 分钟)。
- 脚本只写两处:`%LOCALAPPDATA%\CertAIn\`(程序本体)和 与仓库同级的 `certain-data\backups\`(数据备份)。**除此之外,写到项目以外的任何位置都要先征得维护者同意。**
- **例外,必须先停下来说明影响、征得维护者同意:**
  - 改了 `src/db/dexie-store.ts` 的 schema(新增 `this.version(n)` / upgrade 函数),因为装上去就会迁移安装版里的真实数据;
  - 任何会改变 WebView origin 的改动(见下一节)。
- 更新失败就如实报告,别留下装了一半的状态。

## 用户数据不放进项目文件夹(2026-12-29 定)

- **与仓库同级的 `certain-data\` 只放资料库**(2026-12-30 定):它是 git 仓库(远端为私有仓库,未连接时只有本地历史),一个文件夹一个资料库。分析脚本、测试副本、规划文档都不准放进去;真实数据也不放进本项目,被 gitignore 也不行。确需分析真实数据时用会话的临时目录,用完即删。
- 测试一律用虚构数据。个人规划写进用户自己的资料库,不另建文档文件夹。
- 资料库 = 一位用户的整个应用,见 `docs/library.md`。

## 桌面版 = 用户的真实数据;origin 就是数据库

- WebView2 的 IndexedDB 按**完整 origin** 分库,所在目录由 `identifier`(`ai.certain.app`)决定:`%LOCALAPPDATA%\ai.certain.app\EBWebView\Default\IndexedDB\<origin>.indexeddb.leveldb`。
  - 安装版:`http://tauri.localhost` → `http_tauri.localhost_0...` ← **真实数据**(2026-09-25 从开发库迁过来,逐条校验一致)
  - `tauri:dev`:`http://localhost:5173` → `http_localhost_5173...` ← 停在 2026-09-24 的旧副本,只当测试数据用
  - 浏览器预览 / 其他端口 = 各自又是另一个空库
- **绝不能**不经数据迁移就改变安装版的 origin:不许改 `identifier`、不许设 `app.windows[].useHttpsScheme`、不许让正式版改走 localhost。改开发端口也一样会换库。
- **把文件夹改名 / 复制过去不算迁移**:LevelDB 的 key 里嵌着 origin 字符串,改名后的副本打开是空库。要迁移就走应用层(读原 origin 的 IndexedDB → 写入目标 origin → 逐表比对)。上一次(2026-09-25)的脚本 `migrate.mjs` 与当时的备份存放在一起,不在仓库内。
- 动任何真实数据之前:先确认 `app.exe` 和带 `ai.certain.app` 的 `msedgewebview2.exe` 已全部退出,先备份,**先说明方案,维护者同意后再动手**。原数据只准复制,不准移动或删除。

## 项目内 skill

- `.claude/skills/logo-design/`:[kaankiziltug/logo-design-skill](https://github.com/kaankiziltug/logo-design-skill)(MIT,commit `7851149`,2026-09-29 装入),用于设计 CertAIn 自己的 logo / 应用图标。**整个 skill 文件夹都已被 gitignore**(这是第三方的东西,里面的 1400 个 logo 参考库还是别人的商标,只供参考);新 clone 下来的仓库里没有它,需要时从上游重新装:`git clone --depth 1` 到 `.cache/`,再把 `skills/logo-design` 复制到 `.claude/skills/`。
- **跑它的 Python 脚本之前,先把 `TEMP`/`TMP` 指到项目的 `.cache/tmp`**(`$env:TEMP="$PWD\.cache\tmp"; $env:TMP=$env:TEMP`)。它们用 `tempfile` 建临时目录,`render_png.py` 还会在里面放一个 Chrome 临时 profile;不这样设置就会写到项目外的 `AppData\Local\Temp`。本机可用的渲染后端是 `chrome`,Python 用 `python`(3.13)。
- **CertAIn 的 logo 已定稿**(2026-09-29,三个相连的 node 组成 C,琥珀 `#b07924`):源文件、设计理由和换图标的流程都在 `design/logo/README.md`。**不要只跑 `npx tauri icon`**:它会把 .ico 的小尺寸也换成主版本缩小后的样子,之后必须再跑 `python design/logo/build_icons.py`,把 16–48 px 换回小尺寸版。

## 性能 / 交互测试只在测试副本上做(2026-10-22 定)

- **绝不在装机版(用户真实数据)上跑任何自动化测试**,哪怕拦了写库也不行——app 自己的逻辑(如进 graph 时的结算)照样会写库。
- 测试副本在 `.cache/bench-app/`:同一份前端用另一个 identifier `ai.certain.bench` 打包(`rebuild.sh`),WebView 数据目录在 `.cache/bench-app/data/webview-data`,调试端口 9444;`launch.ps1 old|new` 切新旧包,`ab.sh` 交替对比。脚本拒绝连 9222(装机版)。
- **测试副本只在独立的不可见桌面 `CertAInBench` 里运行**(2026-12-29 定:测试窗口不得占用正在使用的桌面、抢走焦点):启动、关闭、截图、反复开关一律用 `python .cache/bench-app/desk.py launch|close|shot|cycle`,其他脚本用 `desk.py on <命令>` 放进同一桌面;`launch.ps1` 已转到这里。不准在用户的桌面上弹测试窗口。
- 数据全部虚构(2026-12-30 起,不再使用真实导出):`make-data.mjs` 按重度用户的规模生成 `data/export.json`,每轮测前 `import.mjs` 重新导入到副本。细节见 `docs/views/graph.md` P4 第六轮。

## 全套测试在 GitHub 上跑(2026-12-30 定)

- `.github/workflows/tests.yml`:推到 main 或 `ci/**` 分支时自动跑全套,全部在 GitHub 的 Windows 机器上:类型检查和单元测试;界面测试(8 份同时跑,约 3 分钟);大数据量性能;真实窗口。公开仓库不收费。
- **本地只跑改到的那几项,不在本地跑全套**:本地电脑可能同时在做别的事,全套会占满 CPU。界面测试与性能测试未指明文件时直接拒绝运行(`scripts/besideOtherWork.ts`;确需在本地跑全套时设 `LOCAL_FULL=1`);本地运行时界面测试最多 3 份、单元测试最多 4 份同时进行,测试与打包都以低优先级运行。较大的改动先推到 `ci/<名称>` 分支,全部通过后再合入 main;桌面版在此之前就更新(见上文)。看结果:`gh run list`、`gh run view <id>`。
- **性能**(`e2e/perf/`,`npm run test:perf`):用虚构数据,各表条数、层级深度按一位重度用户使用约五个月的规模设定(`scale.ts`)。同一次运行里先测一段固定运算的耗时,再用它去除每项操作的耗时,所以上限(`budget.json`)与机器快慢无关。改动后确实变慢且有理由时才调高上限。
- **真实窗口**(`e2e/window/`,`npm run test:window`):编译测试副本(标识 `ai.certain.bench`),只发窗口消息,检查标题栏、贴靠布局按钮、最大化与还原、最小化、关闭后无残留进程。
- 调用真实 AI 的测试(`*.live.test.ts`)不进 GitHub,平时也不跑:只在改了提示词或模型接口时跑相关的一项。
- 界面测试在云端装的是思源黑体,没有开发电脑上的 SF Mono 等字体,因此能发现「只在这台电脑上正常」的问题。

## 布局测试(真浏览器,2026-11-13 建)

- `npm run test:layout`:Playwright 用全局缓存里最新的 chrome-headless-shell(和 WebView2 同为 Chromium 排版引擎,不建窗口;找不到才退回本机 Edge)打开一个独立端口(默认 5197,`LAYOUT_PORT` 可改)的 dev server,每个测试一个全新的空浏览器 profile、自己往里塞数据。**不碰装机版、不碰 `.cache/bench-app`。** 产物在 `.cache/playwright/`。约 4 分钟,输出只有一行汇总加失败名单;`LAYOUT_DEBUG=1` 打印量到的每个标签。
- 规则(`e2e/layout.e2e.ts` 头注释):短的时间/日期/时长/百分比标签不准被截断、不准折行、不准互相重叠,页面不准横向滚动。覆盖统计 / 课表 / 图谱(含缩到最小)× 中英文 × 窄宽两种窗口 × 等宽字体和大字号。
- `e2e/fit.e2e.ts`(2026-12-29):**任何文字、按钮都不准超出所在的框、被裁、被盖住**,用 `e2e/fit.ts` 逐个量;覆盖每个视图 × 四种宽度 × 三种字体设置、工具栏打开的每个面板、设置各页、任务详情、计时器、五套风格下的对话。规则见 `docs/ui-chrome.md` U13。新增视图或面板要加进去。
- `e2e/align.e2e.ts`(2026-12-29):列表里各行同一列必须对齐,差 0.6–12 像素就算错;覆盖每个视图和设置各页。规则见 `docs/ui-chrome.md` U17。
- `e2e/people.e2e.ts`(2026-12-29):10 类虚构用户 × 不同阶段共 31 份数据(`e2e/people/stages.ts`),逐个打开已启用的视图,查文字、对齐和报错。`npm run people` 把它们写成可打开的资料库,放在与仓库同级的 `certain-data\虚构用户\`(可用环境变量 `CERTAIN_PEOPLE_DIR` 改)。设计依据见 `docs/users.md` 第 5、6 节。
- 标题栏是自己画的(U12,`e2e/titlebar.e2e.ts`);真实窗口在测试副本上用 `.cache/bench-app/titlebar.ps1` 查(只发窗口消息)。
- vitest 跑在 jsdom 里,所有宽度都是 0,这类问题单元测试看不见,只能靠这里拦。
- **改了界面就跑一遍;每修一个"看得见"的界面 bug,就往里加一个场景,并且先确认它在修之前的代码上会失败**(用 `git worktree` 检出旧提交到 `.cache/` 下跑,`node_modules` 用 junction 链过去;删 worktree 前先 `rmdir` 掉 junction,否则会顺着链删掉真的 `node_modules`)。
- `e2e/controls.e2e.ts`：开关、数字框、下拉框的大小与内容相称（U18）。`e2e/rules.e2e.ts`：助手的「协作方式」。
- 平移画布、有意裁切的容器加 `data-layout-viewport`,滚动容器自动视为视口。

## 字号(2026-12-28 定)

- 所有字号只写在 `src/styles.css` 开头的 `@theme` 表里,按用途命名(`text-micro/caption/label/body/prose/heading/title/display`)。新界面按"这段字是干什么用的"选名字,**不准写死像素,也不准用 Tailwind 的 `text-xs/sm/…`**(已关闭);`src/lib/typeScale.test.ts` 会拦。细则 `docs/ui-chrome.md` U9。

## 信息流动有规格,由测试证明(2027-01-02 定)

- `src/lib/flow/spec.ts` 写明每项保存的事实、每个页面回答的问题、每个自动步骤改动什么;`flow.test.ts` 从源代码读出实际情况逐条比对。**新增保存的键或字段、页面、自动运行的功能,先在规格中写下它**,再写代码。漏写、漏测由 `complete.test.ts` 从源代码中找出并报错,不靠人记得。
- **页面传达什么，以画面为准**：每次推送后，GitHub 在浏览器中逐项改动、逐页比较（`e2e/shows/`），由 `tests.yml` 的 `map` 一项把 `measured.json`、`docs/information-flow.md` 与节点图更新并提交回同一分支；**不手工更新这三个文件，合入 main 之前先 `git pull` 取回机器的提交**。本地需要时运行 `npm run flow`（约五分钟，期间不得修改源文件）。`judge.ts` 判定重合、缺漏、矛盾、不同步，判出重合达到界限的两页应当合并。新增事实时在 `e2e/shows/world.ts` 加上它和对它的一处改动。多个页面用到的数字只由一个函数算出；每天能投入多少一律用 `dayCapacity`。
- **宣称完成之前用真实规模的资料走一遍**:`e2e/walk/`(`WALK_LIBRARY` 指向资料库,`WALK_OUT` 指向会话临时目录)把副本放进临时浏览器,只读不写回;`WALK_LIVE=<秒>` 让助手用本机的 Claude Code 自行运行一段。截图和结果用完即删。

## 通用与个性化分两层(2026-12-30 定)

- 换一位用户仍成立的写进代码和默认提示词;因人而异的只存在资料库中。用户的要求只写方法,具体的事在任务和对话目录。

- 自带的提示词是**默认做法**,用户自己的要求(`src/lib/agent/rules.ts`,随资料库保存)优先于它。改默认做法时同步助手「协作方式」页的说明;新增会提议或写入内容的提示词时带上 `rulesNote(getRules())`。细则 `docs/ai-agent.md` 4.2。

## 只有一段对话,应用主动告知的内容也写在其中(2026-12-30 定)

- 后台发现的事列在「今天」页(`desk/Attention.tsx`、`desk/Blueprint.tsx`)和助手的页面(`AssistantPage.tsx`,即 `view === 'agent'`),不弹窗;只有不及时知道就会误事的才用 `chats.ts` 的 `post()` 写进唯一的对话,带标题,只写事实与影响,**不写建议、不布置任务**;事情解决后用 `withdraw()` 收回。计划日期的变动画在目标的横条上，不发消息（3.3、3.4）。
- **对话默认是单独的一页**，从别处提问时才到旁边；固定在左侧、右侧和浮窗仍可选。能请助手做的事始终显示在输入框上方，不得只在空白对话中出现。细则 6.2。
- **体验是「对面坐着一个愿意倾听的人」**：助手看得见、一直请人开口、神情随来往而变；每一页都要说得出归助手本人还是用户的桌面，说不出就并入已有页面。空白页要说明内容从何而来（`TellAssistant.tsx`）。页面的关系由界面说清，不靠文档。细则 6.1。
- **对话是即时通讯的样子**：双方都是气泡，按自然段分条，过程收起；内容一多就用列表、表格、小标题排版，放在同一个气泡。不得改回逐字输出、步骤日志一类的问答工具样式。细则 6.2。
- **衡量助手说的每一句话只用信噪比**：用户知道后会作出不同的决定才说。助手的立场见 1.2，`self.ts` 的 `SELF` 为唯一出处。
- **待办只有任务库一处**:「今天」页的预计由任务现状实时推算(`src/lib/blueprint.ts`),不另存、不可勾选。不得新增第二份清单。
- **估时和用户自定的日期由助手直接调整**,不逐项请示、不逐件报告;拿不准才在「今天」页问,一次一项;外界规定的日期与锁定类型不动。细则 3.3、3.4。
- **外界消息要整理成简报**(`brief.ts`):篇幅和内容随当天的分量而定,无事一两句,大事写透一件；标题前用图标标明类型，不配图;不设固定栏目,不准把标题堆给用户,不写工具故障和查证过程。助手有自己的目标和工作日志(`self.ts`)。想、查、写三步权限分开:能上网的一步不得知道用户的私人情况。细则 5.2。
- **不留欠账**：用户没来的日子不写、不说；回来只有一份简报，没看过的由助手按今天的情形重新取舍，过了劲的放下并记明条件。新增任何会随日子累积的东西（未读、提醒、记录），都要先回答「十天没来会看到什么」。细则 5.4。
- **对用户的认识随对话自动更新**（`learn.ts`）：当场改写，对话停下后再核对一遍；每项改动须引用用户原话，由代码核对，可在「用户画像」撤销。细则 4.1。
- 不再增加会话、新建对话一类的功能。细则 `docs/ai-agent.md` 5.5、6.2。
- 助手自己要做、要回头问的事进它的记事本(`notebook.ts`),不进用户的任务库。细则 4.3。
- 应用访问网页或订阅源一律经过 `webTools.ts` 的 `publicAddress()`,只访问公开地址。
- 锁定的截止日期(默认 Mission)只有用户能改,由 `src/lib/lockedDates.ts` 在代码中阻止。新增任何会改 `deadline` 的路径都要先经过 `dateLocked()`。

## 每天知道做什么，以及做与不做的后果(2026-12-31 定)

- 这是应用的目的，新增、合并或删除页面与功能之前，先对照 `docs/views/principles.md`「各页的分工」的五个条件：每个问题恰有一页回答，每项事实只存一份，每个操作都落到事实上；会自动运行的功能先写进 `src/lib/flow/spec.ts`。
- **今天与各目标的预计同在「今天」页**，没有单独的蓝图页。**任何计时都属于一个任务**，不得给没有归属的清单加计时。
- **助手建立的任务一律有日期**，由代码要求(`create_task`)。
- **用户在任何页面的修改，助手都要得知**(`noticed.ts`)：比较前后得出，一次完整的修改算一处。新增任务字段时考虑是否加入 `Known`。细则 `docs/ai-agent.md` 4.9。
- 「今天」由应用排好(`useToday.ts`、`toLayOut`)，用户动过后当天不再自动改；计算与各目标的预计同源，不得另写一套排法。细则 `docs/views/today.md`。
- **目标讲结构，「今天」讲时间**：长远的目标之下按阶段展开(各约三十小时,`stages.ts`)，只拆眼前一段，计划与统计以阶段为单位(`goalIds`)；「今天」和接下来几天只放几小时内能做完的任务，未拆分的大任务不排进任何一天(`outlook().whole`)。没有另外的「项目」一层。关系图中分阶段的目标占一行，没有人动手摆过的框由 `graphTidy.ts` 排布，美观的标准写成可计算的量(graph.md P3.1、P6)。按时段设目标是正当用法，提示词不得建议拆散。细则 `docs/ai-agent.md` 2.6。
- **用户说过的事都要有着落**(`heard.ts`)，没有落处的自动进记事本；助手查看本机文件夹须经用户允许，每次查阅由代码记录(`linked.ts`)，读过文件的一轮不得上网。细则 4.5、4.6。
- **对话不加载 skill 与 CLAUDE.md**；要用 skill 或修改文件的事经 `use_skill` 交给单独的进程(`work.ts`、`claude_work`)，首次在某个文件夹中使用须经用户同意，不得把用户的私人情况写进交办内容。细则 4.10。
- 走红的事满 30 天仍在用才写进简报(`self.ts` 的 `Trial`)，由代码判断；有期限的事不受此限。细则 5.2。
- **用户能操作的，助手都能代做**(`records.ts`、`recordTools.ts`);新增可操作的功能时同时给助手工具。执行权限由用户选(`approval.ts`),助手不得更改自己的权限。细则 `docs/ai-agent.md` 4.7、6.3。
- **子任务按「做完能松一口气」划分,不按章节**;建任务前先看允许查看的文件夹。助手从用户的取舍中总结做法(`craft.ts`)。细则 2.6、4.8。
- 领域脉络(`lineage.ts`)与今日行程(`agenda.ts`,默认关闭；每场都是某个任务的一步，不设「习惯」)见 5.6、5.7;语音输入(`voice.rs`、`voice.ts`)见 `docs/ai-runtime.md` 1.5。
- **每条消息都变的内容写进 `situation.ts`，不进系统提示**；新增工具或规则受 `requestSize.test.ts` 的上限约束，只在某功能开启时有用的工具登记到 `NEEDS`。Claude Code 与 API 两种方式共用一套工具，新增能力须两边都可用。细则 `docs/ai-runtime.md` 2–4。
- 启动 `claude` 后等它自行结束，不得中途强制停止，否则可能使登录失效。细则 `docs/ai-runtime.md` 1.1。

## 默认内容和文案面向所有人(2026-12-31 定)

- 默认数据、文案、注释、测试和文档都不得带有某一位用户的作息、经历或自我评价。默认值只选大多数人都说得通的(如课表按上午、下午、晚间分节);每项功能都要说清面向谁、解决什么,小众功能默认关闭。
- 不对用户下评语:不写「一事无成」「荒废」「落后」一类的词,只写记录到的事实。
- 换掉默认值时,从未改过旧默认值的用户一并换新,改过的一律不动(例:`schedule.ts` 的 `renewDefaultSlots`)。

## 官网和在线演示(2026-12-02 建)

- 官网是 `website/` 下的静态页面(中英两版,无构建步骤),线上地址 https://ruiquanqiao.github.io/CertAIn/ 。`.github/workflows/pages.yml` 在 `website/`、`src/` 等有改动推到 main 时自动发布。
- 在线演示 = 真实应用的另一种构建:`npm run build:demo`(Vite `--mode demo`)输出到 `dist-demo/`,CI 复制到站点的 `/demo/`。入口换成 `src/demo/entry.ts`:先清空并写入虚构的示例数据(和 README 截图同一套),再加载应用;顶部有说明条和「重置演示」。
- **演示模式不读任何 `.env*` 文件**(envDir 指向只有 `.env.demo` 的 `src/demo/`),本地 `.env.local` 里的 API 密钥不会进公开构建。不要往 `src/demo/` 放密钥。
- 演示跑在访客浏览器里 github.io 的 origin 上,和装机版的数据库(`tauri.localhost`)毫无关系。
- 代码里用 `DEMO`(`src/demo/demo.ts`)区分;桌面版里它恒为 false。目前只有两处行为不同:打开默认进入关系图、关系图首次打开改为适应画面。AI 相关的提示文字在 `src/demo/strings.ts` 里覆盖。
- 本地预览:`$env:DEMO_BASE='/demo/'; npm run build:demo`,把 `dist-demo` 复制成 `website/demo`(已 gitignore),再用 `.claude/launch.json` 的 `website` 配置打开。

## 已知环境问题

- **Claude 桌面端是 MSIX 打包应用,从它里面启动的进程会继承文件虚拟化**:在 `AppData` 下*新建*的文件夹会被悄悄放进 `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Local\`,而不是真实的 `AppData`。2026-09-25 的第一次安装就是这样被装进了 Claude 的私有目录。所以 `scripts/update-app.ps1` 用 WMI(`Win32_Process.Create`)来启动安装程序和 App,这样起来的进程在沙箱外面。**任何要往 `AppData` 写文件或启动 CertAIn 的操作都走这条路,不要用 `Start-Process`。** 另外,从沙箱里看到的 `AppData` 是真实目录和私有目录叠在一起的结果;要判断东西实际在哪,去看进程的 `ExecutablePath`,或者直接 `Test-Path` 那个 `Packages\Claude_*` 路径。
- Windows 会周期性地把一段 TCP 端口划为保留区间(Hyper-V / WSL / VPN 重启时重算),5173/5174 有时会落在里面,`tauri:dev` 就会报 `listen EACCES`(不是端口被占)。这不影响安装版。
