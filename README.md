<div align="center">

<img src="design/logo/certain-app-icon.svg" width="112" alt="CertAIn logo" />

# CertAIn

**Turn a big, scary goal into a plan you can see — and trust.**

A local-first desktop planner with an AI agent that breaks goals down, estimates every piece and re-plans with you.<br/>
Nothing to set up, nothing to learn: open it, say what is on your mind, and start.

<p>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-b07924?style=flat-square" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-555?style=flat-square" />
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="LangGraph.js" src="https://img.shields.io/badge/agent-LangGraph.js-1C3C3C?style=flat-square" />
  <img alt="Local-first" src="https://img.shields.io/badge/data-local--first-2ea44f?style=flat-square" />
</p>

**[Website](https://ruiquanqiao.github.io/CertAIn/)** · **English** · [中文](README.zh-CN.md)

[Why](#why-certain) · [How it works](#certainty-one-step-at-a-time) · [vs. Notion](#certain-vs-notion-style-workspaces) · [Features](#features) · [The agent](#how-the-agent-works) · [Getting started](#getting-started) · [Roadmap](#roadmap)

<br/>

<img src=".github/assets/graph.png" alt="Graph view: the goal 'Launch my portfolio site' holds five subtasks; dashed arrows show which must finish before which, and every box shows actual / estimated time" width="88%" />

<sub>A goal and its subtasks on the graph. Dashed arrows mean "must finish before"; each box shows <i>actual / estimated</i> time; green = done.</sub>

</div>

---

## Why CertAIn

Anxiety about a big goal usually comes from three things you don't know:

1. **How long will it take?**
2. **What else does it need?**
3. **When will it actually be done?**

CertAIn answers all three in one place. Every goal becomes a task tree you can see and edit directly, every piece carries an estimate, the built-in timer records where the hours really went, and an AI agent plans, estimates and re-plans *with* you — every change it proposes waits for your approval.

### Certainty, one step at a time

The only thing you know for sure at the start is what you want. CertAIn hands you the rest in order, and each step swaps one specific worry for one specific fact:

| Step | The worry it removes | What you know afterwards |
|---|---|---|
| **1. Break it down** | A vague big thing with no first step | Every task the goal needs, and which must come first |
| **2. Estimate** | Not starting because you can't tell how big it is | A time on every task, adjusted by how long your past tasks really took |
| **3. Place it** | A goal with no end in sight | A date on the timeline, checked against the hours left; you're told at once if it can't hold |
| **4. Settle the day** | A full day, and no clear idea of what got done | Which of today's tasks are finished. All of them? Then the day is done |
| **5. Re-plan** | Changing every later deadline by hand after one slips | Every dependent date moved for you, in one approval |

Then it loops back to step 3. Each day's real hours feed the next estimate, so the longer you use CertAIn, the more its dates can be trusted, and Analytics shows that accuracy improving month by month. A later date is treated as a better forecast, not a failure.

<table>
  <tr>
    <td width="52%" valign="middle">
      <h3>Nothing to learn</h3>
      <p>You meet the assistant first. Tell it whatever is weighing on you, or what you would like to do, in any order. It sorts it out and finds one small thing you can start on today.</p>
      <p>No templates to browse, no databases to design, no tutorial. The other features stay hidden until you want one, or until something you say calls for it and you agree.</p>
    </td>
    <td width="48%"><img src=".github/assets/onboarding.png" alt="First launch: the assistant’s portrait with what it says, and a conversation headed 'Whatever is on your mind, write it here' with the three steps of using the app" /></td>
  </tr>
</table>

## CertAIn vs. Notion-style workspaces

Notion and its peers are brilliant blank canvases — for people who enjoy building their own system. Most people just want the plan. CertAIn takes the opposite approach: **the system is already built, and the assistant assembles the parts that fit you.**

| | Notion-style workspaces | Classic to-do apps | **CertAIn** |
|---|---|---|---|
| **Getting started** | A blank page: you design databases, properties, relations and templates | A list — fast, but it stays a list | **Open and write.** The basics are ready; the assistant adds a feature when you need one |
| **Fits you** | As well as you can build it | The same app for everyone | **Near-bespoke out of the box:** every feature switchable, five visual styles, themes, fonts, colour rules and columns adjustable |
| **"How long will it take?"** | Only if you write the formulas | Rarely | **Built in:** an estimate on every task, rolled up the tree, with actual time from the timer next to it |
| **"Will I make the deadline?"** | You work it out | A reminder when it's due | **The agent checks** and proposes moving the deadline when it can't land |
| **AI** | Writes and summarises text | — | **Edits your plan** (break down, estimate, re-plan) — only after you approve each change |
| **Where your data lives** | The vendor's cloud | Usually the vendor's cloud | **Your machine only**, no account needed |

<table>
  <tr>
    <td width="40%"><img src=".github/assets/settings.png" alt="Settings: a searchable list of features, each with a one-line description and a switch" /></td>
    <td width="60%" valign="middle">
      <h3>Yours to reshape — without building anything</h3>
      <p>Every feature can be switched on or off, and one that is off appears in no menu; its data is kept. The conversation has a page of its own, docks left or right, or floats. Columns, colour rules and tab order are all adjustable.</p>
      <p>Changed your mind about what you need? <b>Ask the assistant for a suggestion.</b> It changes nothing until you agree.</p>
    </td>
  </tr>
</table>

<img src=".github/assets/looks.png" alt="The same table in the styles CertAIn, Pi, Notion, Linear and Things, light and dark" width="100%" />

<p align="center"><sub>One library, five styles, light or dark: CertAIn, Pi, Notion, Linear (dark), Things, Pi (dark). Inspired by those products, not affiliated with them.</sub></p>

## Features

### One task library, many views

Every view looks at the same tasks from a different angle.

| View | What it answers |
|---|---|
| ☀️ **Today** | The day already laid out across your goals, the six days after it, and when each goal will be done at that pace. Drag work to another day and the rest makes room |
| ✅ **Checklist** | What to tick off — big things with their small things nested, in the order to do them |
| 🕸️ **Graph** | What contains what, and which must come before which, laid out on a time axis |
| 📋 **Table** | Every task with estimate, actual time, deadline and status; tree rows that fold |
| 🎯 **Goal lanes** | When each larger goal lands, and how far along it is |
| 🗂️ **Board** | To-do, in progress, on hold, done |
| 📅 **Calendar** | Deadlines by day |
| ⏱️ **Time blocks** | Where the hours actually went, recorded by the built-in timer |
| 🏫 **Schedule** | A class timetable with notes pinned to its time slots |
| 📚 **Stack** | The tasks for the next few days: the work and the days left |
| 📈 **Analytics** | Pace, time per goal and type, estimate accuracy, AI token usage, daily reviews |
| 📓 **Diary** | Encrypt single entries or all of it, and unlock with Windows Hello; the AI makes a chronicle of it and names the problems that keep coming back |

### Today and where it leads, and an assistant that stands by

<img src=".github/assets/blueprint.png" alt="The Today page: today's tasks with timers, the coming days, and for each goal a bar from its start to the day it is likely to be done" width="100%" />

While the app is open, the assistant keeps watch. What it finds waits on Today and on its own page until you look; only what cannot wait goes into the conversation. Nothing pops up, nothing nags, and no tasks are added behind your back. There is one conversation, not a list of chats: it is one assistant, with a name and a face, that goes on where you left off.

- **It keeps its own notebook**: what it promised to ask about later, it does ask. Notes about a task show with that task, and any note can become one.

- **Where the goals are heading**: when each goal is likely to be done at the pace you really work, how far that is from its date, and day by day what moved it. Earlier forecasts stay drawn under each bar; a plan that moves is never a notification.
- **Adjusted without asking**: when work runs over or cannot meet a date you set yourself, the assistant changes the estimate or the date, says why, and lets you put it back. It asks only when it cannot tell. The first estimate stays visible.
- **A daily brief**: as long as the day deserves. A quiet day gets a sentence; a big one gets an article, so that you need not open the original. The assistant has aims and a work log of its own, and decides each day what to look into. It draws on sources the assistant sets up by itself from your goals and tasks: official announcements, change logs, blogs, releases. They are checked every three hours without any AI, and only what is new is judged. Once a week it also searches, for what speaks against a goal too. Add sources yourself, or import an OPML list.
- **Mission deadlines are yours alone.** The AI cannot move them unless you say so.

#### Table — estimates and actual time roll up the tree

<img src=".github/assets/table.png" alt="Table view: each goal row sums its subtasks' estimated and actual time (marked with a sigma); subtasks show type, deadline and status" width="100%" />

#### Goal lanes — every larger goal on one timeline

<img src=".github/assets/goal-lanes.png" alt="Goal lanes: three goal bars on a calendar strip, each showing percent done, days left and hours done of hours estimated" width="100%" />
<img src=".github/assets/pace-cards.png" alt="Today's pace cards: time invested today, and per goal a progress bar, hours done of hours estimated, days left and today's gain" width="100%" />

#### Time blocks — the week as it really went

<img src=".github/assets/time-blocks.png" alt="Time blocks: a Monday-to-Saturday calendar of recorded work sessions, coloured by goal, with daily totals under each date" width="100%" />

### An AI agent that asks before it acts

- **Breaks a goal down** into a parent task with ordered subtasks, estimates each one, and links them with "must finish before" dependencies.
- **Shows you what it built.** The review card draws the new tasks as a numbered tree; the graph previews where they will sit (dashed ghosts, spaced the way you space your own); after you accept, one click opens your favourite view with the new tasks unfolded and highlighted.
- **Checks deadlines honestly.** It judges whether a goal can land in time, and proposes moving the deadline when it can't.
- **Runs an evening review.** It reads today's time blocks, matches them against what you say you did, and proposes estimate updates and a daily review entry.
- **Searches the web** when you ask about something outside your task library.
- **Remembers** durable facts about you in a long-term memory you can read and edit.

### Local-first, private by design

All data lives in IndexedDB inside the desktop app. What you ask goes to the AI provider *you* configure. When the assistant looks something up, its search words go to a search engine and it reads public news sources and web pages; its regular look at the news can be turned off. If you link a library to your own Git repository, it is pushed there. No account, no CertAIn server, no telemetry; errors are written to a file on your computer and never sent.

## How the agent works

<details>
<summary><b>Architecture notes</b> — LangGraph loop, human-in-the-loop change sets, token budgeting, evaluation</summary>

<br/>

- **Tool-calling loop on LangGraph.js** ([`src/lib/agent/graph.ts`](src/lib/agent/graph.ts)): a `StateGraph` with a `model` node and a `tools` node; the model picks tools, the app runs them and feeds the results back, up to 8 model calls per turn. Inside the graph everything is standard LangChain — `HumanMessage` / `AIMessage` / `ToolMessage`, tools made with `tool()`, and a `BaseChatModel` subclass wrapping the app's own provider. 16 tools in total ([`tools.ts`](src/lib/agent/tools.ts)), split into read tools and write tools. A step's tool calls run **in order** (not the concurrent `ToolNode`), because later calls refer to tasks earlier ones just proposed. The original hand-written loop is kept as `runAgentLoop` ([`loop.ts`](src/lib/agent/loop.ts)); a test drives both with the same scripted model and requires identical output.
- **Layout is computed, not generated.** Where new tasks go on the graph is worked out by [`placement.ts`](src/lib/agent/placement.ts) with the same layout function the canvas uses. The preview and the saved result use the same coordinates.
- **One step, whole tree.** `create_task` takes a name the model picks (`ref`), so a parent task, its subtasks and their order can all be proposed in one model call.
- **Human approval for every write.** Write tools never touch the database. They add a proposed change to a change set; the chat shows a review card with a diff per change, and only the changes you tick are applied ([`changeset.ts`](src/lib/agent/changeset.ts)).
- **The app does the arithmetic.** Subtree totals of estimates are computed by the app and shown to the model, never added up by the model.
- **Narrow agents for narrow jobs.** Estimating, feasibility and deadline-moving each run the same loop with only the tools that job needs.
- **Context management.** The history sent to the model keeps only user and assistant prose. Past 28 messages, older ones fold into a running summary; long-term memory rides in the system prompt.
- **Token cost.** The system prompt holds nothing that changes between turns, so the provider's prefix cache can serve the repeated part of every request at a discount. On an offline benchmark (200 tasks, two turns of four model calls each, [`requestSize.test.ts`](src/lib/agent/requestSize.test.ts)) the input tokens billed at full price dropped from about 27,000 to about 13,600.
- **Evaluation.** [`live.eval.test.ts`](src/lib/agent/live.eval.test.ts) sends real requests to the configured model and checks the structure of the proposed change set in code, logging model calls and tokens (skipped unless `LIVE_AI=1`). Measured on DeepSeek: setting up a new goal went from 8 model calls and 47,603 input tokens to 4 calls and about 23,000, with every case passing before and after.

</details>

## Getting started

There is no pre-built installer yet (it is on the [roadmap](#roadmap)), so for now you build CertAIn from source.

**Prerequisites:** [Node.js](https://nodejs.org) 22+, [Rust](https://www.rust-lang.org/tools/install) and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```bash
git clone https://github.com/RuiquanQiao/CertAIn.git
cd CertAIn
npm install
npm run tauri:dev      # run the desktop app in development mode
```

```bash
npm test               # unit tests (Vitest)
npm run tauri:build    # installer under src-tauri/target/release/bundle/
```

### Connect an AI (optional)

**Your own Claude.** If [Claude Code](https://code.claude.com/docs/en/setup) is installed and signed in on your computer, the desktop app uses it: no key needed, and usage counts toward your Claude plan. Switch between Claude Code and an API from the button beside Send, or in Settings.

**An API.** In Settings → AI service, add one or more services (DeepSeek, Kimi, Qwen, GLM, SiliconFlow, OpenAI, Gemini, OpenRouter, Ollama, or any OpenAI-compatible endpoint), then pick a model beside the message box. Keys are kept in the system credential store.

When building from source, `.env.local` in the project root can set one up in advance:

```bash
# Simplest: DeepSeek (V4.1 Flash or V4 Pro)
VITE_DEEPSEEK_API_KEY=sk-...

# Or any OpenAI-compatible provider (pick a vision model to send screenshots)
VITE_AI_BASE_URL=https://api.openai.com/v1
VITE_AI_API_KEY=sk-...
VITE_AI_MODEL=gpt-4o-mini   # the one to start with; the app lists the rest

# Optional: Tavily for web search with an API (can also be entered in Settings → AI;
# Claude Code and the Claude API search by themselves)
VITE_TAVILY_API_KEY=tvly-...
```

Without a key, everything except the AI features works. `.env.local` is git-ignored — keep your keys out of commits.

## Tech stack

| Layer | Choice |
|---|---|
| Desktop shell | [Tauri 2](https://tauri.app) (Rust) |
| UI | React 19 · TypeScript · Vite · Tailwind CSS 4 |
| Storage | [Dexie](https://dexie.org) over IndexedDB — local-first |
| Agent | [LangGraph.js](https://github.com/langchain-ai/langgraphjs) · any OpenAI-compatible model |
| Tests | Vitest |

## Roadmap

- [x] Multi-view task library (graph, table, lanes, time blocks, analytics, …)
- [x] Agent with human-approved change sets, evening review and morning brief
- [x] Ready on first launch, with features added as you need them
- [x] Visual styles: Pi, Notion, Linear, Things
- [ ] Pre-built installers on GitHub Releases
- [ ] **Plugin API** — community views, agent tools and themes, so CertAIn can grow an ecosystem
- [ ] Optional sync between your own devices (still no CertAIn server)

Have an idea? [Open an issue](https://github.com/RuiquanQiao/CertAIn/issues) — feature requests shape the plugin API.

## Contributing

The design notes behind each view, the assistant and the interface are in [`docs/`](docs/) (in Chinese). Read the matching one before changing a part.

Contributions are welcome — bug reports, ideas, views, translations and code.

1. Fork the repo and create a branch: `git checkout -b feat/my-idea`
2. Make your change and run `npm test` and `npm run typecheck`
3. Open a pull request describing **what** changed and **why**

For anything larger than a small fix, please open an issue first so we can agree on the shape.

## Optional game layer

Settings → Features → *Match and rank* turns on a League-of-Legends-style layer: a match clock and K/D/A counter on the timer, and a ranked ladder in Analytics where you mark each focus session a win or a loss. It is off by default.

## License

[MIT](LICENSE) © 2026 Ruiquan Qiao

The game layer's rank crests and match icons are simplified tracings of League of Legends artwork, used under Riot Games' "Legal Jibber Jabber" policy and **not** covered by the MIT License — see [NOTICE](NOTICE). CertAIn is not endorsed by Riot Games.

<div align="center"><br/><sub>Screenshots use made-up demo data. If CertAIn helps you finish something big, a ⭐ helps others find it.</sub></div>
