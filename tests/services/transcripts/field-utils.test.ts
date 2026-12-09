import { describe, expect, it } from 'bun:test';
import { compileMatchRuleRegex, matchesRule } from '../../../src/services/transcripts/field-utils.js';
import type { MatchRule, TranscriptSchema } from '../../../src/services/transcripts/types.js';

const schema = {} as TranscriptSchema;

describe('compileMatchRuleRegex', () => {
  it('compiles a rule once and reuses the same RegExp for later calls', () => {
    const rule: MatchRule = { path: 'role', regex: '^user$' };
    const first = compileMatchRuleRegex(rule);
    const second = compileMatchRuleRegex(rule);

    expect(first).not.toBeNull();
    expect(second).toBe(first);
  });

  it('returns null for an invalid pattern instead of throwing', () => {
    expect(compileMatchRuleRegex({ regex: '[' })).toBeNull();
  });

  it('returns null when the rule has no regex', () => {
    expect(compileMatchRuleRegex({ path: 'role' })).toBeNull();
  });
});

describe('matchesRule regex handling', () => {
  it('matches a value against the rule regex', () => {
    expect(matchesRule({ role: 'user' }, { path: 'role', regex: '^user$' }, schema)).toBe(true);
    expect(matchesRule({ role: 'assistant' }, { path: 'role', regex: '^user$' }, schema)).toBe(false);
  });

  it('fails closed on an invalid regex', () => {
    expect(matchesRule({ role: 'user' }, { path: 'role', regex: '[' }, schema)).toBe(false);
  });

  it('keeps evaluating nested any/all rules that carry their own regex', () => {
    const rule: MatchRule = {
      any: [
        { path: 'role', regex: '^user$' },
        { path: 'kind', regex: '^human$' },
      ],
    };
    expect(matchesRule({ role: 'user', kind: 'note' }, rule, schema)).toBe(true);
    expect(matchesRule({ role: 'assistant', kind: 'human' }, rule, schema)).toBe(true);
    expect(matchesRule({ role: 'assistant', kind: 'note' }, rule, schema)).toBe(false);
  });
});