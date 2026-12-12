/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ALL_VALUE, type DashboardFilter, isSafeLinkUrl, refineOptions, resolveDateRange, resolveTimeRange, zonedMidnight } from '@paarvix/shared';
import { adhocProm, adhocSql, applyFiltersToSpec, bindPromFilters, bindSqlFilters, cleanFilterConfig, cleanFilterValues, likePattern, quoteIdent } from './filters';

const adhoc: DashboardFilter = { id: 'adhoc', label: 'Ad hoc', type: 'adhoc', options: ['dept', 'year', 'name'] };
const hour = { from: Date.UTC(2026, 0, 1, 10), to: Date.UTC(2026, 0, 1, 11) };

describe('ad hoc filters in SQL', () => {
  it('binds every value and quotes only listed columns', () => {
    const v = cleanFilterValues({ adhoc: ['dept|eq|CSE', 'year|gte|2'] }, [adhoc]);
    const r = bindSqlFilters('select * from s where {{adhoc}}', [adhoc], v, 'postgres');
    expect(r.sql).toBe('select * from s where ("dept" = $1 AND "year" >= $2)');
    expect(r.values).toEqual(['CSE', '2']);
  });

  it('becomes 1=1 when there are no conditions', () => {
    expect(bindSqlFilters('where {{adhoc}} and {{adhoc_set}}', [adhoc], {}, 'mysql')).toEqual({ sql: 'where 1=1 and ?', values: [false] });
  });

  it('never writes a hostile value into the SQL text', () => {
    const evil = "x' OR '1'='1'; DROP TABLE students; --";
    const v = cleanFilterValues({ adhoc: [`name|eq|${evil}`, `name|contains|${evil}`] }, [adhoc]);
    for (const dialect of ['postgres', 'mysql', 'sqlite'] as const) {
      const r = bindSqlFilters('where {{adhoc}}', [adhoc], v, dialect);
      expect(r.sql).not.toContain('DROP');
      expect(r.sql).not.toContain("'1'='1'");
      expect(r.values[0]).toBe(evil);
    }
  });

  it('uses MySQL quoting and CHAR casts for contains', () => {
    const r = bindSqlFilters('{{adhoc}}', [adhoc], { adhoc: ['name|contains|a_b%'] }, 'mysql');
    expect(r.sql).toBe("(CAST(`name` AS CHAR) LIKE ? ESCAPE '!')");
    expect(r.values).toEqual(['%a!_b!%%']);
  });

  it('escapes LIKE wildcards and the escape character', () => {
    expect(likePattern('50%_off!')).toBe('%50!%!_off!!%');
  });

  it('refuses keys that are not on the list, and keys that could break quoting', () => {
    expect(() => cleanFilterValues({ adhoc: ['secret|eq|1'] }, [adhoc])).toThrow(/does not allow/);
    expect(() => cleanFilterValues({ adhoc: ['dept"; drop|eq|1'] }, [adhoc])).toThrow(/does not allow/);
    expect(() => cleanFilterValues({ adhoc: ['dept|like|1'] }, [adhoc])).toThrow(/does not allow/);
    expect(() => quoteIdent('a"b', 'postgres')).toThrow();
    expect(() => quoteIdent('a`b', 'mysql')).toThrow();
    expect(() => cleanFilterConfig([{ id: 'x', label: 'X', type: 'adhoc', options: ['ok', 'bad name'] }])).toThrow(/each key/);
    expect(() => cleanFilterConfig([{ id: 'x', label: 'X', type: 'adhoc' }])).toThrow(/list of columns/);
  });

  it('drops conditions on unlisted keys even if they reach the binder directly', () => {
    expect(adhocSql([], 'postgres', () => '?')).toBe('1=1');
    const r = bindSqlFilters('{{adhoc}}', [adhoc], { adhoc: ['secret|eq|1', 'dept|ne|ECE'] }, 'postgres');
    expect(r).toEqual({ sql: '("dept" <> $1)', values: ['ECE'] });
  });

  it('builder queries get spec conditions for columns the table has', () => {
    const spec = applyFiltersToSpec({ table: 's' } as never, [adhoc], { adhoc: ['dept|eq|CSE', 'year|gt|1'] }, ['dept']);
    expect(spec.filters).toEqual([{ column: 'dept', op: 'eq', value: 'CSE' }]);
  });
});

