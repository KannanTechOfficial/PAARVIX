/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ALL_FEATURES, featureAllowed, FEATURES } from '../src/editions';
import { ALL_PERMISSIONS, BUILT_IN_ROLES, isPermission, PERMISSION_GROUPS, SUPER_ADMIN } from '../src/permissions';
import { formatUnitValue, getColorForValue, reduceVector } from '../src/transformations';
import { describeSql } from '../src/describe-sql';
import { lttbDownsample, minMaxDownsample } from '../src/downsample';
import { createColumnarDataFrame, extractTimeSeries } from '../src/dataframe';

describe('editions', () => {
  it('community features work everywhere', () => {
    expect(featureAllowed('rows.rules', 'community')).toBe(true);
    expect(featureAllowed('dashboards.share', 'community')).toBe(true);
  });
  it('paid features follow the edition rank', () => {
    expect(featureAllowed('audit.log', 'community')).toBe(false);
    expect(featureAllowed('audit.log', 'pro')).toBe(true);
    expect(featureAllowed('audit.log', 'enterprise')).toBe(true);
    expect(featureAllowed('auth.saml', 'pro')).toBe(false);
    expect(featureAllowed('auth.saml', 'enterprise')).toBe(true);
  });
  it('a licence can add single features', () => {
    expect(featureAllowed('auth.saml', 'pro', ['auth.saml'])).toBe(true);
    expect(featureAllowed('auth.saml', 'community', ['audit.log'])).toBe(false);
  });
  it('the free features named by the founder stay community', () => {
    for (const f of ['roles.custom', 'rows.rules', 'datasources.access', 'theme.custom'] as const) expect(FEATURES[f].edition).toBe('community');
    expect(ALL_FEATURES.length).toBe(Object.keys(FEATURES).length);
  });
});

describe('permissions', () => {
  it('every permission is in exactly one group', () => {
    const grouped = PERMISSION_GROUPS.flatMap((g) => g.permissions);
    expect([...grouped].sort()).toEqual([...ALL_PERMISSIONS].sort());
  });
  it('built-in roles only use known permissions; super admin has all', () => {
    for (const r of BUILT_IN_ROLES) for (const p of r.permissions) expect(isPermission(p)).toBe(true);
    expect(BUILT_IN_ROLES.find((r) => r.key === SUPER_ADMIN)?.permissions.length).toBe(ALL_PERMISSIONS.length);
  });
  it('isPermission refuses unknown and inherited names', () => {
    expect(isPermission('users:write')).toBe(true);
    expect(isPermission('users:nuke')).toBe(false);
    expect(isPermission('toString')).toBe(false);
  });
});

describe('number formatting', () => {
  it('formats units', () => {
    expect(formatUnitValue(12.345, 'percent')).toBe('12.3%');
    expect(formatUnitValue(0.5, 'percent_unit')).toBe('50.0%');
    expect(formatUnitValue(0, 'bytes')).toBe('0 B');
    expect(formatUnitValue(1536, 'bytes')).toBe('1.5 KB');
    expect(formatUnitValue(1048576, 'bytes_sec')).toBe('1 MB/s');
    expect(formatUnitValue(250, 'ms')).toBe('250.0ms');
    expect(formatUnitValue(2500, 'ms')).toBe('2.5s');
    expect(formatUnitValue(3, 's')).toBe('3.0s');
    expect(formatUnitValue(1500, 'ops')).toBe('1.5K ops/s');
    expect(formatUnitValue(2_500_000)).toBe('2.5M');
    expect(formatUnitValue(3_000_000_000, 'short')).toBe('3.0B');
    expect(formatUnitValue(12)).toBe('12.0');
    expect(formatUnitValue(NaN)).toBe('—');
  });
  it('uses Indian grouping for rupees', () => {
    expect(formatUnitValue(1250000, 'currency_inr')).toBe('₹12,50,000');
    expect(formatUnitValue(28700000, 'currency_inr')).toBe('₹2,87,00,000');
    expect(formatUnitValue(999, 'currency_inr')).toBe('₹999');
    expect(formatUnitValue(-1234567, 'currency_inr')).toBe('₹-12,34,567');
  });
});

