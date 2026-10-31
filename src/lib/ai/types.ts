import type { BiasStats } from '@/lib/estimateStats';

export type { BiasStats };

export interface HistoryItem {
  title: string;
  estimateMin: number;
  actualMin: number;
}

export interface EstimateContext {
  task: {
    title: string;
    description?: string;
    currentEstimateMin?: number;
  };
  /** Concrete examples of recent completed tasks (newest first), small set. */
  history: HistoryItem[];
  bias: {
    /** Stats over the most recent N (e.g. 30) completed tasks. */
    recent: BiasStats;
    /** Stats over every completed task ever. */
    lifetime: BiasStats;
    /**
     * Human-readable trend line: e.g. "最近 30 个任务比过往整体明显进步…" — null
     * when there isn't enough signal to compare.
     */
    trend: string | null;
  };
}

export interface EstimateResult {
  /** Predicted duration in whole minutes. */
  minutes: number;
  /** 1–2 sentence Chinese explanation of how the AI arrived at this. */
  rationale: string;
}

export interface AIEstimator {
  /** Returns false if not configured (e.g. no API key) — UI hides AI controls. */
  isAvailable(): boolean;
  estimate(ctx: EstimateContext): Promise<EstimateResult>;
}
