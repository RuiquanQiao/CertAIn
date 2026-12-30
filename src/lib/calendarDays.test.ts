// Pin a zone with DST, before any Date is built: the bug only exists where a
// day can be 23 or 25 hours long. Node re-reads TZ when it changes.
process.env.TZ = 'Australia/Sydney';

import { describe, expect, it } from 'vitest';
import { startOfDay as dayStart } from './blueprint';
import { addDays, addWeeks, startOfDay, startOfWeek, subDays, subWeeks } from 'date-fns';
import {
  atLocalMinute,
  dayIndexIn,
  daySlices,
  fromDayKey,
  localDateString,
  localMinuteOfDay,
  toDayKey,
  weeksBetween,
} from './calendarDays';
import { rowWindowMs } from './schedule';
import { dayPartSpans } from './dayParts';

/** Run `fn` with the machine "flown" to `zone`, then fly back. */
function inZone<T>(zone: string, fn: () => T): T {
  const prev = process.env.TZ;
  process.env.TZ = zone;
  try {
    return fn();
  } finally {
    process.env.TZ = prev;
  }
}

const DAY_MS = 86_400_000;
const H = 3_600_000;

// Sydney: spring forward Sun 2026-10-04 02:00, fall back Sun 2026-04-05 03:00.
const MON_AFTER_SPRING = new Date(2026, 9, 5, 1, 27).getTime(); // the morning it broke
const MON_AFTER_FALL = new Date(2026, 3, 6, 10, 0).getTime();

describe('the zone really has DST (otherwise these tests prove nothing)', () => {
  it('the switch days are 23 h and 25 h', () => {
    const springDay = new Date(2026, 9, 4).getTime();
    const fallDay = new Date(2026, 3, 5).getTime();
    expect(addDays(springDay, 1).getTime() - springDay).toBe(23 * H);
    expect(addDays(fallDay, 1).getTime() - fallDay).toBe(25 * H);
  });
});

describe('the hour a day starts at', () => {
  it('is what the clock reads, on a switch day too', () => {
    expect(new Date(dayStart(new Date(2026, 9, 4).getTime(), 5)).getHours()).toBe(5);
  });
});

describe('the 2026-10-05 bug: day keys built with × 24 h miss the data', () => {
  it('stepping back by 24 h from after the spring switch lands off midnight', () => {
    const today = startOfDay(MON_AFTER_SPRING).getTime();
    const oldKey = today - 3 * DAY_MS; // what the heatmap / daily bars used to do
    const game = new Date(2026, 9, 2, 20, 0).getTime(); // Fri 8 pm
    expect(oldKey).not.toBe(startOfDay(game).getTime()); // ← the empty cells
    expect(subDays(today, 3).getTime()).toBe(startOfDay(game).getTime());
  });

  it('every day in a 26-week heatmap window is a real local midnight', () => {
    const base = startOfWeek(MON_AFTER_SPRING, { weekStartsOn: 1 }).getTime();
    const first = subWeeks(base, 25).getTime();
    for (let w = 0; w < 26; w++) {
      for (let d = 0; d < 7; d++) {
        const day = addDays(addWeeks(first, w), d).getTime();
        expect(day).toBe(startOfDay(day).getTime());
      }
    }
  });

  it('every bucket of a 14-day window across the switch matches startOfDay', () => {
    const last = startOfDay(MON_AFTER_SPRING).getTime();
    const first = subDays(last, 13).getTime();
    const keys = new Set(Array.from({ length: 14 }, (_, i) => addDays(first, i).getTime()));
    for (let i = 0; i < 14; i++) {
      const noon = addDays(first, i).getTime() + 12 * H;
      expect(keys.has(startOfDay(noon).getTime())).toBe(true);
    }
  });
});

