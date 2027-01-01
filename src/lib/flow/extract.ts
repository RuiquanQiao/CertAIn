import ts from 'typescript';
import path from 'node:path';

/**
 * What the code actually does with each stored fact, read off the source
 * itself (docs/information-flow.md). Every top-level declaration is a node; an
 * edge is a reference from one to another, resolved by the type checker, so a
 * page reaches exactly what it uses and not everything in the files it imports.
 *
 * A fact is one field of a stored record (`Task.deadline`) or one key of the
 * key-value table and of the browser's own store (`certain.topics.v1`).
 */
export interface Node {
  /** `src/lib/agent/topics.ts#loadTopics`. */
  id: string;
  refs: Set<string>;
  reads: Set<string>;
  writes: Set<string>;
  /** Kept between calls: a module's own variable. */
  state: boolean;
}
export interface Extract {
  files: Map<string, string>;
  nodes: Map<string, Node>;
  /** Every key found anywhere. */
  keys: Set<string>;
  /** Every field of every stored record. */
  fields: Set<string>;
  /** Keys kept in the library's database, and those kept by the browser. */
  kept: { library: Set<string>; browser: Set<string> };
}

/** The records kept in tables (src/db/store.ts). */
export const RECORDS = ['Task', 'TaskRelation', 'TimeBlock', 'EstimateRecord', 'DelayRecord', 'JournalEntry', 'SessionResult', 'SessionKda', 'ManualGame', 'StackEvent', 'ScheduleLog', 'TokenUsageRecord'] as const;
const DOMAIN = 'src/types/domain.ts';
/** What a key looks like; flow.test.ts sees to it that there are no others. */
export const KEYED = /^(certain[.:-]|diary:|railHeal)/;

