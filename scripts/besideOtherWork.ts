import { constants, setPriority } from 'node:os';

/** Tests on a developer's own computer run beside whatever they are doing: at a lower
 *  priority, which every program started from here takes over. False on GitHub. */
export function besideOtherWork(): boolean {
  if (process.env.CI) return false;
  try { setPriority(constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* only slower for others */ }
  return true;
}

/** The whole suite belongs to GitHub (.github/workflows/tests.yml). Locally a run names
 *  what it is about: a file, `-g`, or `--last-failed`. */
export function namesItsTests(argv: string[]): boolean {
  return argv.some((a) => /(^|[\\/])e2e([\\/]|$)|\.e2e\b|^-g|^--(grep|last-failed|list|help|version|test-list)\b/.test(a));
}
