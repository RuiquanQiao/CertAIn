import type { Tags } from './facets';

/** What sort of thing a story in the brief is, so that it can be told at a
 *  glance (docs/ai-agent.md 2.17). `news` = none of the others. */
export const KINDS = ['chance', 'risk', 'rule', 'release', 'method', 'research', 'market', 'view', 'news'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_RULES = 'chance 机会与期限；risk 故障与安全；rule 规则、条款与价格；release 新发布与版本；method 可照做的做法与经验；research 研究与数据；market 同类产品、用户与市场；view 观点与访谈；news 以上都不是';
export const readKind = (v: unknown): Kind | undefined => KINDS.find((k) => k === v);
/** For what nobody has sorted: by what its source usually brings. */
export const kindBySource = (tags: Tags | undefined): Kind =>
  tags?.form === 'release' ? 'release' : tags?.form === 'paper' ? 'research' : tags?.form === 'talk' || tags?.form === 'thread' ? 'view' : 'news';
