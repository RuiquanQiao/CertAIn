import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 回归防线：**课表格子里那个文本框，点了必须能打字。**
 *
 * ── 2026-09-19 真实事故 ───────────────────────────────────────────────────
 *
 * 用户原话：「点击输入框之后无法输入」。病根是打开编辑器的入口写成了**裸的**
 * `onPointerDown`：
 *
 *   pointerdown（早于 mousedown）→ 把按钮换成 `<textarea>` 并 focus 它
 *   → 原生 mousedown 的**默认动作**把焦点抢走（原来那个按钮已经不在 DOM 里了，
 *      焦点落到 BODY）
 *   → 编辑器的「失焦即保存」当场触发 → 内容为空 → 自己关掉
 *   → 用户看到的就是"框闪一下就没了，打不进字"。
 *
 * 修法是一句 `e.preventDefault()`（mousedown 的默认动作就是改焦点，取消它焦点
 * 就留给我们自己 focus 的 textarea）。这条测试钉住三件事，因为它们都**只在真鼠
 * 标点击时才暴露**——当初我用 JS 手动 `.focus()` 验证，正好把 bug 盖住了，所以
 * 这里只能用静态检查兜。
 */

const VIEW = path.resolve(__dirname, '../components/views/TaskScheduleView.tsx');

/** 把注释抹成空白，免得讲解禁令的文字自己触发禁令（和 nativeChrome.test 同招）。 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length));
}

describe('schedule note entry stays typable', () => {
  const src = stripComments(fs.readFileSync(VIEW, 'utf8'));

  it('opens the editor from mousedown, not from a bare pointerdown', () => {
    // `onPointerDown` 在这个文件里一个都不该有：它早于焦点默认动作，取消不掉。
    expect(src).not.toMatch(/onPointerDown/);
    // 两个入口（写新的一条 / 改已有的一条）都在 mousedown 里开。
    expect(src).toMatch(/onMouseDown=\{\(e\) => \{[\s\S]{0,120}setComposing\(true\)/);
    expect(src).toMatch(/onMouseDown=\{\(e\) => \{[\s\S]{0,120}setEditingId\(/);
  });

  it('every mousedown handler in the view cancels the focus default', () => {
    // 逐个 `onMouseDown={...}` 检查体内有 preventDefault()。少一个，就又有一处
    // "点了打不进字"。
    const handlers = src.match(/onMouseDown=\{[\s\S]*?\n\s*\}\}/g) ?? [];
    expect(handlers.length).toBeGreaterThanOrEqual(2);
    for (const h of handlers) {
      expect(h, `mousedown handler without preventDefault:\n${h}`).toMatch(/preventDefault\(\)/);
    }
  });

  it('drags blocks with mouse events, not HTML5 drag-and-drop (K8)', () => {
    // Tauri 在 Windows 上默认拦截 WebView 的原生拖放（文件拖入用的那套），HTML5
    // DnD 的 dragover/drop 在安装版里根本收不到——浏览器预览里能拖、装上去拖不动。
    expect(src).not.toMatch(/draggable|onDragStart|onDragOver|dataTransfer/);
    expect(src).toMatch(/data-drop-cell/);
    expect(src).toMatch(/onStartDrag\(log, e\.clientX, e\.clientY\)/);
  });

  it('Enter finishes the note, Shift+Enter breaks the line, IME Enter is left alone', () => {
    // 用户 2026-10-29：「enter 就是直接结束输入」。输入法选词时的回车是上屏，
    // 不能把半句中文存掉。
    expect(src).toMatch(
      /e\.key === 'Enter' && !e\.shiftKey && !e\.nativeEvent\.isComposing\)[\s\S]{0,80}commit\(\)/,
    );
    expect(src).not.toMatch(/e\.key === 'Enter' && \(e\.ctrlKey/);
  });

  it('the editor sits above the cell-wide entry overlay', () => {
    // 2026-10-29 事故：小时行里「再写一条」是一层 absolute inset-0 的透明按钮，
    // 没定位的编辑器画在它下面，麦克风/删除/切换按钮全被它截走。
    const editor = src.slice(src.indexOf('function NoteEditor('));
    expect(editor).toMatch(/className="relative z-10 rounded-sm border/);
  });

  it('focuses the textarea before paint, and guards the open-time blur', () => {
    // 焦点要在这一帧画出来之前就位（`useLayoutEffect`），否则又给默认动作留了
    // 插队的窗口。
    expect(src).toMatch(/useLayoutEffect\(\(\) => \{[\s\S]{0,200}\.focus\(\)/);
    // 兜底闸存在，而且是**限时**的——不限时就变成"点别处关不掉"（B1 的另一种
    // 震怒来源）。
    expect(src).toMatch(/FOCUS_THEFT_MS/);
    expect(src).toMatch(/relatedTarget === null/);
  });
});
