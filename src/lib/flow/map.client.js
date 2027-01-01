// The node graph of docs/information-flow.html. Put into the page after judge.ts
// (the same rules the tests run) and DATA (what was measured); see map.ts.
const $ = (q) => document.querySelector(q);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pct = (x) => `${Math.round(x * 100)}%`;
/** A piece as a person would say it. */
const piece = (x) => (x === '~' ? '只有位置、颜色或固定文字变化' : x.replace(/^(不再有 )?时长 (\d+) 分钟$/, (_, no, n) => `${no ?? ''}${n >= 60 ? `${Math.floor(n / 60)} 小时` : ''}${n >= 60 && n % 60 ? ' ' : ''}${n % 60 || n < 60 ? `${n % 60} 分钟` : ''}`).replace(/^(不再有 )?(日期|比例) /, '$1'));
const ICON = {
  good: '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="good-ink" aria-hidden="true"><path d="M4 9.5l3.2 3.2L14 5.8"/></svg>',
  bad: '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="bad-ink" aria-hidden="true"><path d="M9 4v6M9 13.6v.1"/></svg>',
};

let version = 0;
/** What is supposed for the moment: [what it says, the model made of it]. */
let supposed = null;
/** Nothing, a page, two pages, or a fact: {page} {page, with} {fact: index of a slot}. */
let sel = {};
let moved = {};
const view = { x: 0, y: 0, k: 1 };
const measured = () => DATA.versions[version].model;
const model = () => supposed?.model ?? measured();
const page = (id) => model().pages.find((p) => p.id === id) ?? measured().pages.find((p) => p.id === id);
const named = (id) => { const p = page(id); return `${p.name}（${p.en}）`; };
const change = (t) => (t.of ? `${t.what}（${t.of}）` : t.what);

// ── Where everything stands ───────────────────────────────────────────────
const W = { who: 140, fact: 230, sum: 230, page: 280 };
const HEAD = 41, SLOT = 27, GAP = 18, PAGE = 78;
let nodes = [], slots = [], wires = [];

function lay() {
  const m = model();
  nodes = []; slots = []; wires = [];
  const col = (x, w, list, from = 0) => { let y = from; for (const n of list) { Object.assign(n, { x, y, w, h: n.h ?? HEAD + n.slots.length * SLOT + 8 }); if (moved[n.id]) Object.assign(n, moved[n.id]); nodes.push(n); y += n.h + GAP; } return y - GAP; };
  // Facts, in the grain they were changed in.
  const groups = DATA.groups.map((g) => ({
    id: `g:${g.name}`, kind: 'fact', name: g.name, color: g.color, by: g.by,
    slots: DATA.order.filter((w) => m.told.some((t) => t.what === w)).filter((w) => g.facts.includes(m.told.find((t) => t.what === w).fact)).map((w) => ({ what: w, told: m.told.flatMap((t, i) => (t.what === w ? [i] : [])) })),
  })).filter((g) => g.slots.length);
  const half = groups.reduce((n, g) => n + g.slots.length + 3, 0) / 2;
  let n = 0;
  const [left, right] = [[], []];
  for (const g of groups) { (n < half ? left : right).push(g); n += g.slots.length + 3; }
  const X = { who: 0, a: 230, b: 540, sum: 890, page: 1230, alt: 1680 };
  const main = m.pages.filter((p) => !p.another).map((p) => ({ id: p.id, kind: 'page', p, slots: [], h: PAGE }));
  const alt = m.pages.filter((p) => p.another).map((p) => ({ id: p.id, kind: 'page', p, slots: [], h: PAGE }));
  const sums = DATA.sums.filter((s) => version === 0).map((s) => ({ id: `s:${s.what}`, kind: 'sum', s, slots: [], h: 104, on: s.on.filter((p) => m.pages.some((q) => q.id === p)) }));
  const tall = Math.max(...[left, right].map((c) => c.reduce((h, g) => h + HEAD + g.slots.length * SLOT + 8 + GAP, -GAP)), main.length * (PAGE + GAP));
  const mid = (list, h) => Math.max(0, (tall - list.length * (h + GAP) + GAP) / 2);
  col(X.who, W.who, ['user', 'assistant', 'app'].map((id) => ({ id: `w:${id}`, kind: 'who', who: id, slots: [], h: 78 })), tall / 2 - 135);
  col(X.a, W.fact, left); col(X.b, W.fact, right);
  col(X.sum, W.sum, sums, mid(sums, 104));
  col(X.page, W.page, main, mid(main, PAGE)); col(X.alt, W.page, alt, mid(alt, PAGE));
  for (const g of groups) { const n = nodes.find((x) => x.id === g.id); n.slots.forEach((s, i) => slots.push(Object.assign(s, { g: n, x: n.x + n.w, y: n.y + HEAD + i * SLOT + SLOT / 2 + 1 }))); }
  // Wires: of a whole group at rest, slot by slot for what is picked.
  for (const g of groups) for (const b of g.by) wires.push({ from: `w:${b}`, to: g.id, color: 'var(--c-made)', w: 1.5 });
  for (const s of sums) for (const p of s.on) wires.push({ from: s.id, to: p, color: 'var(--accent)', w: 2, sum: true });
  for (const s of sums) for (const g of groups) if (g.slots.some((x) => s.s.reads.includes(m.told[x.told[0]].fact))) wires.push({ from: g.id, to: s.id, color: 'var(--accent)', w: 1.5, sum: true });
  for (const g of groups) for (const p of m.pages) {
    const on = g.slots.filter((s) => s.told.some((i) => answers(m.told[i], p.id)));
    if (on.length) wires.push({ from: g.id, to: p.id, color: g.color, w: 1 + 4 * (on.length / g.slots.length), group: true });
  }
  X.cap = { [X.who]: ['谁写入', ''], [X.a]: ['事实', '保存下来的内容，每个插槽实际改动过'], [X.sum]: version === 0 ? ['推算', '多个页面共用，只由一处算出'] : null, [X.page]: ['主要页面', '默认显示，各回答一个问题'], [X.alt]: ['换一种看法', '默认关闭，由用户打开'] };
  return X.cap;
}

