/** How to get to every page of spec.ts, in an order that is quick to go through. */
import type { Page } from '@playwright/test';
import type { PageId } from '../../src/lib/flow/spec';

export const VIEWS = ['today', 'graph', 'table', 'analytics', 'diary', 'checklist', 'kanban', 'calendar', 'stack', 'swimlane', 'timeline', 'timeBlocks', 'schedule'] as const satisfies readonly PageId[];
const tab = (name: string) => async (page: Page) => {
  if (!(await page.locator('[data-assistant-tab]').count())) await page.locator('[data-chat-toggle]').click();
  await page.locator(`[data-assistant-tab="${name}"]`).click();
};
const open = (v: string) => (page: Page) => page.locator(`nav[data-views] [data-view="${v}"]`).click();
const checklist = async (page: Page) => {
  await open('checklist')(page);
  const shut = page.locator('main [data-task-id] [aria-expanded=false]').filter({ visible: true });
  await page.locator('main [data-task-id] [aria-expanded]').filter({ visible: true }).first().waitFor();
  while (await shut.count()) await shut.first().click();
};
const detail = (title: RegExp) => async (page: Page) => {
  await checklist(page);
  await page.getByText(title).filter({ visible: true }).first().click();
  await page.locator('[data-task-detail]').waitFor();
  // The notes come in a moment later than the rest.
  await page.locator('[data-task-detail] .ProseMirror, [data-task-detail] [contenteditable]').first().waitFor();
};
const menu = (page: Page) => page.locator('[data-task-detail] [data-detail-menu]').click();
const contents = async (page: Page) => {
  await tab('talk')(page);
  if (!(await page.locator('[data-open-matters]').count())) await page.locator('[data-outline-button]').click();
  await page.locator('[data-open-matters]').click();
  await page.locator('[data-heard-items]').first().click();
};
/** A page may have several states; what any of them tells, the page tells. */
export const WAYS: Partial<Record<PageId, ((page: Page) => Promise<void>)[]>> = {
  ...Object.fromEntries(VIEWS.map((v) => [v, [open(v)]])),
  graph: [async (page) => { await open('graph')(page); await page.locator('[data-graph-node]').first().waitFor(); }],
  checklist: [checklist],
  detail: [detail(/^谈(妥|拢)供货$/), menu, detail(/^选定铺面$/), detail(/^开出第一家花店$/)],
  talk: [tab('talk')],
  brief: [tab('brief')],
  notes: [tab('notes')],
  you: [tab('you')],
  ways: [tab('ways')],
  sources: [tab('sources')],
  contents: [contents],
};
/** What belongs to the page, and not to what stands around it. */
export const PART: Partial<Record<PageId, string>> = {
  talk: '[data-chat]', contents: '[data-heard]', detail: '[data-task-detail]',
  ...Object.fromEntries(['brief', 'notes', 'you', 'ways', 'sources'].map((p) => [p, '[role=tabpanel]'])),
};