describe('dayIndexIn', () => {
  it('puts late-evening events on their own day across the spring switch', () => {
    const first = new Date(2026, 8, 28).getTime(); // Mon 9/28, before the switch
    // 11:30 pm on Mon 10/5 — after the switch. Floor-dividing by 24 h says 8.
    const late = new Date(2026, 9, 5, 23, 30).getTime();
    expect(dayIndexIn(late, first)).toBe(7);
  });

  it('puts the last hour of a day on that day across the fall-back', () => {
    const first = new Date(2026, 2, 30).getTime(); // Mon 3/30, before fall-back
    const late = new Date(2026, 3, 6, 23, 30).getTime(); // Mon 4/6
    expect(dayIndexIn(late, first)).toBe(7);
    expect(dayIndexIn(first - 1, first)).toBe(-1);
  });
});

describe('wall-clock times on the switch days', () => {
  const SPRING = new Date(2026, 9, 4).getTime(); // 23 h day
  const FALL = new Date(2026, 3, 5).getTime(); // 25 h day
  const hhmm = (ms: number) => {
    const d = new Date(ms);
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  it('08:00 is 08:00 on the clock, not midnight + 8 h', () => {
    expect(hhmm(atLocalMinute(SPRING, 8 * 60))).toBe('8:00');
    expect(hhmm(atLocalMinute(FALL, 8 * 60))).toBe('8:00');
    expect(hhmm(SPRING + 8 * H)).toBe('9:00'); // what the old arithmetic gave
    expect(hhmm(FALL + 8 * H)).toBe('7:00');
  });

  it('minute 1440 is the next midnight, and localMinuteOfDay inverts atLocalMinute', () => {
    for (const day of [SPRING, FALL, new Date(2026, 6, 1).getTime()]) {
      expect(atLocalMinute(day, 1440)).toBe(addDays(day, 1).getTime());
      for (const m of [0, 61, 8 * 60, 12 * 60 + 30, 23 * 60 + 59]) {
        expect(localMinuteOfDay(atLocalMinute(day, m), day)).toBe(m);
      }
    }
  });

  it('a schedule row "08:00–09:40" covers 08:00–09:40 on the clock', () => {
    const w = rowWindowMs(SPRING, { startMin: 480, durationMin: 100 });
    expect([hhmm(w.startMs), hhmm(w.endMs)]).toEqual(['8:00', '9:40']);
    const f = rowWindowMs(FALL, { startMin: 480, durationMin: 100 });
    expect([hhmm(f.startMs), hhmm(f.endMs)]).toEqual(['8:00', '9:40']);
  });

  it('day parts cut at the clock hour and tile the whole 23/25-hour day', () => {
    const bounds = { morningStart: 6, afternoonStart: 12, eveningStart: 18, eveningEnd: 24 };
    for (const day of [SPRING, FALL]) {
      const [m, a, e] = dayPartSpans(day, bounds as never);
      expect(m!.startMs).toBe(day);
      expect(hhmm(a!.startMs)).toBe('12:00');
      expect(hhmm(e!.startMs)).toBe('18:00');
      expect(e!.endMs).toBe(addDays(day, 1).getTime());
    }
  });
});

describe('flying: a stored day survives a zone change', () => {
  const ZONES = [
    'Australia/Sydney',
    'Pacific/Auckland',
    'Asia/Shanghai',
    'Asia/Tokyo',
    'Europe/London',
    'America/New_York',
    'America/Los_Angeles',
    'UTC',
  ];
  const dateOf = (ms: number) => localDateString(ms);

  it('the simulated flight really changes the zone (else the rest proves nothing)', () => {
    const at = Date.UTC(2026, 9, 5, 12);
    const offsets = ZONES.map((z) => inZone(z, () => new Date(at).getTimezoneOffset()));
    expect(new Set(offsets).size).toBe(ZONES.length);
  });

  it('a day key written anywhere reads back as the same date everywhere', () => {
    for (const from of ZONES) {
      const key = inZone(from, () => toDayKey(new Date(2026, 9, 5, 21, 30).getTime()));
      for (const to of ZONES) {
        inZone(to, () => {
          const local = fromDayKey(key);
          expect(dateOf(local)).toBe('2026-10-05');
          expect(local).toBe(new Date(2026, 9, 5).getTime()); // a real local midnight there
        });
      }
    }
  });

  it('legacy values (a Sydney/Shanghai local midnight) read back on the right date anywhere', () => {
    for (const from of ['Australia/Sydney', 'Asia/Shanghai']) {
      for (const [y, m, d] of [
        [2026, 3, 5], // fall-back day
        [2026, 6, 15], // winter
        [2026, 9, 4], // spring-forward day
        [2026, 11, 31], // summer, year end
      ] as const) {
        const legacy = inZone(from, () => new Date(y, m, d).getTime());
        for (const to of ZONES) {
          inZone(to, () => expect(fromDayKey(legacy)).toBe(new Date(y, m, d).getTime()));
        }
      }
    }
  });

  it('day buckets rebuilt after landing still catch every record', () => {
    // A record made at 21:30 Sydney time, then the view rebuilt in Los Angeles:
    // keys and lookups come from the same zone, so it lands in exactly one day.
    const at = inZone('Australia/Sydney', () => new Date(2026, 9, 5, 21, 30).getTime());
    inZone('America/Los_Angeles', () => {
      const last = startOfDay(at).getTime();
      const first = subDays(last, 13).getTime();
      const keys = Array.from({ length: 14 }, (_, i) => addDays(first, i).getTime());
      expect(keys).toContain(startOfDay(at).getTime());
      expect(dayIndexIn(at, first)).toBe(13);
    });
  });

  it('the local date string is the local date, not the UTC one', () => {
    // 08:00 Sydney on 10/5 is still 10/4 in UTC.
    const morning = new Date(2026, 9, 5, 8, 0).getTime();
    expect(localDateString(morning)).toBe('2026-10-05');
    expect(new Date(morning).toISOString().slice(0, 10)).toBe('2026-10-04');
  });
});

describe('weeksBetween', () => {
  it('counts whole weeks across either switch', () => {
    const a = startOfWeek(new Date(2026, 2, 1), { weekStartsOn: 1 }).getTime();
    const b = startOfWeek(MON_AFTER_FALL, { weekStartsOn: 1 }).getTime();
    const c = startOfWeek(MON_AFTER_SPRING, { weekStartsOn: 1 }).getTime();
    expect(weeksBetween(a, b)).toBe(Math.round((b - a) / (7 * DAY_MS)));
    expect(weeksBetween(b, c)).toBe(26);
    expect(addWeeks(b, weeksBetween(b, c)).getTime()).toBe(c);
  });
});

describe('daySlices: work past midnight belongs to both days', () => {
  const at = (m: number, d: number, h: number, min = 0) => new Date(2026, m, d, h, min).getTime();
  const MIN = 60_000;
  it('cuts at midnight, and only there', () => {
    expect(daySlices(at(11, 29, 23, 47), at(11, 30, 0, 23))).toEqual([{ from: at(11, 29, 23, 47), ms: 13 * MIN }, { from: at(11, 30, 0), ms: 23 * MIN }]);
    expect(daySlices(at(11, 30, 9), at(11, 30, 10))).toHaveLength(1);
    expect(daySlices(at(11, 30, 23), at(11, 31, 0))).toHaveLength(1);
    expect(daySlices(at(11, 28, 22), at(11, 31, 1)).map((s) => s.ms / MIN)).toEqual([120, 1440, 1440, 60]);
    expect(daySlices(5, 5)).toEqual([]);
  });
  it('a day may turn over later than midnight, and be 23 hours long', () => {
    expect(daySlices(at(11, 30, 2), at(11, 30, 6), 4).map((s) => s.ms / MIN)).toEqual([120, 120]);
    expect(daySlices(at(9, 4, 0), at(9, 5, 0)).map((s) => s.ms / MIN)).toEqual([23 * 60]);
  });
});
