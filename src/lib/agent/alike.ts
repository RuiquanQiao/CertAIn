const pairs = (x: string) => {
  const s = x.replace(/[\s\p{P}]+/gu, '');
  return new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
};
/** How much of the shorter is in the other, by pairs of letters: 0 to 1. */
export function alike(a: string, b: string): number {
  const [p, q] = [pairs(a), pairs(b)].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>];
  return p.size ? [...p].filter((x) => q.has(x)).length / p.size : 0;
}
