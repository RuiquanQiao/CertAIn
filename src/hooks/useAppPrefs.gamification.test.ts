import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_PREFS } from '@/types/prefs';
import { migrateAppPrefs } from './useAppPrefs';

/**
 * The game layer (match clock, K/D/A, ranked climb) is off for a stranger's
 * first run and on for anyone who was already using the app when the switch
 * shipped (2026-10-22) — nobody loses a feature they had.
 */
describe('gamification switch', () => {
  it('is off on a fresh install', () => {
    expect(DEFAULT_APP_PREFS.gamification).toBe(false);
  });

  it('stays on for prefs stored before the switch existed', () => {
    expect(migrateAppPrefs({ theme: 'dark', language: 'zh' }).gamification).toBe(true);
  });

  it('keeps whatever the user chose afterwards', () => {
    expect(migrateAppPrefs({ gamification: false }).gamification).toBe(false);
    expect(migrateAppPrefs({ gamification: true }).gamification).toBe(true);
  });
});
