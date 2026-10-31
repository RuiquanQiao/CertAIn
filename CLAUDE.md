# CertAIn — 项目级规矩

Tauri 2 + React + Vite + Dexie(IndexedDB)桌面应用。各视图 / Agent / UI 的设计法则在 `docs/`,改对应部分前先读。

## 改完代码 → 自动更新用户的桌面版(用户 2026-09-28 已长期授权)

用户日常用的是**安装版**(桌面图标 `CertAIn`,装在 `%LOCALAPPDATA%\CertAIn\app.exe`),不是 `npm run tauri:dev`,也不是浏览器预览。安装版是打包时的快照,不会自己更新。

- **每次改完代码、测试/类型检查通过后,不用问,直接跑 `npm run app:update`**(`scripts/update-app.ps1`):打包 → 优雅关闭正在运行的 App → 把数据库备份到 `.backups/<时间戳>/` 并校验哈希 → 静默安装 → 原来开着就重新打开。任何一步失败都会中止,已安装的版本不受影响。
- 这条授权覆盖脚本的写入位置:`%LOCALAPPDATA%\CertAIn\`(程序本体)和项目内的 `.backups/`(已 gitignore)。**其他工作目录外的写入仍然要先在对话里问。**
- **例外,必须先停下来跟用户说清楚、等他说"好":**
  - 改了 `src/db/dexie-store.ts` 的 schema(新增 `this.version(n)` / upgrade 函数),因为装上去就会迁移他的真实数据;
  - 任何会改变 WebView origin 的改动(见下一节)。
- 更新失败就如实报告,别留下装了一半的状态。

## 桌面版 = 用户的真实数据;origin 就是数据库

- WebView2 的 IndexedDB 按**完整 origin** 分库,所在目录由 `identifier`(`ai.certain.app`)决定:`%LOCALAPPDATA%\ai.certain.app\EBWebView\Default\IndexedDB\<origin>.indexeddb.leveldb`。
  - 安装版:`http://tauri.localhost` → `http_tauri.localhost_0...` ← **真实数据**(2026-09-25 从开发库迁过来,逐条校验一致)
  - `tauri:dev`:`http://localhost:5173` → `http_localhost_5173...` ← 停在 2026-09-24 的旧副本,只当测试数据用
  - 浏览器预览 / 其他端口 = 各自又是另一个空库
- **绝不能**不经数据迁移就改变安装版的 origin:不许改 `identifier`、不许设 `app.windows[].useHttpsScheme`、不许让正式版改走 localhost。改开发端口也一样会换库。
- **把文件夹改名 / 复制过去不算迁移**:LevelDB 的 key 里嵌着 origin 字符串,改名后的副本打开是空库。要迁移就走应用层(读原 origin 的 IndexedDB → 写入目标 origin → 逐表比对)。上一次的做法和脚本在 `E:\Forge\CertAIn-backup\2026-09-25\migrate.mjs`。
- 动任何真实数据之前:先确认 `app.exe` 和带 `ai.certain.app` 的 `msedgewebview2.exe` 已全部退出,先备份,**方案讲清楚、用户说"好"再动手**。原数据只准复制,不准移动或删除。

## 项目内 skill

- `.claude/skills/logo-design/`:[kaankiziltug/logo-design-skill](https://github.com/kaankiziltug/logo-design-skill)(MIT,commit `7851149`,2026-09-29 装入),用于设计 CertAIn 自己的 logo / 应用图标。**整个 skill 文件夹都已被 gitignore**(这是第三方的东西,里面的 1400 个 logo 参考库还是别人的商标,只供参考);新 clone 下来的仓库里没有它,需要时从上游重新装:`git clone --depth 1` 到 `.cache/`,再把 `skills/logo-design` 复制到 `.claude/skills/`。
- **跑它的 Python 脚本之前,先把 `TEMP`/`TMP` 指到项目的 `.cache/tmp`**(`$env:TEMP="$PWD\.cache\tmp"; $env:TMP=$env:TEMP`)。它们用 `tempfile` 建临时目录,`render_png.py` 还会在里面放一个 Chrome 临时 profile;不这样设置就会写到项目外的 `AppData\Local\Temp`。本机可用的渲染后端是 `chrome`,Python 用 `python`(3.13)。
- **CertAIn 的 logo 已定稿**(2026-09-29,三个相连的 node 组成 C,琥珀 `#b07924`):源文件、设计理由和换图标的流程都在 `design/logo/README.md`。**不要只跑 `npx tauri icon`**:它会把 .ico 的小尺寸也换成主版本缩小后的样子,之后必须再跑 `python design/logo/build_icons.py`,把 16–48 px 换回小尺寸版。

## 性能 / 交互测试只在测试副本上做(2026-10-22 用户定)

- **绝不在装机版(用户真实数据)上跑任何自动化测试**,哪怕拦了写库也不行——app 自己的逻辑(如进 graph 时的结算)照样会写库。
- 测试副本在 `.cache/bench-app/`:同一份前端用另一个 identifier `ai.certain.bench` 打包(`rebuild.sh`),WebView 数据目录在项目里(`webview-data/`),调试端口 9444;`launch.ps1 old|new` 切新旧包,`ab.sh` 交替对比。脚本拒绝连 9222(装机版)。
- 数据来自用户同意的一次**只读导出**(`real-export.json`,一个 readonly 事务);每轮测前 `import.mjs` 重新导入到副本。要更新这份导出,先问用户。细节见 `docs/relation-graph.md` P4 第六轮。

## 已知环境问题

- **Claude 桌面端是 MSIX 打包应用,从它里面启动的进程会继承文件虚拟化**:在 `AppData` 下*新建*的文件夹会被悄悄放进 `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Local\`,而不是真实的 `AppData`。2026-09-25 的第一次安装就是这样被装进了 Claude 的私有目录。所以 `scripts/update-app.ps1` 用 WMI(`Win32_Process.Create`)来启动安装程序和 App,这样起来的进程在沙箱外面。**任何要往 `AppData` 写文件或启动 CertAIn 的操作都走这条路,不要用 `Start-Process`。** 另外,从沙箱里看到的 `AppData` 是真实目录和私有目录叠在一起的结果;要判断东西实际在哪,去看进程的 `ExecutablePath`,或者直接 `Test-Path` 那个 `Packages\Claude_*` 路径。
- Windows 会周期性地把一段 TCP 端口划为保留区间(Hyper-V / WSL / VPN 重启时重算),5173/5174 有时会落在里面,`tauri:dev` 就会报 `listen EACCES`(不是端口被占)。这不影响安装版。
