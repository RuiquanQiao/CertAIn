import type { ChangeOp } from './changeset';

/**
 * An answer that says something was added, noted or proposed when nothing was:
 * the user reads "noted", sees no card, and it is gone. Prompts alone let some
 * through (seen 2026-12-30), so `runAgent` looks before the user does.
 */
const CLAIMS = [
  /(?:已经?|只|都|先|也|帮你|给你|替你|顺手)(?:加|记|建|放|排|存)(?:了|好|下|进)/,
  /(?:^|[。！\n])\s*(?:好[，,。]\s*)?(?:已?记下了|记住了|已经记)/,
  /我(?:这边)?(?:提议|提了|建了|加了|记了|新建了)/,
  /审批卡|点(?:一下)?同意/,
  /\b(?:I(?:'ve| have)?|I) (?:added|noted|created|proposed)\b/i,
];
export const claimsNothing = (text: string, ops: readonly ChangeOp[]): boolean => ops.length === 0 && CLAIMS.some((c) => c.test(text));

export const REDO_CLAIM =
  '（app 核对：你说已经加上、记下或提议了，但这一轮没有调用任何写工具，用户什么也看不到。现在调用对应的工具把它做出来，再写最后一条完整的正文；如果本来就不需要改动，就重写回答，不要说已经加上、记下或提议。不要提到这次核对。）';

const ON = /已经?(?:处于)?(?:在你|是开|开|启用)|开着|(?:不用|无需|不必)(?:再|另外|单独)*(?:开|加)|开启状态/;
/** A feature that is off, spoken of as if it were on: the user goes looking for
 *  something that is not there. `off`: the names of what is off. */
export function saysOn(text: string, ops: readonly ChangeOp[], off: readonly string[]): string | undefined {
  if (ops.some((o) => o.kind === 'setModules')) return undefined;
  const parts = text.split(/[。！？\n]/);
  return off.find((name) => parts.some((p) => p.includes(name) && ON.test(p)));
}
export const redoOn = (name: string): string =>
  `（app 核对：「${name}」此刻没有开启，用户看不到它。对照「功能开关」重新回答：需要它就用 propose_setup 提议，不需要就别说它开着。不要提到这次核对。）`;
