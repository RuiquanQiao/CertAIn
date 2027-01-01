<div align="center">

<img src="design/logo/certain-app-icon.svg" width="112" alt="CertAIn logo" />

# CertAIn

**把一个庞大的目标，变成一张看得见、信得过的计划。**

本地优先的桌面任务规划工具，配一个帮你拆目标、给每一块估时、陪你重新排期的 AI agent。<br/>
不用搭、不用学：你的工作区由助手替你配好。

<p>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-b07924?style=flat-square" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-555?style=flat-square" />
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="LangGraph.js" src="https://img.shields.io/badge/agent-LangGraph.js-1C3C3C?style=flat-square" />
  <img alt="Local-first" src="https://img.shields.io/badge/data-local--first-2ea44f?style=flat-square" />
</p>

**[官网](https://ruiquanqiao.github.io/CertAIn/zh/)** · [English](README.md) · **中文**

[为什么](#为什么做-certain) · [工作方式](#确定性是一步一步给出的) · [和 Notion 比](#certain-和-notion-这类工具有什么不同) · [功能](#功能) · [Agent 原理](#agent-是怎么做的) · [快速开始](#快速开始) · [路线图](#路线图)

<br/>

<img src=".github/assets/graph.png" alt="关系图：目标「Launch my portfolio site」里装着五个子任务，虚线箭头表示谁必须先完成，每个框标着实际/预估用时" width="88%" />

<sub>关系图上的一个目标和它的子任务。虚线箭头 = 必须先完成；框里是 <i>实际 / 预估</i> 用时；绿色 = 已完成。</sub>

</div>

---

## 为什么做 CertAIn

面对一件大事时的焦虑，通常来自三个不知道：

1. **要做多久？**
2. **还缺哪些事？**
3. **到底什么时候能做完？**

CertAIn 在一个地方回答这三个问题：每个目标都变成一棵能看见、能直接编辑的任务树，每一块都标着估时，内置计时器记下时间实际花在了哪里，AI agent *和你一起*规划、估时、重新排期——它提出的每一处修改都等你批准。

### 确定性是一步一步给出的

起步时，你唯一确定的只有自己想要什么。CertAIn 按顺序把其余的答案交到你手上，每一步都把一种具体的担忧换成一个具体的事实：

| 步骤 | 消除的担忧 | 之后你就知道 |
|---|---|---|
| **1. 拆解** | 一件模糊的大事，不知从何下手 | 这个目标需要哪些任务、哪些必须先做 |
| **2. 估时** | 不知道工作量，所以迟迟不敢开始 | 每个任务要多久，并按你以往任务的实际用时校准过 |
| **3. 安置** | 目标遥遥无期 | 目标在时间轴上的日期；剩余工时和剩余天数对不上时立即提示 |
| **4. 每日结算** | 忙了一天，说不清完成了什么 | 今天选定的几件事是否已完成；全部完成，今天就结束了 |
| **5. 重新规划** | 一项任务延期，其后的截止日期要逐一手动修改 | 所有受影响的日期一并顺延，批准一次即可 |

之后回到第 3 步，循环往复。每天的实际用时都会反馈到下一次估时里，所以用得越久，CertAIn 给出的日期越可信；分析视图会按月展示估时准确度的变化。截止日期后移被当作一次更准确的预测，而不是失败。

<table>
  <tr>
    <td width="52%" valign="middle">
      <h3>不用学</h3>
      <p>先见到的是助手。有什么烦恼、想做什么，都可以告诉它，不必先理清顺序；助手会整理，并找出一件今天就能着手的小事。</p>
      <p>不用翻模板、不用设计数据库、不用看教程。其余功能先不显示，需要时再打开；助手也会在合适的时候提议，由你决定。</p>
    </td>
    <td width="48%"><img src=".github/assets/onboarding.png" alt="首次启动：左侧是助手的头像和它说的话，右侧是标题为「有什么烦恼，都可以写在这里」的对话，以及三步用法" /></td>
  </tr>
</table>

## CertAIn 和 Notion 这类工具有什么不同

Notion 这类工具是极好的白纸——适合喜欢自己搭系统的人。但大多数人只想要计划本身。CertAIn 反过来做：**系统已经搭好，助手把适合你的那几块拼给你。**

| | Notion 类工作区 | 传统待办清单 | **CertAIn** |
|---|---|---|---|
| **上手** | 一张白纸：数据库、属性、关联、模板都要自己设计 | 一个清单：上手快，但永远只是清单 | **打开就能写。** 基本功能已备好，需要时助手再添加 |
| **合不合你** | 取决于你能搭成什么样 | 所有人用同一个样子 | **开箱即近乎定制：** 每项功能都能开关，五套界面风格，主题、字体、配色规则、列都能调 |
| **「要做多久？」** | 得自己写公式 | 基本不管 | **内置：** 每个任务都有估时，沿树向上汇总，旁边就是计时器记下的实际用时 |
| **「来得及吗？」** | 自己算 | 到期提醒 | **agent 帮你判断**，来不及就提议挪截止日期 |
| **AI** | 写字、总结 | — | **改你的计划**（拆解、估时、重排），每一处修改都要你批准 |
| **数据在哪** | 厂商的云 | 通常在厂商的云 | **只在你的电脑上**，不用注册账号 |

<table>
  <tr>
    <td width="40%"><img src=".github/assets/settings.png" alt="设置：可搜索的功能列表，每项附一句说明和一个开关" /></td>
    <td width="60%" valign="middle">
      <h3>随你改，但不用你搭</h3>
      <p>每项功能都能开关；关闭后不在任何菜单中出现，数据仍然保留。对话单独成页，也可停靠在左侧或右侧，或使用独立浮窗。列、配色规则、标签顺序都能调。</p>
      <p>需求变了？<b>请助手给出建议</b>，你同意之前不会有任何改动。</p>
    </td>
  </tr>
</table>

## 功能

### 同一个任务库，多种视图

每个视图换一个角度看同一批任务。

| 视图 | 回答什么问题 |
|---|---|
| ☀️ **今天** | 打开时已排好当天与接下来六天的任务，并画出照此进度各目标哪天完成；可拖到其他日期，其余自动调整 |
| ✅ **清单** | 该勾哪几件：大事下面挂着小事，按先后顺序排好 |
| 🕸️ **关系图** | 谁包含谁、谁必须先于谁完成，铺在时间轴上 |
| 📋 **表格** | 每个任务的估时、实际用时、截止日期、状态；树形行可折叠 |
| 🎯 **目标泳道** | 每个较大的目标什么时候落地、进行到哪了 |
| 🗂️ **看板** | 待办、进行中、搁置、已完成 |
| 📅 **日历** | 按天看截止日期 |
| ⏱️ **时间块** | 时间实际花在了哪里，由内置计时器记录 |
| 🏫 **课表** | 课程表，笔记可以钉在具体时段上 |
| 📚 **任务栈** | 近几天要完成的任务：剩余工作量与预计天数 |
| 📈 **分析** | 节奏、各目标/类型的耗时、估时准确度、AI token 消耗、每日回顾 |
| 📓 **日记** | 可加密单条或整本，用 Windows Hello 解锁；AI 从中整理编年史，并指出反复出现的问题 |

### 今天通向哪里，与随时待命的助手

<img src=".github/assets/blueprint.png" alt="今天页：当天的任务与计时、接下来几天，以及每个目标从开始到预计完成之日的横条" width="100%" />

应用打开期间，助手持续留意各项任务的变化，结果列在「今天」和助手的页面上，何时查看由你决定；只有不及时知道就会误事的才写进对话。不弹窗，不催促，也不替你增加任务。对话只有一段，不分会话：始终是同一位助手，有名称和头像，接着上次的内容继续。

- **助手有自己的记事本**：答应过稍后询问的事，到时会来询问。与任务有关的记事显示在该任务中，任何一条都可转为任务。

- **各目标的走向**：按近期每天的实际投入，推算每个目标预计哪天完成、比期限早或晚几天；并逐日记录哪些变化推迟了哪些目标。
- **直接调整，不逐项请示**：任务超出预估或赶不上自定的日期时，助手直接改写估时与日期，附依据，可恢复；只有拿不准时才询问。首次预估始终保留可见。
- **每日简报**：篇幅随当天的分量而定：无事时只有一两句话，有大事时写成一篇讲透来龙去脉的文章，读完不必再看原文。助手有自己的目标和工作日志，每天自行决定要查证什么。来源由助手依据你的目标与任务自行设定（官方公告、更新日志、博客、版本发布），无需逐个添加；每 3 小时检查一次，检查不消耗 AI 用量，有新消息才由 AI 筛选。另外每周查找一次，包括不利的证据。也可自行添加来源或导入 OPML。
- **Mission 的截止日期只有你能改**：未经你明确说明，AI 无法改动。

#### 表格——估时和实际用时沿树向上汇总

<img src=".github/assets/table.png" alt="表格：每个目标行汇总子任务的预估和实际用时（带 Σ 标记）；子任务显示类型、截止日期和状态" width="100%" />

#### 目标泳道——较大的目标都在一条时间轴上

<img src=".github/assets/goal-lanes.png" alt="目标泳道：日历条上的三个目标条，各自显示完成百分比、剩余天数、已做/预估小时" width="100%" />
<img src=".github/assets/pace-cards.png" alt="今日进度卡：今天投入的时间，以及每个目标的进度条、已做/预估小时、剩余天数和今天的增量" width="100%" />

#### 时间块——这一周真实的样子

<img src=".github/assets/time-blocks.png" alt="时间块：周一到周六的日历，按目标着色的工作时段，日期下方是当天合计" width="100%" />

### 先问你、再动手的 AI agent

- **拆目标**：拆成「一个父任务 + 有先后顺序的子任务」，给每个子任务估时，并用「必须先完成」的依赖串起来。
- **建了什么让你看得见**：审批卡把新任务画成一棵带编号的树；关系图上能预览它们采纳后摆在哪（虚线预览，间距照你自己的习惯）；采纳后一键打开你常用的视图，新任务展开并高亮。
- **老实判断截止日期**：判断目标能不能按时完成；来不及就提议把截止日期往后挪。
- **晚间回顾**：读取今天的时间块，和你说的进展对上，提议调整估时、写一条每日回顾。
- **联网搜索**：问到任务库以外的事时，搜索并阅读网页。
- **长期记忆**：把关于你的持久信息记下来，你可以直接查看和编辑。

### 本地优先，隐私是默认

所有数据存在桌面应用内的 IndexedDB 里。你的提问会发给*你自己配置的* AI 服务商；助手查找资料时，检索词会发往搜索引擎，并读取公开的新闻来源与网页（定期查看外界消息可以关闭）；资料库连接到你自己的 Git 仓库后，数据会推送到那里。无需注册账号，没有 CertAIn 服务器，没有遥测；错误只记录在本机，不会发送。

## Agent 是怎么做的

<details>
<summary><b>架构说明</b>——LangGraph 循环、人工审批的变更集、token 成本、评测</summary>

<br/>

- **基于 LangGraph.js 的工具调用循环**（[`src/lib/agent/graph.ts`](src/lib/agent/graph.ts)）：一张 `StateGraph`，一个 `model` 节点、一个 `tools` 节点；模型选工具，app 执行后把结果喂回去，每轮最多 8 次模型调用。图里用的是 LangChain 的标准组件：`HumanMessage` / `AIMessage` / `ToolMessage`、`tool()` 定义的工具、一个包着自家 provider 的 `BaseChatModel` 子类。一共 16 个工具（[`tools.ts`](src/lib/agent/tools.ts)），分读工具和写工具；同一步里的工具调用**按顺序**执行（不用并发的 `ToolNode`），因为后面的调用会引用前面刚建的任务。最初手写的循环保留为 `runAgentLoop`（[`loop.ts`](src/lib/agent/loop.ts)），有测试用同一个脚本化模型同时驱动两版，要求输出完全一致。
- **排版由代码算，不让模型算。** 新任务在关系图上的位置由 [`placement.ts`](src/lib/agent/placement.ts) 用和画布同一个布局函数计算，预览和落库用同一组坐标。
- **一步发完整棵树。** `create_task` 接受模型自己起的名字（`ref`），父任务、子任务和先后顺序能在一次模型调用里全部提出。
- **每一次写入都要人批准。** 写工具不碰数据库，只往变更集里加一条提议；聊天里出现审批卡，每条修改都能看差异，只有你勾选的才会落库（[`changeset.ts`](src/lib/agent/changeset.ts)）。
- **算术交给 app。** 子树的估时合计由 app 算好给模型看，不让模型自己加。
- **小任务用小 agent。** 估时、可行性判断、挪截止日期复用同一个循环，但只开放各自需要的工具。
- **上下文管理。** 发给模型的历史只保留用户和助手的正文；超过 28 条时，较早的部分压缩成滚动摘要；长期记忆随系统提示发送。
- **Token 成本。** 系统提示里不放逐轮变化的内容，服务商的前缀缓存就能低价命中每次请求里重复的部分。在离线基准上（200 个任务，连续两轮、每轮 4 次模型调用，[`requestSize.test.ts`](src/lib/agent/requestSize.test.ts)），按全价计费的输入 token 从约 2.7 万降到约 1.36 万。
- **评测。** [`live.eval.test.ts`](src/lib/agent/live.eval.test.ts) 向配置好的模型发真实请求，用代码检查变更集结构，并记录模型调用次数和 token（设 `LIVE_AI=1` 才运行）。在 DeepSeek 上实测：「立一个新目标」从 8 次模型调用、47,603 个输入 token 降到 4 次、约 2.3 万，改前改后所有场景都通过。

</details>

## 快速开始

目前还没有现成的安装包（已列入[路线图](#路线图)），需要从源码构建。

**需要：** [Node.js](https://nodejs.org) 22+、[Rust](https://www.rust-lang.org/tools/install)，以及你的系统对应的 [Tauri 2 依赖](https://v2.tauri.app/start/prerequisites/)。

```bash
git clone https://github.com/RuiquanQiao/CertAIn.git
cd CertAIn
npm install
npm run tauri:dev      # 以开发模式启动桌面版
```

```bash
npm test               # 单元测试（Vitest）
npm run tauri:build    # 安装包在 src-tauri/target/release/bundle/ 下
```

### 接入 AI（可选）

**用您自己的 Claude。** 如果计算机上已安装并登录 [Claude Code](https://code.claude.com/docs/en/setup)，桌面版会直接使用它：无需密钥，用量计入您的 Claude 订阅额度。可通过发送按钮旁的菜单或在设置中切换 Claude Code 与 API。

**使用 API。** 在 设置 → AI 服务 中添加一个或多个服务商（DeepSeek、Kimi、通义千问、智谱 GLM、硅基流动、OpenAI、Gemini、OpenRouter、Ollama，或任何兼容 OpenAI 的接口），再在输入框旁选择模型。密钥保存在操作系统的凭据管理器中。

从源码构建时，也可在项目根目录建 `.env.local` 预先配置一个：

```bash
# 最简单：DeepSeek（V4.1 Flash 或 V4 Pro）
VITE_DEEPSEEK_API_KEY=sk-...

# 或任何 OpenAI 兼容的服务商（要发截图就选支持图片的模型）
VITE_AI_BASE_URL=https://api.openai.com/v1
VITE_AI_API_KEY=sk-...
VITE_AI_MODEL=gpt-4o-mini   # 初始模型；其余模型可在应用内选择

# 可选：API 方式下用 Tavily 做联网搜索（也可在设置的「AI 服务」中填写；
# Claude Code 与 Claude API 自带搜索）
VITE_TAVILY_API_KEY=tvly-...
```

不配 key 时，除 AI 功能外一切照常可用。`.env.local` 已被 git 忽略，别把 key 提交上去。

## 技术栈

| 层 | 选型 |
|---|---|
| 桌面外壳 | [Tauri 2](https://tauri.app)（Rust） |
| 界面 | React 19 · TypeScript · Vite · Tailwind CSS 4 |
| 存储 | [Dexie](https://dexie.org)（IndexedDB）——本地优先 |
| Agent | [LangGraph.js](https://github.com/langchain-ai/langgraphjs) · 任何 OpenAI 兼容模型 |
| 测试 | Vitest |

## 路线图

- [x] 多视图任务库（关系图、表格、泳道、时间块、分析……）
- [x] 人工审批变更集的 agent，晚间结算与早间简报
- [x] 零配置上手：助手替你挑模块
- [ ] 在 GitHub Releases 提供安装包
- [ ] **插件 API**——社区可以做视图、agent 工具和主题，让 CertAIn 长出自己的生态
- [ ] 可选的自有设备间同步（依然没有 CertAIn 服务器）

有想法？[提个 issue](https://github.com/RuiquanQiao/CertAIn/issues)——功能需求会直接影响插件 API 的设计。

## 参与贡献

欢迎任何形式的贡献：报 bug、提想法、做视图、翻译、写代码。

1. Fork 仓库并新建分支：`git checkout -b feat/my-idea`
2. 改完后跑 `npm test` 和 `npm run typecheck`
3. 提 Pull Request，写清楚**改了什么**、**为什么改**

比小修小补更大的改动，请先开 issue 商量好方向。

## 可选的游戏化

设置 →「游戏化」可以打开一层英雄联盟风格的玩法：计时器上的对局时钟和 K/D/A 计数，以及分析里的排位阶梯（每次专注由你自己判胜负）。默认关闭。

## 许可证

[MIT](LICENSE) © 2026 Ruiquan Qiao

游戏化里的段位徽章和对局图标是英雄联盟美术素材的简化描摹，依据 Riot Games 的「Legal Jibber Jabber」政策使用，**不在** MIT 许可证范围内，详见 [NOTICE](NOTICE)。CertAIn 未获 Riot Games 认可或背书。

<div align="center"><br/><sub>截图里用的是虚构的演示数据。如果 CertAIn 帮你做完了一件大事，点个 ⭐ 能让更多人找到它。</sub></div>
