/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { DashboardFilter } from '@paarvix/shared';
import { applyFiltersToSpec, bindSqlFilters, cleanFilterConfig, cleanFilterValues, paramStyle } from './filters';

const dept: DashboardFilter = { id: 'dept', label: 'Dept', type: 'select', multiple: true, column: 'department' };
const when: DashboardFilter = { id: 'when', label: 'When', type: 'date', column: 'day' };

describe('cleanFilterConfig', () => {
  it('accepts and normalises a valid list', () => {
    const out = cleanFilterConfig([
      { id: 'dept', label: '  Dept ', type: 'select', multiple: 1, options: [' CSE', 'CSE', 'ECE', ''], dependsOn: ['dept', 'when', 'when'], defaultValue: ['CSE', 'ECE'] },
      { id: 'when', label: '', type: 'date', column: ' day ', defaultValue: ['last_7_days'] },
      { id: 'one', label: 'One', type: 'select', defaultValue: ['a', 'b'], optionsQueryId: 'q1' },
    ]);
    expect(out[0]).toEqual({ id: 'dept', label: 'Dept', type: 'select', multiple: true, options: ['CSE', 'ECE'], dependsOn: ['when'], defaultValue: ['CSE', 'ECE'] });
    expect(out[1]).toEqual({ id: 'when', label: 'when', type: 'date', column: 'day', defaultValue: ['last_7_days'] });
    expect(out[2]).toMatchObject({ multiple: false, optionsQueryId: 'q1', defaultValue: ['a'] });
  });

  it('empty for null/undefined', () => {
    expect(cleanFilterConfig(undefined)).toEqual([]);
    expect(cleanFilterConfig(null)).toEqual([]);
  });

  it.each([
    ['not a list', {}],
    ['too many', Array.from({ length: 11 }, (_, i) => ({ id: `f${i}`, type: 'select' }))],
    ['bad id', [{ id: 'Bad-Id', type: 'select' }]],
    ['duplicate id', [{ id: 'a', type: 'select' }, { id: 'a', type: 'select' }]],
    ['unknown type', [{ id: 'a', type: 'number' }]],
    ['bad date default', [{ id: 'a', type: 'date', defaultValue: ['someday'] }]],
    ['missing dependency', [{ id: 'a', type: 'select', dependsOn: ['b'] }]],
    ['circular', [{ id: 'a', type: 'select', dependsOn: ['b'] }, { id: 'b', type: 'select', dependsOn: ['c'] }, { id: 'c', type: 'select', dependsOn: ['a'] }]],
    ['non-text options', [{ id: 'a', type: 'select', options: [{}] }]],
    ['options not a list', [{ id: 'a', type: 'select', options: 'x' }]],
    ['too many options', [{ id: 'a', type: 'select', options: Array.from({ length: 501 }, (_, i) => `o${i}`) }]],
  ])('refuses %s', (_name, raw) => {
    expect(() => cleanFilterConfig(raw)).toThrow();
  });
});

describe('cleanFilterValues', () => {
  const fixed: DashboardFilter = { id: 'year', label: 'Year', type: 'select', options: ['1', '2'] };
  it('keeps known values, drops unknown filters, fills defaults', () => {
    const out = cleanFilterValues({ dept: ['CSE', '', 3], evil: ['x'] }, [dept, { ...when, defaultValue: ['today'] }]);
    expect(out).toEqual({ dept: ['CSE', '3'], when: ['today'] });
  });
  it('refuses values outside a fixed list of choices', () => {
    expect(() => cleanFilterValues({ year: ['3'] }, [fixed])).toThrow(/not one of its choices/);
    expect(cleanFilterValues({ year: ['2'] }, [fixed])).toEqual({ year: ['2'] });
    // A query-driven list is checked by the query itself.
    expect(cleanFilterValues({ year: ['9'] }, [{ ...fixed, optionsQueryId: 'q' }])).toEqual({ year: ['9'] });
  });
  it.each([[[1]], ['x'], [{ dept: 'CSE' }], [{ dept: [{}] }], [{ when: ['nonsense'] }], [{ dept: Array(101).fill('a') }]])('refuses %p', (raw) => {
    expect(() => cleanFilterValues(raw, [dept, when])).toThrow();
  });
  it('trims long values', () => {
    expect(cleanFilterValues({ dept: ['x'.repeat(500)] }, [dept]).dept[0]).toHaveLength(200);
  });
  it('null means nothing given', () => {
    expect(cleanFilterValues(null, [dept])).toEqual({});
  });
});