describe('ad hoc filters in PromQL', () => {
  it('writes escaped label matchers', () => {
    expect(adhocProm([{ key: 'job', op: 'eq', value: 'a"b\\c' }, { key: 'env', op: 'ne', value: 'dev' }])).toBe('job="a\\"b\\\\c",env!="dev"');
    expect(bindPromFilters('up{x="1",{{adhoc}}}', [adhoc], { adhoc: ['dept|contains|a.b'] }, 15000)).toBe('up{x="1",dept=~".*a\\\\.b.*"}');
  });

  it('refuses comparisons labels cannot do', () => {
    expect(() => adhocProm([{ key: 'job', op: 'gt', value: '1' }])).toThrow(/equals/);
  });
});

describe('text, constant, interval and All', () => {
  const text: DashboardFilter = { id: 'q', label: 'Search', type: 'text' };
  const konst: DashboardFilter = { id: 'org', label: 'Org', type: 'constant', defaultValue: ['acme'] };
  const iv: DashboardFilter = { id: 'step', label: 'Step', type: 'interval', intervals: ['1m', '5m', '1h'], autoInterval: true };
  const dept: DashboardFilter = { id: 'dept', label: 'Dept', type: 'select', multiple: true, options: ['CSE', 'ECE'], includeAll: true };

  it('a text box binds what was typed as one parameter', () => {
    expect(bindSqlFilters('name = {{q}}', [text], { q: ["o'brien"] }, 'postgres')).toEqual({ sql: 'name = $1', values: ["o'brien"] });
  });

  it('a constant ignores what the address says', () => {
    const v = cleanFilterValues({ org: ['other'] }, [konst]);
    expect(v).toEqual({ org: ['acme'] });
    expect(() => cleanFilterConfig([{ id: 'org', label: 'Org', type: 'constant' }])).toThrow(/needs a value/);
  });

  it('an interval binds text and seconds, and auto follows the range', () => {
    expect(bindSqlFilters('{{step}} {{step_seconds}}', [iv], { step: ['5m'] }, 'postgres', false, hour)).toEqual({ sql: '$1 $2', values: ['5m', 300] });
    const auto = bindSqlFilters('{{step}}', [iv], { step: ['auto'] }, 'postgres', false, hour, { widthPx: 1200 });
    expect(auto.values[0]).toMatch(/^\d+[smhdw]$/);
    expect(() => cleanFilterValues({ step: ['2m'] }, [iv])).toThrow(/intervals/);
    expect(bindPromFilters('rate(x[{{step}}])', [iv], { step: ['1h'] }, 15000)).toBe('rate(x[1h])');
  });

  it('"All" narrows nothing, or uses the custom all-value', () => {
    const v = cleanFilterValues({ dept: [ALL_VALUE] }, [dept]);
    expect(bindSqlFilters('{{dept_set}} {{dept}}', [dept], v, 'postgres').values).toEqual([false, null]);
    const custom = { ...dept, allValue: '%' };
    expect(bindSqlFilters('{{dept_set}} {{dept}}', [custom], v, 'postgres').values).toEqual([true, '%']);
    expect(applyFiltersToSpec({ table: 's' } as never, [{ ...dept, column: 'd' }], v, ['d']).filters).toBeUndefined();
    expect(() => cleanFilterValues({ dept: [ALL_VALUE] }, [{ ...dept, includeAll: false }])).toThrow(/not one of its choices/);
  });

  it('built-ins become bound parameters, never text', () => {
    const r = bindSqlFilters('{{dashboard.name}} {{user.name}} {{user.login}} {{range.interval_seconds}}', [], {}, 'postgres', false, hour, {
      builtins: { dashboardName: "Results'", userName: 'Kavya', userLogin: 'k@example.com' },
    });
    expect(r.sql).toBe('$1 $2 $3 $4');
    expect(r.values.slice(0, 3)).toEqual(["Results'", 'Kavya', 'k@example.com']);
    expect(() => bindSqlFilters('{{user.password}}', [], {}, 'postgres')).toThrow(/not a built-in/);
  });

  it('checks regex and sort when saving, and applies them to choices', () => {
    expect(() => cleanFilterConfig([{ id: 'a', label: 'A', type: 'select', regex: '(' }])).toThrow(/regular expression/);
    expect(() => cleanFilterConfig([{ id: 'a', label: 'A', type: 'select', sort: 'up' as never }])).toThrow(/order/);
    expect(refineOptions(['dept-CSE', 'dept-ECE', 'other'], '^dept-(.*)$', 'desc')).toEqual(['ECE', 'CSE']);
    expect(refineOptions(['10', '9', '100'], undefined, 'num-asc')).toEqual(['9', '10', '100']);
  });

  it('a data source picker accepts only the listed sources', () => {
    const ds: DashboardFilter = { id: 'src', label: 'Source', type: 'datasource', sourceType: 'postgres', options: ['a', 'b'] };
    expect(cleanFilterValues({ src: ['b'] }, [ds])).toEqual({ src: ['b'] });
    expect(() => cleanFilterValues({ src: ['c'] }, [ds])).toThrow(/data sources/);
    expect(() => bindPromFilters('{{src}}', [ds], {}, 15000)).toThrow(/picks a data source/);
  });
});

