import {
  Activity, BarChart3, BookOpen, Calendar, CalendarCheck, CalendarClock, Columns3, GanttChart, Gavel, GitBranch, Layers,
  LayoutList, ListChecks, Map, NotebookPen, MessageSquareText, Scale, Swords, TableProperties, Target, Timer, type LucideIcon,
} from 'lucide-react';
import type { FeatureKey } from '@/lib/modules';

/** One icon per feature, the same on its tab and in Settings. */
export const FEATURE_ICONS: Record<FeatureKey, LucideIcon> = {
  today: CalendarCheck,
  checklist: ListChecks,
  table: LayoutList,
  calendar: Calendar,
  kanban: Columns3,
  graph: GitBranch,
  stack: Layers,
  swimlane: Target,
  timeline: GanttChart,
  timeBlocks: CalendarClock,
  schedule: TableProperties,
  diary: NotebookPen,
  analytics: BarChart3,
  desk: Map,
  agent: MessageSquareText,
  timer: Timer,
  estimate: Scale,
  pace: Activity,
  journal: BookOpen,
  preside: Gavel,
  game: Swords,
};
