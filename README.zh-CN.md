<div align="center">

<img src="design/logo/certain-app-icon.svg" width="112" alt="CertAIn logo" />

# CertAIn

**把一件让人发怵的大事，变成一张看得见、信得过的计划。**

本地优先的桌面任务规划工具，配一个帮你拆目标、给每一块估时、陪你重新排期的 AI agent。<br/>
它的任何修改都要你批准才生效；你的数据不离开你的电脑。

<p>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-b07924?style=flat-square" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-555?style=flat-square" />
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="LangGraph.js" src="https://img.shields.io/badge/agent-LangGraph.js-1C3C3C?style=flat-square" />
  <img alt="Local-first" src="https://img.shields.io/badge/data-local--first-2ea44f?style=flat-square" />
</p>

[English](README.md) · **中文**

[为什么](#为什么做-certain) · [功能](#功能) · [Agent 原理](#agent-是怎么做的) · [快速开始](#快速开始) · [路线图](#路线图) · [参与贡献](#参与贡献)

<br/>

<img src=".github/assets/graph.png" alt="关系图视图：三个目标，每个目标是一个装着子任务的框，子任务之间用「必须先完成」的箭头相连" width="100%" />

</div>

---

## 为什么做 CertAIn

面对一件大事时的焦虑，通常来自三个不知道：

1. **要做多久？**
2. **还缺哪些事？**
3. **到底什么时候能做完？**

CertAIn 在一个地方回答这三个问题：每个目标都变成一棵能看见、能直接编辑的任务树，每一块都标着估时，内置计时器记下时间实际花在了哪里，AI agent *和你一起*规划、估时、重新排期——它提出的每一处修改都等你批准。

> **不用学。** 第一次打开时，侧栏里只有 AI 助手。它先问你几句——你是谁、最近被什么事压着、以前为什么没坚持用效率软件——再从做好的模块里挑三四样给你，每一样都说清楚对你有什么用。其余的先藏起来，想用时随时打开。

## 功能

### 同一个任务库，多种视图

每个视图换一个角度看同一批任务。每个都能单独开关，也能在侧栏里拖动排序。

| 视图 | 回答什么问题 |
|---|---|
| ✅ **清单** | 今天该勾哪几件：大事下面挂着小事，按先后顺序排好 |
| 🕸️ **关系图** | 谁包含谁、谁必须先于谁完成，铺在时间轴上 |
| 📋 **表格** | 每个任务的估时、实际用时、截止日期、状态；树形行可折叠 |
| 🎯 **目标泳道** | 每个目标什么时候落地、今天推进到哪了 |
| 🗂️ **看板** | 待办、进行中、搁置、已完成 |
| 📅 **日历** | 按天看截止日期 |
| ⏱️ **时间块** | 时间实际花在了哪里，由内置计时器记录 |
| 🏫 **课表** | 课程表，笔记可以钉在具体时段上 |
| 🧗 **征程** | 长线项目：目标范围每个版本的进度 |
| 📈 **分析** | 节奏、各目标/类型的耗时、估时准确度、AI token 消耗、日记 |

<table>
  <tr>
    <td width="50%"><img src=".github/assets/table.png" alt="表格视图" /><p align="center"><b>表格</b>——估时和实际用时沿树向上汇总</p></td>
    <td width="50%"><img src=".github/assets/goal-lanes.png" alt="目标泳道视图" /><p align="center"><b>目标泳道</b>——所有目标在一条时间轴上</p></td>
  </tr>
  <tr>
    <td colspan="2"><img src=".github/assets/time-blocks.png" alt="时间块视图" /><p align="center"><b>时间块</b>——这一周真实的样子，直接来自计时器</p></td>
  </tr>
</table>

### 先问你、再动手的 AI agent

- **拆目标**：拆成「一个父任务 + 有先后顺序的子任务」，给每个子任务估时，并用「必须先完成」的依赖串起来。
- **建了什么让你看得见**：审批卡把新任务画成一棵带编号的树；关系图上能预览它们采纳后摆在哪（虚线预览，间距照你自己的习惯）；采纳后一键打开你常用的视图，新任务展开并高亮。
- **老实判断截止日期**：判断目标能不能按时完成；来不及就提议把截止日期往后挪。
- **晚间回顾**：读取今天的时间块，和你说的进展对上，提议调整估时、写一条日记。
- **联网搜索**：问到任务库以外的事时，搜索并阅读网页。
- **长期记忆**：把关于你的持久信息记下来，你可以直接查看和编辑。

### 本地优先，隐私是默认

所有数据存在桌面应用内的 IndexedDB 里。唯一会发出去的，是你发给*你自己配置的* AI 服务商的请求。不用注册账号，没有云端，没有遥测。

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

在项目根目录建 `.env.local`，任何 OpenAI 兼容的接口都可以：

```bash
# 最简单：DeepSeek（文字 + 工具调用）
VITE_DEEPSEEK_API_KEY=sk-...

# 或任何 OpenAI 兼容的服务商（要发截图就选支持图片的模型）
VITE_AI_BASE_URL=https://api.openai.com/v1
VITE_AI_API_KEY=sk-...
VITE_AI_MODEL=gpt-4o-mini

# 可选：用 Tavily 做联网搜索（不配则抓取 DuckDuckGo 的 HTML 页面）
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

<div align="center"><br/><sub>如果 CertAIn 帮你做完了一件大事，点个 ⭐ 能让更多人找到它。</sub></div>