const at = (id) => nodes.find((n) => n.id === id);
const curve = (a, b) => { const d = Math.max(50, Math.abs(b.x - a.x) / 2); return `M${a.x} ${a.y}C${a.x + d} ${a.y} ${b.x - d} ${b.y} ${b.x} ${b.y}`; };
/** Between two pages of one column the wire goes round the side. */
const loop = (a, b) => (a.x === b.x ? `M${a.x + a.w} ${a.y + a.h / 2}C${a.x + a.w + 110} ${a.y + a.h / 2} ${b.x + b.w + 110} ${b.y + b.h / 2} ${b.x + b.w} ${b.y + b.h / 2}` : curve(...(a.x < b.x ? [a, b] : [b, a]).map((n, i) => ({ x: n.x + (i ? 0 : n.w), y: n.y + n.h / 2 }))));
const halfway = (a, b) => (a.x === b.x ? { x: a.x + a.w + 83, y: (a.y + b.y + (a.h + b.h) / 2) / 2 } : { x: (Math.min(a.x, b.x) + W.page + Math.max(a.x, b.x)) / 2, y: (a.y + b.y + a.h / 2 + b.h / 2) / 2 });
const out = (n) => ({ x: n.x + n.w, y: n.y + n.h / 2 }), into = (n) => ({ x: n.x, y: n.y + n.h / 2 });