export function extract(root: string): Extract {
  const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile).config as object;
  const parsed = ts.parseJsonConfigFileContent({ ...config, include: ['src'] }, ts.sys, root);
  const program = ts.createProgram(parsed.fileNames.filter((f) => !/\.(test|testdata)\.tsx?$|\/src\/(demo|lib\/flow)\//.test(f)), parsed.options);
  const check = program.getTypeChecker();
  const rel = (f: ts.SourceFile) => path.relative(root, f.fileName).replace(/\\/g, '/');
  const ours = program.getSourceFiles().filter((f) => !f.isDeclarationFile && rel(f).startsWith('src/'));
  const nodes = new Map<string, Node>();
  const keys = new Set<string>();
  const kept = { library: new Set<string>(), browser: new Set<string>() };

  // ── The top-level declarations, and the stored fields. ──
  const owner = new Map<ts.Node, string>();
  for (const f of ours) for (const s of f.statements) {
    const add = (d: ts.Node, name: string) => {
      const id = `${rel(f)}#${name}`;
      owner.set(d, id);
      nodes.set(id, { id, refs: new Set(), reads: new Set(), writes: new Set(), state: ts.isVariableDeclaration(d) && !!(d.parent.flags & ts.NodeFlags.Let) });
    };
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) {
      if (ts.isIdentifier(d.name)) add(d, d.name.text);
      else if (ts.isObjectBindingPattern(d.name)) for (const e of d.name.elements) ts.isIdentifier(e.name) && add(e, e.name.text);
    } else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) add(s, s.name.text);
  }
  const field = new Map<ts.Symbol, string>();
  const fields = new Set<string>();
  const domain = ours.find((f) => rel(f) === DOMAIN)!;
  for (const s of domain.statements) if (ts.isInterfaceDeclaration(s) && (RECORDS as readonly string[]).includes(s.name.text)) for (const m of s.members) {
    const sym = m.name && check.getSymbolAtLocation(m.name);
    if (!sym || ts.getJSDocDeprecatedTag(m)) continue;
    const id = `${s.name.text}.${sym.name}`;
    field.set(sym, id);
    fields.add(id);
  }
  /** The declared field behind a property, through Partial, Pick and unions. */
  const fieldOf = (sym: ts.Symbol | undefined, seen = 0): string | undefined => {
    if (!sym || seen > 4) return undefined;
    const own = field.get(sym);
    if (own) return own;
    for (const d of sym.declarations ?? []) {
      const s = (d as ts.NamedDeclaration).name && check.getSymbolAtLocation((d as ts.NamedDeclaration).name!);
      if (s && s !== sym) {
        const at = fieldOf(s, seen + 1);
        if (at) return at;
      }
    }
    return undefined;
  };
  const real = (sym: ts.Symbol | undefined): ts.Symbol | undefined => (sym && sym.flags & ts.SymbolFlags.Alias ? check.getAliasedSymbol(sym) : sym);

  /** The key an argument stands for: written out, a constant, or the start of one. */
  const keyOf = (n: ts.Node | undefined, seen = 0): string[] => {
    if (!n || seen > 4) return [];
    if (ts.isStringLiteralLike(n)) return KEYED.test(n.text) ? [n.text] : [];
    if (ts.isTemplateExpression(n)) return KEYED.test(n.head.text) ? [n.head.text] : n.templateSpans.length ? keyOf(n.templateSpans[0]!.expression, seen + 1) : [];
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) return keyOf(n.left, seen + 1);
    if (ts.isConditionalExpression(n)) return [...keyOf(n.whenTrue, seen + 1), ...keyOf(n.whenFalse, seen + 1)];
    if (ts.isAsExpression(n)) return keyOf(n.expression, seen + 1);
    if (ts.isIdentifier(n)) return (real(check.getSymbolAtLocation(n))?.declarations ?? []).flatMap((d) => (ts.isVariableDeclaration(d) ? keyOf(d.initializer, seen + 1) : []));
    if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) return keyOf(n.body, seen + 1);
    if (ts.isCallExpression(n)) return [...keyOf(n.expression, seen + 1), ...n.arguments.flatMap((a) => keyOf(a, seen + 1))];
    return [];
  };
  const READS = /^(getKV|getItem|load\w*|read\w*|get\w*|use[A-Z]\w*)$/;
  const WRITES = /^(setKV|setItem|save\w*|write\w*|persist\w*|mirrorPref|use[A-Z]\w*)$/;

  // ── What each of them uses. ──
  const visit = (n: ts.Node, me: Node): void => {
    if (ts.isTypeNode(n)) return;
    if (ts.isStringLiteralLike(n) && KEYED.test(n.text)) keys.add(n.text);
    if (ts.isIdentifier(n)) {
      const parent = n.parent;
      const named = ts.isPropertyAccessExpression(parent) && parent.name === n;
      const sym = ts.isShorthandPropertyAssignment(parent) ? check.getShorthandAssignmentValueSymbol(parent) : check.getSymbolAtLocation(n);
      // `named` too: what a module imported on demand is asked for.
      for (const d of (named ? sym : real(sym))?.declarations ?? []) {
        const to = owner.get(d);
        if (to && to !== me.id) me.refs.add(to);
      }
    }
    if (ts.isCallExpression(n)) {
      const name = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : ts.isIdentifier(n.expression) ? n.expression.text : '';
      for (const k of n.arguments.flatMap((a) => keyOf(a))) {
        keys.add(k);
        if (/KV$/.test(name)) kept.library.add(k);
        if (/Item$/.test(name)) kept.browser.add(k);
        if (READS.test(name)) me.reads.add(k);
        if (WRITES.test(name)) me.writes.add(k);
      }
    }
    if (ts.isPropertyAccessExpression(n)) {
      const f = fieldOf(check.getSymbolAtLocation(n.name));
      if (f) {
        const p = n.parent;
        const set = ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        (set ? me.writes : me.reads).add(f);
      }
    }
    if (ts.isObjectBindingPattern(n)) {
      const type = check.getTypeAtLocation(n);
      for (const e of n.elements) {
        const name = e.propertyName ?? e.name;
        const prop = ts.isIdentifier(name) ? type.getProperty(name.text) : undefined;
        const f = fieldOf(prop);
        for (const d of real(prop)?.declarations ?? []) {
          const to = owner.get(d);
          if (to && to !== me.id) me.refs.add(to);
        }
        if (f) me.reads.add(f);
      }
    }
    if (ts.isObjectLiteralExpression(n)) {
      const type = check.getContextualType(n);
      const parts = type ? (type.isUnion() ? type.types : [type]) : [];
      for (const p of n.properties) if (p.name && ts.isIdentifier(p.name)) for (const t of parts) {
        const f = fieldOf(t.getProperty(p.name.text));
        if (f) me.writes.add(f);
      }
    }
    ts.forEachChild(n, (c) => visit(c, me));
  };
  for (const f of ours) for (const s of f.statements) {
    const parts: ts.Node[] = ts.isVariableStatement(s) ? [...s.declarationList.declarations] : [s];
    for (const p of parts) {
      const id = owner.get(p) ?? (ts.isVariableDeclaration(p) && ts.isObjectBindingPattern(p.name) ? owner.get(p.name.elements[0]!) : undefined);
      const me = id && nodes.get(id);
      if (me) ts.forEachChild(p, (c) => visit(c, me));
    }
  }
  // What a module keeps in hand once read counts as read wherever it is looked at.
  for (const n of [...nodes.values()]) {
    const mine = [...n.reads].filter((k) => KEYED.test(k));
    const here = (id: string) => id.split('#')[0] === n.id.split('#')[0];
    // Set by it, or by the setter it hands the value to.
    if (mine.length) for (const r of [...n.refs].filter(here).flatMap((r) => [r, ...[...nodes.get(r)!.refs].filter(here)])) if (nodes.get(r)?.state) for (const k of mine) nodes.get(r)!.reads.add(k);
  }
  return { files: new Map(ours.map((f) => [rel(f), f.text])), nodes, keys, fields, kept };
}

/** Everything reached from `from`, not going past `stop`. */
export function reach(x: Extract, from: readonly string[], stop: (id: string) => boolean = () => false): { ids: Set<string>; reads: Set<string>; writes: Set<string> } {
  const ids = new Set<string>();
  const [reads, writes] = [new Set<string>(), new Set<string>()];
  const todo = [...from];
  while (todo.length) {
    const id = todo.pop()!;
    const n = x.nodes.get(id);
    if (!n || ids.has(id)) continue;
    ids.add(id);
    for (const r of n.reads) reads.add(r);
    for (const w of n.writes) writes.add(w);
    for (const r of n.refs) if (!stop(r)) todo.push(r);
  }
  return { ids, reads, writes };
}
