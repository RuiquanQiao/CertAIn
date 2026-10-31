import { describe, expect, it } from 'vitest';
import { sessionStartFromBlocks, SESSION_GAP_MS } from './useActiveTimer';
import type { TimeBlock } from '@/types/domain';

// Reconstructing the continuous desk-session start after a reload (session-mode
// timer). A task SWITCH leaves a sub-second gap between one block ending and the
// next starting; a deliberate Stop → later Start leaves a real gap. The walk-back
// stitches the former into one session and treats the latter as a boundary.

let seq = 0;
function blk(startedAt: number, endedAt: number | undefined): TimeBlock {
  return {
    id: `b${seq++}`,
    taskId: `t${seq}`,
    startedAt,
    endedAt,
    source: 'manual',
    createdAt: startedAt,
  };
}

const T = 1_000_000_000_000; // arbitrary base epoch

describe('sessionStartFromBlocks', () => {
  it('a lone open block starts its own session', () => {
    expect(sessionStartFromBlocks([], T)).toBe(T);
  });

  it('stitches seamless task switches (small gaps) into one session', () => {
    // T0..T10 → switch → T10..T25 → switch → open block from T25.
    const blocks = [blk(T, T + 10), blk(T + 10, T + 25)];
    expect(sessionStartFromBlocks(blocks, T + 25)).toBe(T);
  });

  it('stops at a deliberate Stop → later Start boundary', () => {
    // A closed run ending at T+20, then a genuine gap, then the open block.
    const anchor = T + 20 + SESSION_GAP_MS + 5_000; // well past the threshold
    const blocks = [blk(T, T + 10), blk(T + 10, T + 20)];
    // The open block does NOT chain to the earlier run — session = anchor only.
    expect(sessionStartFromBlocks(blocks, anchor)).toBe(anchor);
  });

  it('keeps a sub-threshold switch gap contiguous', () => {
    const gap = SESSION_GAP_MS - 500;
    const blocks = [blk(T, T + 10)];
    expect(sessionStartFromBlocks(blocks, T + 10 + gap)).toBe(T);
  });

  it('walks back across many laps regardless of input order', () => {
    // Three back-to-back laps, shuffled, leading into the open block at T+30.
    const blocks = [blk(T + 20, T + 30), blk(T, T + 10), blk(T + 10, T + 20)];
    expect(sessionStartFromBlocks(blocks, T + 30)).toBe(T);
  });

  it('ignores blocks that belong to an earlier, already-closed session', () => {
    // Old session (T..T+10), long gap, then current session (2 laps) into open.
    const cur = T + 100_000;
    const blocks = [
      blk(T, T + 10), // old, unrelated
      blk(cur, cur + 10),
      blk(cur + 10, cur + 20),
    ];
    expect(sessionStartFromBlocks(blocks, cur + 20)).toBe(cur);
  });
});
