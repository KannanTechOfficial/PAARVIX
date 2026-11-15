/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { DashboardFilter, DATE_PRESETS, effectiveFilterValues, FILTER_ID, filterValuesFromParams, resolveDateRange } from '../src/filters';

const NOW = new Date('2026-03-15T10:00:00Z');

describe('resolveDateRange', () => {
  it.each([
    ['today', '2026-03-15', '2026-03-15', '2026-03-16'],
    ['yesterday', '2026-03-14', '2026-03-14', '2026-03-15'],
    ['last_7_days', '2026-03-09', '2026-03-15', '2026-03-16'],
    ['last_30_days', '2026-02-14', '2026-03-15', '2026-03-16'],
    ['last_90_days', '2025-12-16', '2026-03-15', '2026-03-16'],
    ['this_month', '2026-03-01', '2026-03-15', '2026-03-16'],
    ['last_month', '2026-02-01', '2026-02-28', '2026-03-01'],
    ['this_year', '2026-01-01', '2026-03-15', '2026-03-16'],
    ['last_year', '2025-01-01', '2025-12-31', '2026-01-01'],
  ])('%s', (preset, from, to, toExclusive) => {
    expect(resolveDateRange(preset, NOW)).toEqual({ from, to, toExclusive });
  });

  it('covers every preset', () => {
    for (const p of DATE_PRESETS) expect(resolveDateRange(p, NOW)).not.toBeNull();
  });

  it('last_month in January rolls back a year', () => {
    expect(resolveDateRange('last_month', new Date('2026-01-10T00:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31', toExclusive: '2026-01-01' });
  });

  it('reads explicit and open-ended ranges', () => {
    expect(resolveDateRange('2026-01-01..2026-01-31')).toEqual({ from: '2026-01-01', to: '2026-01-31', toExclusive: '2026-02-01' });
    expect(resolveDateRange('2026-01-01..')).toEqual({ from: '2026-01-01', to: null, toExclusive: null });
    expect(resolveDateRange('..2026-12-31')).toEqual({ from: null, to: '2026-12-31', toExclusive: '2027-01-01' });
  });

  it.each([undefined, '', 'next_week', '2026-01-01', '..', '2026-13-45..', '01-01-2026..', "2026-01-01'; drop--.."])('refuses %p', (v) => {
    expect(resolveDateRange(v as string | undefined, NOW)).toBeNull();
  });
});

const filters: DashboardFilter[] = [
  { id: 'dept', label: 'Department', type: 'select', multiple: true, defaultValue: ['CSE'] },
  { id: 'year', label: 'Year', type: 'select', dependsOn: ['dept'] },
  { id: 'when', label: 'When', type: 'date', defaultValue: ['last_30_days', 'ignored'] },
];

describe('effectiveFilterValues', () => {
  it('uses defaults when nothing is given, one value for date and single filters', () => {
    expect(effectiveFilterValues(filters, undefined)).toEqual({ dept: ['CSE'], when: ['last_30_days'] });
  });

  it('given values win, unknown ids are dropped, singles are trimmed to one', () => {
    expect(effectiveFilterValues(filters, { dept: ['ECE', 'MECH'], year: ['1', '2'], evil: ['x'] })).toEqual({
      dept: ['ECE', 'MECH'], year: ['1'], when: ['last_30_days'],
    });
  });

  it('an explicit empty list clears the default', () => {
    expect(effectiveFilterValues(filters, { dept: [] })).toEqual({ when: ['last_30_days'] });
  });

  it('does not read inherited keys like __proto__', () => {
    const given = Object.create({ dept: ['FROM_PROTO'] });
    expect(effectiveFilterValues(filters, given).dept).toEqual(['CSE']);
  });
});

describe('filterValuesFromParams', () => {
  const params = (q: string) => {
    const u = new URLSearchParams(q);
    return (k: string) => u.getAll(k);
  };

  it('reads f.<id>, repeated for many values, ignoring other parameters', () => {
    expect(filterValuesFromParams(params('f.dept=CSE&f.dept=ECE&f.when=today&x=1&f.nope=2'), filters)).toEqual({ dept: ['CSE', 'ECE'], when: ['today'] });
  });

  it('a single empty value means cleared', () => {
    expect(filterValuesFromParams(params('f.dept='), filters)).toEqual({ dept: [] });
  });

  it('drops empty entries among real ones', () => {
    expect(filterValuesFromParams(params('f.dept=&f.dept=CSE'), filters)).toEqual({ dept: ['CSE'] });
  });
});

describe('FILTER_ID', () => {
  it.each(['dept', 'a', 'reg_no2'])('accepts %s', (s) => expect(FILTER_ID.test(s)).toBe(true));
  it.each(['Dept', '1a', '_a', 'a-b', 'a b', 'a'.repeat(31), ''])('refuses %p', (s) => expect(FILTER_ID.test(s)).toBe(false));
});
