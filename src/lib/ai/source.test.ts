import { describe, expect, it } from 'vitest';
import { claudeName, readClaudeModels } from './source';

const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
describe("Claude Code's models", () => {
  it('marks the default instead of listing it, and names every one with its version', () => {
    const got = readClaudeModels([
      { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', supportedEffortLevels: levels },
      { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportedEffortLevels: levels },
      { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet', supportedEffortLevels: levels },
      { value: 'haiku', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
      { value: 'claude-opus-4-7', displayName: 'Opus 4.7', supportedEffortLevels: levels },
    ]);
    expect(got.map((m) => [m.value, m.name, m.isDefault, m.defaultEffort])).toEqual([
      ['opus', 'Opus 5.5', true, 'medium'],
      ['sonnet', 'Sonnet 5.5', false, 'medium'],
      ['haiku', 'Haiku 4.5', false, undefined],
      ['claude-opus-4-7', 'Opus 4.7', false, 'xhigh'],
    ]);
  });
  it('keeps a default that is not among the others', () => {
    const got = readClaudeModels([{ value: 'default', resolvedModel: 'claude-opus-6[1m]', displayName: 'Default' }, { value: 'sonnet', displayName: 'Sonnet 5.5' }]);
    expect(got.map((m) => [m.value, m.name, m.isDefault])).toEqual([['claude-opus-6[1m]', 'Opus 6', true], ['sonnet', 'Sonnet 5.5', false]]);
  });
  it('reads a version out of a name', () => {
    expect(['claude-opus-4-8', 'claude-sonnet-5-20260101', 'claude-fable-5-2[1m]', 'other'].map(claudeName)).toEqual(['Opus 4.8', 'Sonnet 5', 'Fable 5.2', 'other']);
  });
});