describe('fiscal year and time zones', () => {
  it('date filter presets follow the April–March year', () => {
    const may = new Date(Date.UTC(2026, 4, 10));
    expect(resolveDateRange('this_fiscal_year', may)).toMatchObject({ from: '2026-04-01', to: '2026-05-10' });
    expect(resolveDateRange('last_fiscal_year', may)).toMatchObject({ from: '2025-04-01', to: '2026-03-31' });
    const feb = new Date(Date.UTC(2027, 1, 3));
    expect(resolveDateRange('this_fiscal_quarter', feb)).toMatchObject({ from: '2027-01-01' });
    expect(resolveDateRange('last_fiscal_quarter', feb)).toMatchObject({ from: '2026-10-01', to: '2026-12-31' });
  });

  it('calendar time ranges start at local midnight in the dashboard zone', () => {
    // 10 May 2026, 02:00 in Kolkata is 9 May 20:30 UTC.
    const now = Date.UTC(2026, 4, 9, 20, 30);
    const today = resolveTimeRange('today', now, { timeZone: 'Asia/Kolkata' })!;
    expect(new Date(today.from).toISOString()).toBe('2026-05-09T18:30:00.000Z');
    const fy = resolveTimeRange('this_fy', now, { timeZone: 'Asia/Kolkata' })!;
    expect(new Date(fy.from).toISOString()).toBe('2026-03-31T18:30:00.000Z');
    const utcToday = resolveTimeRange('today', now, { timeZone: 'UTC' })!;
    expect(new Date(utcToday.from).toISOString()).toBe('2026-05-09T00:00:00.000Z');
    expect(zonedMidnight(2026, 0, 1, 'UTC')).toBe(Date.UTC(2026, 0, 1));
  });

  it('weeks start on the chosen day', () => {
    // Wednesday 13 May 2026, noon UTC.
    const now = Date.UTC(2026, 4, 13, 12);
    expect(new Date(resolveTimeRange('this_week', now, { timeZone: 'UTC' })!.from).toISOString().slice(0, 10)).toBe('2026-05-11');
    expect(new Date(resolveTimeRange('this_week', now, { timeZone: 'UTC', weekStart: 'sunday' })!.from).toISOString().slice(0, 10)).toBe('2026-05-10');
  });
});

describe('links', () => {
  it('allow the web and Paarvix paths only', () => {
    expect(isSafeLinkUrl('https://example.com/a')).toBe(true);
    expect(isSafeLinkUrl('/dashboards/abc?t=1h')).toBe(true);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.com', '/\\evil.com', 'https://u:p@x.com', ' https://x.com']) expect(isSafeLinkUrl(bad)).toBe(false);
  });
});
