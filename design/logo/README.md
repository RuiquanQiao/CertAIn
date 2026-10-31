# CertAIn logo

**三个相连的 node,组成一个 C。**(用户 2026-09-29 提出并拍板)

Graph 是 CertAIn 的精髓,所以 logo 直接用关系图自己的视觉语言:圆角矩形是任务框,连线是弯曲的先后连线(离开上一个框时是水平的,进入下一个框时是竖直的),顺序是 上 → 左 → 下。你自己连起来的这条链,就是 C。

为什么是它(背景见 `docs/CertAIn碎碎念.md` 7.11):产品定位还没定。「零学习成本、每人一个自己的 app」和「亲手上手 graph 才有确定性」两条源头互相拉扯。logo 不押注其中一条,只表达两者的交集:**确定性来自亲手看清自己的结构。** 第一轮的三个方向(补全的 C、铅垂线、不确定性之锥)都被否了,因为它们把确定性画成了「外面给你的东西」,和 7.3 / 7.11 的结论相反。所有稿子都在 `explorations/`。

## 文件

| 文件 | 用途 |
|---|---|
| `certain-symbol.svg` | 主版本(黑),256 网格,node 高 56、圆角 14,连线宽 16,已转成填充轮廓 |
| `certain-symbol-small.svg` | 小尺寸版(≤ 48 px):16 单位网格,每个间隙在 16 px 下至少 1 像素,连线 24 |
| `certain-app-icon.svg` | 应用图标主版本:琥珀色圆角方块 + 奶油色标志(70 %),`tauri icon` 用它做源图 |
| `certain-app-icon-small.svg` | 应用图标小尺寸版(80 %),用于 .ico 的 16 / 24 / 32 / 48 px |
| `build_icons.py` | 用上面两个版本重新拼 `src-tauri/icons/icon.ico` 和 `32x32.png` |

## 颜色

- **琥珀 `#b07924`**:图标底色,也就是 sepia 主题的 accent,侧栏字标 Cert**AI**n 里 "AI" 的颜色。效率类产品几乎全是蓝色或多色,琥珀色既暖又能跳出来。
- **纸色 `#f7f1e1`**:图标上的标志,取自 sepia 主题的背景色。
- 两者对比度 3.3 : 1,满足图形元素 ≥ 3 : 1 的要求。单色版用黑 `#111`,或者任意主题的 `--color-accent`。

## 换图标的流程

```powershell
npx tauri icon design/logo/certain-app-icon.svg        # 生成全套(含 Android / iOS / Windows Store)
$env:TEMP="$PWD\.cache\tmp"; $env:TMP=$env:TEMP       # 临时文件留在项目里
python design/logo/build_icons.py                      # 用小尺寸版覆盖 .ico 的小帧
npm run app:update                                     # 装到桌面版
```

图标是编译时嵌进 exe 的。2026-09-29 之前,`src-tauri/build.rs` 不盯 `icons/` 目录,只换图标时 Cargo 不会重新嵌入,装出来的还是旧图标;现在已经加了 `rerun-if-changed=icons`。验证方法:把装好的 exe 复制到一个新路径(绕开 Windows 图标缓存),再用 `System.Drawing.Icon.ExtractAssociatedIcon` 提取图标来看。

`build_icons.py` 依赖项目里的 logo-design skill(`.claude/skills/logo-design/`,已 gitignore,重装方法见 `CLAUDE.md`)。

## 已知的次要读法

有点像流程图 / 站点地图的图标。对一个本身就是任务图的产品来说,这不算坏事。商标检索没有做。