describe('applyFiltersToSpec', () => {
  const spec = { table: 't', filters: [{ column: 'x', op: 'eq' as const, value: 1 }] };
  it('adds conditions for filters whose column exists', () => {
    const out = applyFiltersToSpec(spec, [dept, when, { id: 'nocol', label: '', type: 'select' }], { dept: ['CSE'], when: ['2026-01-01..2026-01-31'], nocol: ['z'] }, ['department', 'day', 'x']);
    expect(out.filters).toEqual([
      { column: 'x', op: 'eq', value: 1 },
      { column: 'department', op: 'eq', value: 'CSE' },
      { column: 'day', op: 'gte', value: '2026-01-01' },
      { column: 'day', op: 'lt', value: '2026-02-01' },
    ]);
  });
  it('uses IN for many values, skips missing columns, honours only', () => {
    expect(applyFiltersToSpec(spec, [dept], { dept: ['A', 'B'] }, ['department']).filters?.[1]).toEqual({ column: 'department', op: 'in', value: ['A', 'B'] });
    expect(applyFiltersToSpec(spec, [dept], { dept: ['A'] }, ['other'])).toBe(spec);
    expect(applyFiltersToSpec(spec, [dept], { dept: ['A'] }, ['department'], ['when'])).toBe(spec);
    expect(applyFiltersToSpec({ table: 't' }, [when], { when: ['..2026-01-31'] }, ['day']).filters).toEqual([{ column: 'day', op: 'lt', value: '2026-02-01' }]);
  });
});

describe('bindSqlFilters', () => {
  it('binds every placeholder as a parameter (postgres)', () => {
    const r = bindSqlFilters(
      'select * from t where ({{ dept_set }} = false or d in ({{dept}})) and day >= {{when_from}} and day < {{when_to}} and {{when_set}}',
      [dept, when], { dept: ['CSE', "x'); drop table t;--"], when: ['2026-01-01..2026-01-31'] }, 'postgres',
    );
    expect(r.sql).toBe('select * from t where ($1 = false or d in ($2, $3)) and day >= $4 and day < $5 and $6');
    expect(r.values).toEqual([true, 'CSE', "x'); drop table t;--", '2026-01-01', '2026-02-01', true]);
  });

  it('uses ? for mysql and a single NULL when nothing is chosen', () => {
    const r = bindSqlFilters('a in ({{dept}}) and {{dept_set}} and {{when_from}} {{when_to}}', [dept, when], {}, 'mysql');
    expect(r.sql).toBe('a in (?) and ? and ? ?');
    expect(r.values).toEqual([null, false, null, null]);
  });

  it('SQLite uses ? too, and paramStyle picks the style per source type', () => {
    expect(bindSqlFilters('a in ({{dept}})', [dept], { dept: ['x', 'y'] }, 'sqlite')).toEqual({ sql: 'a in (?, ?)', values: ['x', 'y'] });
    expect([paramStyle('sqlite'), paramStyle('mysql'), paramStyle('postgres'), paramStyle(undefined)]).toEqual(['sqlite', 'mysql', 'postgres', 'postgres']);
  });

  it('a date filter used as a list binds its first day', () => {
    expect(bindSqlFilters('{{when}}', [when], { when: ['2026-05-01..2026-05-02'] }, 'postgres').values).toEqual(['2026-05-01']);
  });

  it('refuses unknown names and _from/_to on select filters', () => {
    expect(() => bindSqlFilters('{{nope}}', [dept], {}, 'postgres')).toThrow(/not a filter/);
    expect(() => bindSqlFilters('{{dept_from}}', [dept], {}, 'postgres')).toThrow(/only with date filters/);
  });

  it('lenient mode treats unknown names as nothing chosen', () => {
    expect(bindSqlFilters('{{a}} {{b_set}}', [], {}, 'postgres', true)).toEqual({ sql: '$1 $2', values: [null, false] });
  });

  it('leaves text that is not a placeholder alone', () => {
    expect(bindSqlFilters("select '{{Upper}}', '{ {dept} }'", [dept], {}, 'postgres')).toEqual({ sql: "select '{{Upper}}', '{ {dept} }'", values: [] });
  });
});
