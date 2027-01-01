import type { ComponentType } from 'react';
import {
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Circle,
  Clock,
  FileText,
  Hash,
  Hourglass,
  Play,
  Tag,
  Type,
} from 'lucide-react';

/**
 * Single source of truth for the task field schema. Both the table view
 * (column headers) and the detail panel (field labels) MUST read from
 * here — never hard-code a label.
 *
 * This is the contract: every key listed here is a piece of data the user
 * can see in both surfaces. Renaming a label here propagates to both views.
 * Adding a new key requires updating both views' renderers, but they
 * naturally use the same wording without effort.
 */

export type FieldKey =
  | 'title'
  | 'estimate'
  | 'actual'
  | 'deadline'
  | 'status'
  | 'type'
  | 'parent'
  | 'subItems'
  | 'predecessor'
  | 'successor'
  | 'description'
  | 'createdAt'
  | 'planStart'
  | 'startedAt'
  | 'completedAt'
  | 'history';

export interface FieldDef {
  key: FieldKey;
  /** i18n dictionary key — resolved at render time via `useT()`. */
  labelKey: string;
  /** Icon used in table column headers; detail panel may show or omit. */
  icon: ComponentType<{ size?: number }>;
  /**
   * Where this field appears.
   *  - 'both'  : table column AND detail panel
   *  - 'panel' : detail panel only (e.g. long-form description, history)
   */
  surface: 'both' | 'panel';
}

export const TASK_FIELDS: Record<FieldKey, FieldDef> = {
  title: { key: 'title', labelKey: 'field.title', icon: Type, surface: 'both' },
  estimate: { key: 'estimate', labelKey: 'field.estimate', icon: Hash, surface: 'both' },
  actual: { key: 'actual', labelKey: 'field.actual', icon: Hourglass, surface: 'both' },
  deadline: { key: 'deadline', labelKey: 'field.deadline', icon: CalendarClock, surface: 'both' },
  status: { key: 'status', labelKey: 'field.status', icon: Circle, surface: 'both' },
  type: { key: 'type', labelKey: 'field.type', icon: Tag, surface: 'both' },
  parent: { key: 'parent', labelKey: 'field.parent', icon: ArrowUpRight, surface: 'both' },
  subItems: { key: 'subItems', labelKey: 'field.subItems', icon: ArrowUpRight, surface: 'both' },
  predecessor: { key: 'predecessor', labelKey: 'field.predecessor', icon: ArrowUpRight, surface: 'both' },
  successor: { key: 'successor', labelKey: 'field.successor', icon: ArrowUpRight, surface: 'both' },
  description: { key: 'description', labelKey: 'field.description', icon: FileText, surface: 'panel' },
  createdAt: { key: 'createdAt', labelKey: 'field.createdAt', icon: Clock, surface: 'panel' },
  planStart: { key: 'planStart', labelKey: 'field.planStart', icon: CalendarClock, surface: 'panel' },
  startedAt: { key: 'startedAt', labelKey: 'field.startedAt', icon: Play, surface: 'panel' },
  completedAt: { key: 'completedAt', labelKey: 'field.completedAt', icon: CheckCircle2, surface: 'panel' },
  history: { key: 'history', labelKey: 'field.history', icon: Clock, surface: 'panel' },
};

/** The ordered list of keys that appear in the table (as columns). */
export const TABLE_FIELD_ORDER: FieldKey[] = [
  'title',
  'type',
  'estimate',
  'actual',
  'deadline',
  'status',
  'parent',
  'subItems',
  'predecessor',
  'successor',
];

/** Convenience accessor — saves the import noise in views. */
export const F = TASK_FIELDS;
