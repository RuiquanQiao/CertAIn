/** The editor's words, in the interface's two languages, and the app's own tooltips. */

let index = 0;
export function setLanguage(lang) { index = lang === 'en' ? 1 : 0; }

const TEXT = {
  'handle': ['块操作', 'Block actions'],
  'handle.add': ['在下方插入块', 'Insert a block below'],
  'handle.grip': ['拖动以移动，点击打开菜单', 'Drag to move, click for options'],
  'menu.turnInto': ['转换为', 'Turn into'],
  'menu.duplicate': ['创建副本', 'Duplicate'],
  'menu.delete': ['删除', 'Delete'],
  'slash': ['插入块', 'Insert block'],
  'slash.empty': ['无匹配的块类型', 'No matching block type'],
  'type.text': ['正文', 'Text'],
  'type.h1': ['标题 1', 'Heading 1'],
  'type.h2': ['标题 2', 'Heading 2'],
  'type.h3': ['标题 3', 'Heading 3'],
  'type.h4': ['标题 4', 'Heading 4'],
  'type.ul': ['无序列表', 'Bulleted list'],
  'type.ol': ['有序列表', 'Numbered list'],
  'type.todo': ['待办清单', 'To-do list'],
  'type.quote': ['引用', 'Quote'],
  'type.callout': ['标注', 'Callout'],
  'type.code': ['代码块', 'Code'],
  'type.hr': ['分隔线', 'Divider'],
  'type.toggle': ['折叠列表', 'Toggle list'],
  'type.col2': ['两列', '2 columns'],
  'type.col3': ['三列', '3 columns'],
  'type.emoji': ['表情符号', 'Emoji'],
  'type.math': ['公式', 'Block equation'],
  'type.imath': ['行内公式', 'Inline equation'],
  'toolbar': ['文字格式', 'Text formatting'],
  'mark.strong': ['加粗（Ctrl+B）', 'Bold (Ctrl+B)'],
  'mark.emphasis': ['斜体（Ctrl+I）', 'Italic (Ctrl+I)'],
  'mark.strike_through': ['删除线（Ctrl+Shift+X）', 'Strikethrough (Ctrl+Shift+X)'],
  'mark.inlineCode': ['行内代码（Ctrl+E）', 'Inline code (Ctrl+E)'],
  'mark.link': ['链接（Ctrl+K）', 'Link (Ctrl+K)'],
  'link': ['输入或粘贴链接', 'Paste or type a link'],
  'find': ['在笔记中查找', 'Find in this note'],
  'find.previous': ['上一处（Shift+Enter）', 'Previous match (Shift+Enter)'],
  'find.next': ['下一处（Enter）', 'Next match (Enter)'],
  'find.close': ['关闭（Esc）', 'Close (Esc)'],
  'find.with': ['替换为', 'Replace with'],
  'find.one': ['替换', 'Replace'],
  'find.all': ['全部替换', 'Replace all'],
  'find.done': ['已替换 {n} 处', '{n} replaced'],
  'find.none': ['无结果', 'No results'],
  'code.plain': ['纯文本', 'Plain text'],
  'code.search': ['搜索语言', 'Search languages'],
  'code.use': ['使用“{q}”', 'Use “{q}”'],
  'math.empty': ['空公式，点击编辑', 'Empty equation, click to edit'],
  'math.emptyInline': ['空公式', 'Empty equation'],
  'math.block': ['TeX，例如 a^2 + b^2 = c^2', 'TeX, e.g. a^2 + b^2 = c^2'],
  'math.inline': ['TeX，例如 E=mc^2', 'TeX, e.g. E=mc^2'],
  'math.blockKeys': ['Ctrl+Enter 保存，Esc 取消', 'Ctrl+Enter to save, Esc to cancel'],
  'math.inlineKeys': ['Enter 保存，Esc 取消', 'Enter to save, Esc to cancel'],
  'toggle': ['折叠列表', 'Toggle'],
  'toggle.open': ['展开', 'Expand'],
  'toggle.close': ['收起', 'Collapse'],
  'media.failed': ['无法打开 {url}', 'Cannot open {url}'],
  'line': ['输入文字，或按“/”选择块类型', 'Write, or press “/” for block types'],
};

export function text(key, params) {
  let s = TEXT[key]?.[index] ?? key;
  for (const [k, v] of Object.entries(params ?? {})) s = s.replace(`{${k}}`, () => String(v));
  return s;
}

/** Name an element and give it the app's tooltip (components/ui/tip.ts). */
export function tip(el, s) {
  el.dataset.tip = s;
  el.setAttribute('aria-label', s);
}