describe('reduceVector and colours', () => {
  const v = [3, 1, 4, 1, 5];
  it.each([
    ['first', 3], ['last', 5], ['count', 5], ['delta', 2], ['sum', 14], ['avg', 2.8], ['min', 1], ['max', 5],
  ] as const)('%s', (op, want) => expect(reduceVector(v, op)).toBe(want));
  it('empty is 0', () => expect(reduceVector([], 'max')).toBe(0));
  it('getColorForValue', () => {
    const steps = { mode: 'absolute', steps: [{ value: 50, color: 'amber' }, { value: 0, color: 'red' }, { value: 80, color: 'green' }] } as never;
    expect(getColorForValue(10, steps)).toBe('red');
    expect(getColorForValue(60, steps)).toBe('amber');
    expect(getColorForValue(90, steps)).toBe('green');
    expect(getColorForValue(1, undefined, 'x')).toBe('x');
  });
});

describe('describeSql', () => {
  it('quotes names and escapes values for display', () => {
    const sql = describeSql({
      table: 'stu"dents',
      groupBy: ['dept'],
      aggregates: [{ fn: 'count', as: 'n' }, { fn: 'avg', column: 'marks', as: 'avg' }],
      filters: [
        { column: 'name', op: 'eq', value: "O'Brien" },
        { column: 'year', op: 'in', value: [1, 2] },
        { column: 'city', op: 'contains', value: 'chen' },
        { column: 'x', op: 'isNull' },
        { column: 'm', op: 'gte', value: 40 },
      ],
      orderBy: [{ column: 'n', dir: 'desc' }],
      limit: 10,
    });
    expect(sql).toContain('FROM "stu""dents"');
    expect(sql).toContain(`"name" = 'O''Brien'`);
    expect(sql).toContain('"year" IN (1, 2)');
    expect(sql).toContain(`"city" ILIKE '%chen%'`);
    expect(sql).toContain('"x" IS NULL');
    expect(sql).toContain('"m" >= 40');
    expect(sql).toContain('COUNT(*) AS "n"');
    expect(sql).toContain('ORDER BY "n" DESC');
    expect(sql).toContain('LIMIT 10');
  });
  it('mysql uses backticks and LIKE', () => {
    const sql = describeSql({ table: 't`x', columns: ['a'], filters: [{ column: 'c', op: 'contains', value: 'z' }] }, 'mysql');
    expect(sql).toContain('FROM `t``x`');
    expect(sql).toContain("`c` LIKE '%z%'");
    expect(describeSql({ table: 't' })).toBe('SELECT *\nFROM "t"');
  });
});

describe('downsampling and frames', () => {
  const n = 1000;
  const ts = Array.from({ length: n }, (_, i) => i);
  const vals = ts.map((i) => (i === 500 ? 1000 : Math.sin(i / 10)));
  it('lttb keeps ends and the spike', () => {
    const out = lttbDownsample(ts, vals, 50);
    expect(out.timestamps).toHaveLength(50);
    expect(out.timestamps[0]).toBe(0);
    expect(out.timestamps[49]).toBe(n - 1);
    expect(out.values).toContain(1000);
    expect(lttbDownsample(ts, vals, 2000).timestamps).toBe(ts);
  });
  it('min-max keeps extremes', () => {
    const out = minMaxDownsample(ts, vals, 100);
    expect(out.values).toContain(1000);
    expect(out.timestamps.length).toBeLessThanOrEqual(110);
    expect(minMaxDownsample(ts, vals, 3).timestamps).toBe(ts);
  });
  it('frames check lengths and extract series', () => {
    expect(() => createColumnarDataFrame([{ name: 'a', type: 'number', values: [1] }, { name: 'b', type: 'number', values: [] }] as never)).toThrow();
    const f = createColumnarDataFrame([{ name: 't', type: 'time', values: [1, 2] }, { name: 'v', type: 'number', values: [3, 4], config: { displayName: 'V' } }] as never);
    expect(f.length).toBe(2);
    expect(extractTimeSeries(f)).toMatchObject({ timestamps: [1, 2], series: [{ name: 'V', values: [3, 4] }] });
    expect(createColumnarDataFrame([]).length).toBe(0);
  });
});
