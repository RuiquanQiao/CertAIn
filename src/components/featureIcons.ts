import {
  Activity, BarChart3, BellRing, BookOpen, Calendar, CalendarCheck, CalendarClock, Columns3, Gauge, GanttChart, GitBranch, Layers,
  LayoutList, ListChecks, NotebookPen, MessageSquareText, Scale, Swords, TableProperties, Target, Timer, type LucideIcon,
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
  desk: BellRing,
  agent: MessageSquareText,
  timer: Timer,
  estimate: Scale,
  pace: Activity,
  journal: BookOpen,
  game: Swords,
  usage: Gauge,
};