// ── Drawing ───────────────────────────────────────────────────────────────
function draw() {
  const m = model(), cap = lay(), found = judge(m), ills = found.filter((f) => !f.settled);
  const ill = new Set(ills.flatMap((f) => f.pages));
  const pair = sel.with ? [sel.page, sel.with] : sel.page ? [sel.page] : [];
  const picked = sel.fact ? slots.find((s) => s.what === sel.fact) : null;
  const lit = (s) => (picked ? s === picked : pair.length ? s.told.some((i) => pair.some((p) => answers(m.told[i], p))) : true);
  const pageLit = (id) => (picked ? picked.told.some((i) => answers(m.told[i], id)) : !pair.length || pair.includes(id));
  const any = picked || pair.length;
  const sumLit = (n) => (picked ? n.s.reads.includes(m.told[picked.told[0]].fact) : n.on.some((p) => pair.includes(p)));
  let svg = '';
  const line = (d, color, w, o, dash = '') => { svg += `<path d="${d}" stroke="${color}" stroke-width="${w}" opacity="${o}"${dash && ` stroke-dasharray="${dash}"`}/>`; };
  for (const w of wires) {
    const [a, b] = [at(w.from), at(w.to)];
    if (!any) line(curve(out(a), into(b)), w.color, w.w, w.group ? 0.34 : 0.3);
    else if (w.sum && sumLit(a.kind === 'sum' ? a : b) && (a.kind !== 'sum' || pageLit(b.id))) line(curve(out(a), into(b)), w.color, 2, 0.8);
    else if (a.kind === 'who' && picked?.g === b) line(curve(out(a), into(b)), w.color, 2, 0.8);
  }
  if (any) for (const s of slots) if (lit(s)) for (const p of m.pages) if (pageLit(p.id) && s.told.some((i) => answers(m.told[i], p.id))) {
    const on = at(p.id), both = pair.length === 2 && pair.every((x) => s.told.some((i) => answers(m.told[i], x)));
    line(curve(s, into(on)), both ? 'var(--bad)' : s.g.color, both ? 2.2 : 1.8, 0.85);
  }
  if (sel.page && !sel.with) for (const g of nodes) if (g.kind === 'fact' && g.slots.some((s) => (DATA.writes[sel.page] ?? []).includes(m.told[s.told[0]].fact))) {
    const p = at(sel.page), [a, b] = [{ x: p.x, y: p.y + p.h - 12 }, { x: g.x + g.w, y: g.y + 18 }], d = (a.x - b.x) / 2;
    line(`M${a.x} ${a.y}C${a.x - d} ${a.y} ${b.x + d} ${b.y} ${b.x} ${b.y}`, 'var(--text)', 1.5, 0.55, '6 5');
  }
  let html = Object.entries(cap).map(([x, c]) => (c ? `<div class="cap" style="left:${x}px;top:-74px">${c[0]}<small>${c[1] || '&nbsp;'}</small></div>` : '')).join('');
  for (const f of ills) if (f.pages.length > 1 && f.rule !== 'late' && at(f.pages[0]) && at(f.pages[1])) {
    const [a, b] = f.pages.map(at);
    // One pair may have several things the matter: one wire, the gravest named.
    if (ills.find((g) => g.pages.length > 1 && g.pages.every((p) => f.pages.includes(p))) !== f) continue;
    if (any && !(pair.length && pair.every((p) => f.pages.includes(p)))) continue;
    line(loop(a, b), 'var(--bad)', 4, 1);
    const at2 = halfway(a, b);
    html += `<button class="tag" data-pair="${f.pages[0]},${f.pages[1]}" style="left:${at2.x}px;top:${at2.y}px">${f.rule === 'overlap' ? `重合 ${pct(f.share)}` : '数字不一致'}</button>`;
  }
  const WHO = { user: ['用户', '亲手修改'], assistant: ['助手', '代为修改'], app: ['应用', `${DATA.steps} 个自动步骤`] };
  for (const n of nodes) {
    const box = (cls, inner) => { html += `<div class="node ${cls}" data-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">${inner}</div>`; };
    const sock = (side, color, y = n.h / 2 - 5) => `<span class="sock ${side}" style="background:${color};top:${y}px"></span>`;
    if (n.kind === 'who') box(any && !(picked && picked.g.by.includes(n.who)) ? 'off' : '', `<button tabindex="-1"><b>${WHO[n.who][0]}</b></button><span class="asks">${WHO[n.who][1]}</span>${sock('r', 'var(--c-made)')}`);
    if (n.kind === 'fact') box('', `<button tabindex="-1"><span class="dot" style="background:${n.color}"></span><b>${n.name}</b></button>${n.slots.map((s) => `<button class="slot ${any && !lit(s) ? 'off' : ''} ${s === picked ? 'on' : ''}" data-fact="${esc(s.what)}">${esc(s.what)}<span class="sock r" style="background:${n.color}"></span></button>`).join('')}`);
    if (n.kind === 'sum') box(any && !sumLit(n) ? 'off' : '', `<span class="asks" style="color:var(--text);padding-top:10px">${esc(n.s.what)}</span>${n.s.reads.length ? sock('lft', 'var(--accent)') : ''}${sock('r', 'var(--accent)')}`);
    if (n.kind === 'page') box(`${n.p.another ? 'alt' : ''} ${pair.includes(n.id) ? 'pick' : ill.has(n.id) ? 'bad' : ''} ${pageLit(n.id) ? '' : 'off'}`, `<button data-page="${n.id}"><span class="count">${answered(m, n.id).length ? `${answered(m, n.id).length} 项` : '未测'}</span><b>${n.p.name}</b><span class="en">${n.p.en}</span></button><span class="asks">${esc(n.p.asks)}</span>${sock('lft', 'var(--c-made)')}`);
  }
  $('#wires').innerHTML = svg;
  $('#nodes').innerHTML = html;
  $('#key').textContent = !any ? '单击一个页面或一项事实，查看与它相连的线。拖动空白处平移，滚轮缩放，拖动标题移动节点。' : pair.length === 2 ? '红线：两页都传达；彩线：只有其中一页传达。' : pair.length ? '实线：这一页传达的事实；虚线：可在这一页修改的事实。' : '实线通向每一个传达它的页面。';
  place();
}
function place() {
  $('#world').style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`;
  $('#stage').style.backgroundSize = `${24 * view.k}px ${24 * view.k}px`;
  $('#stage').style.backgroundPosition = `${view.x}px ${view.y}px`;
}
function fit(ids) {
  const on = ids ? nodes.filter((n) => ids.includes(n.id)) : nodes, s = $('#stage').getBoundingClientRect();
  const [x0, y0, x1, y1] = [Math.min(...on.map((n) => n.x)), Math.min(...on.map((n) => n.y)) - 84, Math.max(...on.map((n) => n.x + n.w)) + 20, Math.max(...on.map((n) => n.y + n.h))];
  const top = 44, pad = 24, foot = 40;
  view.k = Math.min(1.1, (s.width - 2 * pad) / (x1 - x0), (s.height - top - foot - 2 * pad) / (y1 - y0));
  view.x = (s.width - (x1 - x0) * view.k) / 2 - x0 * view.k;
  view.y = top + (s.height - top - foot - (y1 - y0) * view.k) / 2 - y0 * view.k;
  place();
}

// ── The words beside it ───────────────────────────────────────────────────
const RULES = [
  ['overlap', '没有不必要的重合', `一页回应的改动中，有 ${pct(TOO_MUCH)} 以上另一页也回应，就应当合并。`],
  ['lost', '没有缺漏', '每项事实至少能在一个默认显示的页面看到。'],
  ['clash', '没有矛盾', '同一个量在各页数值相同，每次改动之后都再比一遍。'],
  ['late', '各页同步', '在一页修改后，已经打开的其他页面不必重新打开就随之更新。'],
];
const sentence = (f) => {
  const m = model();
  if (f.rule === 'overlap') return f.settled
    ? [named(f.pages[0]), `它回应的改动，${pct(f.share)} ${named(f.pages[1])}也回应。它是同一内容的另一种看法，默认关闭，因此不算多余。`]
    : [`${named(f.pages[0])}应并入${named(f.pages[1])}`, `${page(f.pages[0]).name}回应 ${answered(m, f.pages[0]).length} 项改动，其中 ${pct(f.share)} ${page(f.pages[1]).name}也回应。${f.told.length ? `只有它回应的是：${f.told.map((i) => change(m.told[i])).join('、')}。` : '没有一项是它独有的。'}`];
  if (f.rule === 'lost') return f.settled
    ? [`${f.told.length} 项只在默认关闭的页面上`, `${[...new Set(f.told.map((i) => change(m.told[i])))].join('、')}。它们只属于那一种看法，不影响其他页面。`]
    : [`${f.told.length} 项在默认显示的页面上都看不到`, [...new Set(f.told.map((i) => change(m.told[i])))].join('、')];
  if (f.rule === 'clash') return [`${f.value.what}：各页数值不同`, `${f.pages.map((p) => `${named(p)}显示 ${piece(f.value.pages[p])}`).join('，')}。${f.value.when ? `出现在改动「${f.value.when}」之后。` : ''}`];
  return [`${f.pages.map(named).join('、')}没有随之更新`, `在另一页上「${f.live.act}」之后，要重新打开才正确。`];
};
const find = (f) => { const [a, b] = sentence(f); const to = f.pages.length > 1 && f.rule !== 'late' ? `data-pair="${f.pages[0]},${f.pages[1]}"` : f.pages.length ? `data-page="${f.pages[0]}"` : `data-fact="${esc(model().told[f.told[0]].what)}"`; return `<button class="find ${f.settled ? 'calm' : ''}" ${to}><b>${esc(a)}</b>${esc(b)}</button>`; };
const says = (t, p) => (t.says[p] ? t.says[p].map(piece).join('，') : t.looks.includes(p) ? '只有位置、大小或颜色变化' : '没有变化');
const rows = (is, ps) => { const m = model(); return `<ul>${is.map((i) => `<li><b>${esc(change(m.told[i]))}</b><div class="said">${ps.map((p) => `<span>${page(p).name}</span><span>${esc(says(m.told[i], p))}</span>`).join('')}</div></li>`).join('')}</ul>`; };

function side() {
  const m = model(), v = DATA.versions[version];
  let h = '';
  if (sel.with) {
    const [a, b] = [sel.page, sel.with], o = overlap(m, a, b), back = overlap(m, b, a), ill = judge(m).filter((f) => !f.settled && f.pages.length > 1 && f.pages.includes(a) && f.pages.includes(b));
    h = `<h2>${page(a).name} 与 ${page(b).name}</h2><p class="dim">${page(a).name}：${esc(page(a).asks)}<br>${page(b).name}：${esc(page(b).asks)}</p>
      <p>${page(a).name}回应的改动，${page(b).name}也回应 <b>${pct(o.share)}</b>；反过来是 <b>${pct(back.share)}</b>。</p>${ill.map(find).join('')}
      <div class="acts"><button class="btn" data-merge="${a},${b}">假设把${page(a).name}并入${page(b).name}</button><button class="btn" data-page="${a}">返回${page(a).name}</button></div>
      <h3>两页都传达（${o.both.length} 项）</h3><p class="dim">改动左边这一项之后，两页各自新出现的内容。</p>${rows(o.both, [a, b])}
      <h3>只有${page(a).name}传达（${o.only.length} 项）</h3>${rows(o.only, [a])}<h3>只有${page(b).name}传达（${back.only.length} 项）</h3>${rows(back.only, [b])}`;
  } else if (sel.page) {
    const id = sel.page, p = page(id), mine = answered(m, id), others = m.pages.filter((q) => q.id !== id && answered(m, q.id).length);
    const alone = mine.filter((i) => !m.pages.some((q) => q.id !== id && answers(m.told[i], q.id)));
    const share = others.map((q) => ({ q, s: overlap(m, id, q.id).share })).sort((x, y) => y.s - x.s);
    h = `<h2>${p.name} <span class="dim">${p.en}</span></h2><p class="dim">${esc(p.asks)}</p>${p.another ? `<p>默认关闭，是${named(p.another)}的另一种看法。</p>` : ''}
      ${mine.length ? '' : `<p>${esc(DATA.unmeasured[id] ?? '这一页没有参与实测。')}</p>`}
      ${judge(m).filter((f) => !f.settled && f.pages.includes(id)).map(find).join('')}
      <div class="acts"><button class="btn" data-hide="${id}">假设没有这一页</button><button class="btn" data-none>返回总览</button></div>
      ${share.length && mine.length ? `<h3>与其他页面的重合</h3><p class="dim">这一页回应的 ${mine.length} 项改动中，对方也回应的比例。竖线为 ${pct(TOO_MUCH)}。单击查看逐项比较。</p>${share.map(({ q, s }) => `<button class="bar ${s >= TOO_MUCH && !p.another && !q.another ? 'over' : ''}" style="--w:${pct(s)};--line-at:${pct(TOO_MUCH)}" data-pair="${id},${q.id}"><span>${q.name}</span><i></i><span>${pct(s)}</span></button>`).join('')}` : ''}
      ${alone.length ? `<h3>只有它传达（${alone.length} 项）</h3>${rows(alone, [id])}` : ''}
      ${mine.length ? `<h3>它传达的全部（${mine.length} 项）</h3><p class="dim">改动这一项之后，页面上新出现的内容。</p>${rows(mine, [id])}` : ''}`;
  } else if (sel.fact) {
    const s = slots.find((x) => x.what === sel.fact), fact = DATA.facts[m.told[s.told[0]].fact];
    h = `<h2>${esc(s.what)}</h2><p class="dim">属于「${esc(fact.what)}」，由${fact.by}写入。</p><div class="acts"><button class="btn" data-none>返回总览</button></div>
      ${s.told.map((i) => { const t = m.told[i], on = m.pages.filter((p) => answers(t, p.id)); return `<h3>${esc(change(t))}</h3><p class="dim">改动它之后，${on.length ? `${on.length} 个页面的画面随之变化。` : '没有页面变化。'}</p><ul>${on.map((p) => `<li><button data-page="${p.id}"><b>${p.name}</b></button><br>${esc(says(t, p.id))}</li>`).join('')}</ul>`; }).join('')}`;
  } else {
    const found = judge(m), ills = found.filter((f) => !f.settled), calm = found.filter((f) => f.settled);
    h = `<h2>${ills.length ? `发现 ${ills.length} 处问题` : '四项检测全部通过'}</h2><p class="dim">${esc(supposed ? '以下是按假设重新判定的结果。' : v.note)}</p>
      ${ills.map(find).join('')}<h3>四项检测</h3>
      ${RULES.map(([r, name, why]) => { const n = ills.filter((f) => f.rule === r).length, not = r === 'late' && !m.live.length; return `<div class="rule">${not ? '<span></span>' : n ? ICON.bad : ICON.good}<b>${name}</b><span class="${n ? 'bad-ink' : 'dim'}">${not ? '未测' : n ? `${n} 处` : '通过'}</span><p class="dim">${why}</p></div>`; }).join('')}
      <h3>怎样得出</h3><p>在真实的应用中每次只改动一项内容，共 ${m.told.length} 次；每次改动后打开 ${m.pages.filter((p) => answered(m, p.id).length).length} 个页面，与改动前逐字比较。画面变了，这一页才算传达了它。图中通向页面的彩线都由此得出，没有一条是手工画的。</p>
      ${calm.length ? `<h3>已知并保留的重合</h3>${calm.map(find).join('')}` : ''}`;
  }
  $('#side').innerHTML = h;
  $('#side').scrollTop = 0;
  $('#versions').innerHTML = DATA.versions.map((x, i) => `<button data-version="${i}" aria-pressed="${i === version}">${x.name}</button>`).join('');
  $('#supposed').innerHTML = supposed ? `<span>假设：${esc(supposed.says)}</span><button class="btn" data-undo>取消假设</button>` : '';
}
const show = (fresh) => { if (fresh) moved = {}; draw(); side(); if (fresh) fit(); };

// ── Hands on it ───────────────────────────────────────────────────────────
const suppose = (says, m, next = {}) => { supposed = { says: supposed ? `${supposed.says}；${says}` : says, model: m }; sel = next; show(true); };
let dragged = false;
document.addEventListener('click', (e) => {
  if (dragged) { dragged = false; return; }
  const b = e.target.closest('button'), d = b?.dataset;
  if (!b) { if (e.target.closest('#stage') && !e.target.closest('.node') && (sel.page || sel.fact)) { sel = {}; show(); } return; }
  if (d.version) { version = Number(d.version); supposed = null; sel = {}; show(true); }
  else if (d.page) { sel = { page: d.page }; show(); }
  else if (d.pair) { const [page, other] = d.pair.split(','); sel = { page, with: other }; show(); }
  else if (d.fact) { sel = { fact: d.fact }; show(); }
  else if (d.hide) suppose(`没有${named(d.hide)}`, without(model(), d.hide));
  else if (d.merge) { const [a, c] = d.merge.split(','); suppose(`${named(a)}并入${named(c)}`, merged(model(), a, c)); }
  else if ('undo' in d) { supposed = null; sel = {}; show(true); }
  else if ('none' in d) { sel = {}; show(); }
  else if ('fit' in d) fit();
  else if (d.zoom) { const s = $('#stage').getBoundingClientRect(); zoom(s.width / 2, s.height / 2, Number(d.zoom)); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (sel.page || sel.fact)) { sel = {}; show(); } });
function zoom(x, y, by) { const k = Math.min(2, Math.max(0.15, view.k * by)); view.x = x - ((x - view.x) * k) / view.k; view.y = y - ((y - view.y) * k) / view.k; view.k = k; place(); }
$('#stage').addEventListener('wheel', (e) => { e.preventDefault(); const s = $('#stage').getBoundingClientRect(); zoom(e.clientX - s.left, e.clientY - s.top, Math.exp(-e.deltaY / 700)); }, { passive: false });
$('#stage').addEventListener('pointerdown', (e) => {
  if (e.button || e.target.closest('#tools, .tag')) return;
  const head = e.target.closest('.node > button:first-child') ?? e.target.closest('.node .asks');
  const n = head && at(head.closest('.node').dataset.node);
  const [x, y] = [e.clientX, e.clientY], from = n ? { x: n.x, y: n.y } : { x: view.x, y: view.y };
  dragged = false;
  const move = (v) => {
    if (!dragged && Math.hypot(v.clientX - x, v.clientY - y) < 4) return;
    dragged = true;
    if (n) { moved[n.id] = { x: from.x + (v.clientX - x) / view.k, y: from.y + (v.clientY - y) / view.k }; draw(); } else { view.x = from.x + v.clientX - x; view.y = from.y + v.clientY - y; place(); }
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); setTimeout(() => (dragged = false)); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
});
addEventListener('resize', () => fit());
show(true);
