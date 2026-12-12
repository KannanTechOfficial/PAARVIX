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
export type DashboardFilterType = 'date' | 'select' | 'text' | 'constant' | 'interval' | 'datasource' | 'adhoc';

export const FILTER_TYPES: readonly DashboardFilterType[] = ['date', 'select', 'text', 'constant', 'interval', 'datasource', 'adhoc'];

/** How a dropdown orders its choices. Absent: as given. */
export type FilterSort = 'asc' | 'desc' | 'num-asc' | 'num-desc';
export const FILTER_SORTS: readonly FilterSort[] = ['asc', 'desc', 'num-asc', 'num-desc'];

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
  /** Used when the address has no value. Date: a preset or "from..to". Select: the chosen values. Constant: the value, always. */
  defaultValue?: string[];
  /** Select: offer an "All" choice (ALL_VALUE in the address). */
  includeAll?: boolean;
  /** Select: what {{id}} becomes when "All" is chosen, e.g. "%". Absent: "All" means no narrowing. */
  allValue?: string;
  /** Select, query-driven: keep only choices matching this regular expression; a capture group becomes the choice. */
  regex?: string;
  /** Select: the order of the choices. */
  sort?: FilterSort;
  /** Interval: the steps offered, e.g. ["1m", "5m", "1h"]. */
  intervals?: string[];
  /** Interval: also offer "auto", worked out from the time range and panel width. */
  autoInterval?: boolean;
  /** Data source picker: the type of source to choose among (e.g. "postgres"). The choices are kept in `options` as source ids. */
  sourceType?: string;
}

/** Values as they travel: filter id to the chosen values. A date filter holds one entry. */
export type FilterValues = Record<string, string[]>;

export const MAX_FILTERS = 10;
export const MAX_FILTER_OPTIONS = 500;
export const MAX_FILTER_VALUES = 100;
export const MAX_FILTER_VALUE_CHARS = 200;
export const FILTER_ID = /^[a-z][a-z0-9_]{0,29}$/;

/** The address value for "All" in a dropdown that offers it. */
export const ALL_VALUE = '$all';
/** The interval value worked out from the time range. */
export const AUTO_INTERVAL = 'auto';
export const DEFAULT_INTERVALS = ['1m', '5m', '10m', '30m', '1h', '6h', '12h', '1d', '7d'] as const;
export const INTERVAL_TEXT = /^(\d{1,4})([smhdw])$/;
const INTERVAL_UNIT_S: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 };

/** "5m" to 300, or null when not an interval. */
export function intervalSeconds(text: string | undefined): number | null {
  const m = INTERVAL_TEXT.exec(text ?? '');
  return m && Number(m[1]) > 0 ? Number(m[1]) * INTERVAL_UNIT_S[m[2]] : null;
}

/** Seconds as the shortest whole interval text: 300 to "5m". */
export function intervalText(seconds: number): string {
  for (const [u, s] of [['w', 604_800], ['d', 86_400], ['h', 3600], ['m', 60]] as const) if (seconds >= s && seconds % s === 0) return `${seconds / s}${u}`;
  return `${Math.max(1, Math.round(seconds))}s`;
}

/**
 * Ad hoc filters: the viewer adds "key operator value" conditions. Each travels as one address value
 * "key|op|value". Keys must be on the author's list (the filter's options), so only known columns or
 * labels are ever named; values are always bound as parameters.
 */
