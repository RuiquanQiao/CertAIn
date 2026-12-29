import { describe, expect, it } from 'vitest';
import type { AppPrefs } from '@/types/prefs';
import { migrateAppPrefs } from './useAppPrefs';

/** A style brings its own font. The setting from before that overrode every one of them. */
describe('typeface', () => {
  const old = (p: Record<string, unknown>) => migrateAppPrefs(p as Partial<AppPrefs>).typeface;

  it('follows the style unless chosen separately', () => {
    expect(old({})).toBe('look');
    expect(old({ look: 'pi', font: 'mono' })).toBe('look');
    expect(old({ look: 'pi', typeface: 'mono' })).toBe('mono');
    expect(old({ typeface: 'comic' })).toBe('look');
  });

  it('keeps the old choice for someone who never chose a style', () => {
    expect(old({ font: 'serif' })).toBe('serif');
  });
});
