import type { ChangeOp } from './changeset';
import type { ToolContext } from './tools';
import { theLinked } from './linked';

/**
 * A plan made without looking at the work it is about (docs/ai-agent.md 4.5):
 * the user has let the assistant see the folders it is in, and it has not
 * looked. Seen before the user does, like the other checks in `runAgent`.
 */
const LATELY_MS = 2 * 3_600_000;
export function plansBlind(ops: readonly ChangeOp[], ctx: Pick<ToolContext, 'opened' | 'now'>): boolean {
  if (ctx.opened || ops.filter((o) => o.kind === 'createTask').length < 2) return false;
  const folders = theLinked().filter((x) => x.folder);
  return folders.length > 0 && !folders.some((x) => x.looks?.some((l) => ctx.now() - l.at < LATELY_MS));
}
export const REDO_LOOK =
  '【CertAIn 自动检查，不是用户说的话】你提议了几件任务，却没有查看用户允许你看的文件夹。提议已撤回，用户没有看到。先用 look_in_folder 查看与此有关的项目（进度或计划类文档、最近的提交），再据实重新给出完整的提议和回复；确实没有相关内容的，照原来的重新提议。不要提到这次检查。';