export const ADHOC_OPS = ['eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'contains'] as const;
export type AdhocOp = (typeof ADHOC_OPS)[number];
export interface AdhocCondition { key: string; op: AdhocOp; value: string }
/** A key that is safe to quote as a SQL column or use as a Prometheus label. */
export const ADHOC_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
export const MAX_ADHOC_CONDITIONS = 10;

export function parseAdhoc(raw: string): AdhocCondition | null {
  const a = raw.indexOf('|');
  const b = a < 0 ? -1 : raw.indexOf('|', a + 1);
  if (a < 0 || b < 0) return null;
  const key = raw.slice(0, a), op = raw.slice(a + 1, b) as AdhocOp, value = raw.slice(b + 1);
  if (!ADHOC_KEY.test(key) || !(ADHOC_OPS as readonly string[]).includes(op)) return null;
  return { key, op, value };
}

export const adhocText = (c: AdhocCondition): string => `${c.key}|${c.op}|${c.value}`;

/** Sorts and narrows a dropdown's choices: regex first (a capture group becomes the choice), then the order. */
export function refineOptions(list: readonly string[], regex?: string, sort?: FilterSort): string[] {
  let out = [...list];
  if (regex) {
    let re: RegExp;
    try {
      re = new RegExp(regex);
    } catch {
      return out;
    }
    const seen = new Set<string>();
    out = [];
    for (const o of list) {
      const m = re.exec(o);
      if (!m) continue;
      const v = m[1] ?? m[0];
      if (v && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    }
  }
  const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : Number.POSITIVE_INFINITY);
  if (sort === 'asc') out.sort((a, b) => a.localeCompare(b));
  else if (sort === 'desc') out.sort((a, b) => b.localeCompare(a));
  else if (sort === 'num-asc') out.sort((a, b) => num(a) - num(b) || a.localeCompare(b));
  else if (sort === 'num-desc') out.sort((a, b) => num(b) - num(a) || a.localeCompare(b));
  return out;
}

/** Filters shown in the filter bar: constants are hidden. */
export const visibleFilters = (filters: readonly DashboardFilter[]): DashboardFilter[] => filters.filter((f) => f.type !== 'constant');

/** Filters with a single value. */
export const isSingleValue = (f: DashboardFilter): boolean => f.type !== 'adhoc' && (f.type !== 'select' || !f.multiple);

export const DATE_PRESETS = [
  'today', 'yesterday', 'last_7_days', 'last_30_days', 'last_90_days', 'this_month', 'last_month', 'this_year', 'last_year',
  'this_fiscal_year', 'last_fiscal_year', 'this_fiscal_quarter', 'last_fiscal_quarter',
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
    // Indian financial year: 1 April to 31 March. Quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar.
    case 'this_fiscal_year': {
      const fy = m >= 3 ? y : y - 1;
      return range(utc(fy, 3, 1), today);
    }
    case 'last_fiscal_year': {
      const fy = (m >= 3 ? y : y - 1) - 1;
      return range(utc(fy, 3, 1), utc(fy + 1, 2, 31));
    }
    case 'this_fiscal_quarter':
    case 'last_fiscal_quarter': {
      // Months since the financial year began, rounded down to the quarter.
      const qStart = m - (((m - 3) % 3) + 3) % 3;
      const start = utc(y, qStart - (value === 'last_fiscal_quarter' ? 3 : 0), 1);
      if (value === 'this_fiscal_quarter') return range(start, today);
      return range(start, utc(start.getUTCFullYear(), start.getUTCMonth() + 3, 0));
    }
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
    // A constant is the author's value; nothing in the address changes it.
    const v = f.type !== 'constant' && given && Object.prototype.hasOwnProperty.call(given, f.id) ? given[f.id] : f.defaultValue;
    if (v?.length) out[f.id] = isSingleValue(f) ? v.slice(0, 1) : v.slice(0, f.type === 'adhoc' ? MAX_ADHOC_CONDITIONS : MAX_FILTER_VALUES);
  }
  return out;
}

/** Reads f.<id> entries from address parameters. */
export function filterValuesFromParams(get: (key: string) => string[], filters: DashboardFilter[]): FilterValues {
  const out: FilterValues = {};
  for (const f of filters) {
    if (f.type === 'constant') continue;
    const v = get(`f.${f.id}`);
    if (v.length) out[f.id] = v.filter((x) => x !== '');
    // An explicit empty value means "cleared", so the default does not come back.
    if (v.length === 1 && v[0] === '') out[f.id] = [];
  }
  return out;
}
