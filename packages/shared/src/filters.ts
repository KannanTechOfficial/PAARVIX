/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Dashboard filters (variables). The author adds them once; viewers pick values in the filter bar,
 * the values travel in the address, and the server turns them into bound parameters.
 *
 * - Builder queries: a filter with a `column` adds a condition to every panel whose table has that column.
 * - SQL queries: write {{id}} (a list of values, for IN (...)), {{id_set}} (true when something is chosen),
 *   and for date filters {{id_from}} and {{id_to}}. Every placeholder becomes a bound parameter, never text.
 */
export type DashboardFilterType = 'date' | 'select';

export interface DashboardFilter {
  /** Lower-case name, used in the address (f.<id>) and in SQL placeholders. */
  id: string;
  label: string;
  type: DashboardFilterType;
  /** Builder queries: the column this filter narrows. */
  column?: string;
  /** Select: more than one value may be chosen. */
  multiple?: boolean;
  /** Select: a fixed list of choices. */
  options?: string[];
  /** Select: choices are the first column of this saved query. */
  optionsQueryId?: string;
  /** Cascading: the choices are narrowed by these filters' values first. */
  dependsOn?: string[];
  /** Used when the address has no value. Date: a preset or "from..to". Select: the chosen values. */
  defaultValue?: string[];
}

/** Values as they travel: filter id to the chosen values. A date filter holds one entry. */
export type FilterValues = Record<string, string[]>;

export const MAX_FILTERS = 10;
export const MAX_FILTER_OPTIONS = 500;
export const MAX_FILTER_VALUES = 100;
export const MAX_FILTER_VALUE_CHARS = 200;
export const FILTER_ID = /^[a-z][a-z0-9_]{0,29}$/;

export const DATE_PRESETS = [
  'today', 'yesterday', 'last_7_days', 'last_30_days', 'last_90_days', 'this_month', 'last_month', 'this_year', 'last_year',
] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, dd: number) => new Date(Date.UTC(y, m, dd));

/**
 * Turns a date filter value into an inclusive range of days (YYYY-MM-DD). `to` is exclusive in the
 * returned `toExclusive`, which is what a query compares against, so a whole last day is included.
 * Returns null for an empty or unreadable value.
 */
export function resolveDateRange(value: string | undefined, now = new Date()): { from: string | null; to: string | null; toExclusive: string | null } | null {
  if (!value) return null;
  const today = utc(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const plus = (d: Date, n: number) => utc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n);
  const range = (from: Date, to: Date) => ({ from: day(from), to: day(to), toExclusive: day(plus(to, 1)) });
  const y = today.getUTCFullYear(), m = today.getUTCMonth();
  switch (value) {
    case 'today': return range(today, today);
    case 'yesterday': return range(plus(today, -1), plus(today, -1));
    case 'last_7_days': return range(plus(today, -6), today);
    case 'last_30_days': return range(plus(today, -29), today);
    case 'last_90_days': return range(plus(today, -89), today);
    case 'this_month': return range(utc(y, m, 1), today);
    case 'last_month': return range(utc(y, m - 1, 1), utc(y, m, 0));
    case 'this_year': return range(utc(y, 0, 1), today);
    case 'last_year': return range(utc(y - 1, 0, 1), utc(y - 1, 11, 31));
  }
  const [a, b] = value.split('..');
  if (b === undefined) return null;
  const ok = (s: string) => s === '' || (ISO_DAY.test(s) && !Number.isNaN(Date.parse(s)));
  if (!ok(a) || !ok(b) || (!a && !b)) return null;
  const to = b ? new Date(`${b}T00:00:00Z`) : null;
  return { from: a || null, to: b || null, toExclusive: to ? day(plus(to, 1)) : null };
}

/** The values in force: what the address says, else each filter's default. Unknown ids are dropped. */
export function effectiveFilterValues(filters: DashboardFilter[], given: FilterValues | undefined): FilterValues {
  const out: FilterValues = {};
  for (const f of filters) {
    const v = given && Object.prototype.hasOwnProperty.call(given, f.id) ? given[f.id] : f.defaultValue;
    if (v?.length) out[f.id] = f.type === 'date' || !f.multiple ? v.slice(0, 1) : v;
  }
  return out;
}

/** Reads f.<id> entries from address parameters. */
export function filterValuesFromParams(get: (key: string) => string[], filters: DashboardFilter[]): FilterValues {
  const out: FilterValues = {};
  for (const f of filters) {
    const v = get(`f.${f.id}`);
    if (v.length) out[f.id] = v.filter((x) => x !== '');
    // An explicit empty value means "cleared", so the default does not come back.
    if (v.length === 1 && v[0] === '') out[f.id] = [];
  }
  return out;
}
