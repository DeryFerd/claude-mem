import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setLocale, t } from '../../../src/ui/i18n/core';
import { kindWords } from '../../../src/ui/viewer/components/RecordRow';
import type { FeedItem } from '../../../src/ui/viewer/types';

// An observation type from the model (or an imported/synced row) is data, not
// a catalog key: the parser keeps undeclared types verbatim. A type that
// happens to be an Object.prototype member must not resolve into a function
// or object from the catalog object.
const PROTOTYPE_TYPE_KEYS = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty'];

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

beforeAll(() => {
  let stored: string | null = null;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: () => stored,
        setItem: (_key: string, value: string) => { stored = value; },
      },
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: { lang: 'en' } },
  });
  setLocale('fr');
});

afterAll(() => {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else delete (globalThis as { window?: unknown }).window;
  if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
  else delete (globalThis as { document?: unknown }).document;
});

function observation(type: string): FeedItem {
  return {
    id: 1,
    itemType: 'observation',
    type,
    title: 't',
    subtitle: null,
    narrative: null,
    text: null,
    facts: '[]',
    concepts: '[]',
    files_read: '[]',
    files_modified: '[]',
    prompt_number: 1,
    created_at: '2025-01-01T00:00:00.000Z',
    created_at_epoch: Date.UTC(2025, 0, 1),
    project: 'demo',
    platform_source: 'claude',
    memory_session_id: 'mem-1',
    content_session_id: 'sess-1',
  } as unknown as FeedItem;
}

describe('ui i18n t() with Object.prototype names', () => {
  it('returns the raw key for a prototype member instead of a function or object', () => {
    for (const key of PROTOTYPE_TYPE_KEYS) {
      expect(typeof t(key)).toBe('string');
      expect(t(key)).toBe(key);
    }
  });

  it('keeps translating catalog keys in a non-English locale', () => {
    expect(t('Bugfix')).toBe('Correction de bug');
  });
});

describe('viewer kindWords with a prototype-named observation type', () => {
  it('returns the type as text, never an object or function', () => {
    for (const key of PROTOTYPE_TYPE_KEYS) {
      const words = kindWords(observation(key), t);
      expect(typeof words).toBe('string');
      expect(words).toBe(key);
    }
  });
});

describe('memory board typeBadge with a prototype-named observation type', () => {
  const boardSource = readFileSync(
    join(import.meta.dir, '..', '..', '..', 'src', 'ui', 'memory-board', 'app.ts'),
    'utf-8'
  );
  const typeClassSource = boardSource.slice(
    boardSource.indexOf('const TYPE_CLASS: Record<string, string> = {'),
    boardSource.indexOf('\nfunction typeBadge(rawType: string): string {')
  ).replace('const TYPE_CLASS: Record<string, string> =', 'const TYPE_CLASS =');
  const typeBadgeSource = boardSource.slice(
    boardSource.indexOf('function typeBadge(rawType: string): string {'),
    boardSource.indexOf('\nfunction isDashboardData(')
  ).replace('function typeBadge(rawType: string): string {', 'function typeBadge(rawType) {');
  const createTypeBadge = new Function(
    'strings',
    'escapeHtml',
    `${typeClassSource}\n${typeBadgeSource}\nreturn typeBadge;`
  ) as (
    strings: () => { typeLabels: Record<string, string> },
    escapeHtml: (value: string) => string
  ) => (rawType: string) => string;

  it('renders the raw type and the neutral class instead of prototype members', () => {
    const typeBadge = createTypeBadge(
      () => ({ typeLabels: { bugfix: 'Bugfix', discovery: 'Discovery' } }),
      (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    );
    for (const key of PROTOTYPE_TYPE_KEYS) {
      expect(typeBadge(key)).toBe(`<span class="tag tag-gray">${key}</span>`);
    }
  });

  it('still tags a known type', () => {
    const typeBadge = createTypeBadge(
      () => ({ typeLabels: { bugfix: 'Bugfix', discovery: 'Discovery' } }),
      (value: string) => value
    );
    expect(typeBadge('bugfix')).toBe('<span class="tag tag-red">Bugfix</span>');
  });
});
