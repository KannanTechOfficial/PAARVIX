/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { evaluate, parsePath, selectRows, valueAt } from './json-path';

describe('json-path', () => {
  it('parses the supported forms', () => {
    expect(parsePath('$.data.items')).toEqual([{ key: 'data' }, { key: 'items' }]);
    expect(parsePath('results[*].student')).toEqual([{ key: 'results' }, { all: true }, { key: 'student' }]);
    expect(parsePath('pages[0].rows')).toEqual([{ key: 'pages' }, { index: 0 }, { key: 'rows' }]);
    expect(parsePath('a.*')).toEqual([{ key: 'a' }, { all: true }]);
    expect(parsePath('$')).toEqual([]);
    expect(parsePath(undefined)).toEqual([]);
  });

  it.each(['a[?(@.x)]', 'a[-1]', 'a[', 'a]]', 'x'.repeat(201)])('refuses %p', (p) => {
    expect(() => parsePath(p)).toThrow();
  });

  const doc = { data: { items: [{ s: 1 }, { s: 2 }] }, pages: [{ rows: [1] }, { rows: [2] }], meta: { next: 'c2' } };

  it('evaluates keys, indexes and wildcards', () => {
    expect(evaluate(doc, parsePath('pages[*].rows'))).toEqual([[1], [2]]);
    expect(evaluate(doc, parsePath('pages[5]'))).toEqual([]);
    expect(evaluate(doc, parsePath('meta.*'))).toEqual(['c2']);
    expect(evaluate(doc, parsePath('missing.x'))).toEqual([]);
    expect(evaluate(doc, parsePath('meta.next.deeper'))).toEqual([]);
    expect(evaluate({}, parsePath('constructor'))).toEqual([]);
  });

  it('selects rows', () => {
    expect(selectRows(doc, '$.data.items')).toEqual([{ s: 1 }, { s: 2 }]);
    expect(selectRows([1, 2], '')).toEqual([1, 2]);
    expect(selectRows({ meta: 1, list: [3] }, '')).toEqual([3]);
    expect(selectRows({ a: 1 }, '')).toEqual([{ a: 1 }]);
    expect(selectRows('text', '')).toEqual([]);
    expect(selectRows(doc, 'data.items[*].s')).toEqual([1, 2]);
    expect(valueAt(doc, 'meta.next')).toBe('c2');
  });
});
