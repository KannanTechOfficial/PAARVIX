/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import {
  ADHOC_KEY, ALL_VALUE, AUTO_INTERVAL, type AdhocCondition, type BuiltinValues, type DashboardFilter, DEFAULT_INTERVALS, FILTER_ID, FILTER_SORTS,
  FILTER_TYPES, type Filter, type FilterValues, MAX_ADHOC_CONDITIONS, MAX_FILTER_OPTIONS, MAX_FILTER_VALUE_CHARS, MAX_FILTER_VALUES,
  MAX_FILTERS, type QuerySpec, autoStepMs, effectiveFilterValues, intervalSeconds, intervalText, parseAdhoc, promRegexValue, rateWindow,
  resolveDateRange, resolveTimeRange,
} from '@paarvix/shared';

/** The longest regular expression an author may give a dropdown, to keep matching cheap. */
export const MAX_FILTER_REGEX = 200;

const text = (v: unknown, max: number) => (v === undefined || v === null ? '' : String(v).slice(0, max));
const strings = (v: unknown, maxItems: number): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' && typeof x !== 'number')) throw new BadRequestException('Filter values must be a list of text');
  if (v.length > maxItems) throw new BadRequestException(`A filter can hold at most ${maxItems} values`);
  return v.map((x) => String(x).slice(0, MAX_FILTER_VALUE_CHARS));
};

/** Checks the filters a dashboard is saved with. Query ids and data source ids are checked by the caller. */
export function cleanFilterConfig(raw: unknown): DashboardFilter[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new BadRequestException('Filters must be a list');
  if (raw.length > MAX_FILTERS) throw new BadRequestException(`A dashboard can have at most ${MAX_FILTERS} filters`);
  const out: DashboardFilter[] = [];
  for (const f of raw as DashboardFilter[]) {
    if (typeof f?.id !== 'string' || !FILTER_ID.test(f.id) || out.some((x) => x.id === f.id)) {
      throw new BadRequestException('Each filter needs a unique name of lower-case letters, digits and _');
    }
    if (!FILTER_TYPES.includes(f.type)) throw new BadRequestException('Unknown filter type');
    const filter: DashboardFilter = { id: f.id, label: text(f.label, 60).trim() || f.id, type: f.type };
    const column = text(f.column, 100).trim();
    if (column && (f.type === 'date' || f.type === 'select' || f.type === 'text' || f.type === 'constant')) filter.column = column;
    if (f.type === 'select') {
      filter.multiple = !!f.multiple;
      const options = [...new Set(strings(f.options, MAX_FILTER_OPTIONS).map((o) => o.trim()).filter(Boolean))];
      if (options.length) filter.options = options;
      if (typeof f.optionsQueryId === 'string' && f.optionsQueryId) filter.optionsQueryId = f.optionsQueryId;
      const deps = strings(f.dependsOn, MAX_FILTERS).filter((d) => d !== f.id);
      if (deps.length) filter.dependsOn = [...new Set(deps)];
      if (f.includeAll) filter.includeAll = true;
      const allValue = text(f.allValue, MAX_FILTER_VALUE_CHARS);
      if (f.includeAll && allValue) filter.allValue = allValue;
      const regex = text(f.regex, MAX_FILTER_REGEX + 1);
      if (regex) {
        if (regex.length > MAX_FILTER_REGEX) throw new BadRequestException(`Filter "${filter.label}": the pattern is too long`);
        try {
          new RegExp(regex);
        } catch {
          throw new BadRequestException(`Filter "${filter.label}": the pattern is not a valid regular expression`);
        }
        filter.regex = regex;
      }
      if (f.sort) {
        if (!FILTER_SORTS.includes(f.sort)) throw new BadRequestException(`Filter "${filter.label}": unknown order`);
        filter.sort = f.sort;
      }
    }
    if (f.type === 'interval') {
      const list = [...new Set(strings(f.intervals, 20).map((o) => o.trim()).filter(Boolean))];
      if (list.some((x) => intervalSeconds(x) === null)) throw new BadRequestException(`Filter "${filter.label}": intervals are written like 30s, 5m, 1h, 1d or 1w`);
      filter.intervals = list.length ? list : [...DEFAULT_INTERVALS];
      filter.autoInterval = f.autoInterval !== false;
    }
    if (f.type === 'datasource') {
      const t = text(f.sourceType, 40).trim();
      if (!/^[a-z][a-z0-9_-]{0,39}$/.test(t)) throw new BadRequestException(`Filter "${filter.label}" needs the type of data source to choose among`);
      filter.sourceType = t;
      // The ids are checked by the caller: only sources of this type that the saving person may use.
      const ids = [...new Set(strings(f.options, 50).map((o) => o.trim()).filter(Boolean))];
      if (ids.length) filter.options = ids;
    }
    if (f.type === 'adhoc') {
      const keys = [...new Set(strings(f.options, 100).map((o) => o.trim()).filter(Boolean))];
      if (!keys.length) throw new BadRequestException(`Filter "${filter.label}" needs the list of columns or labels a viewer may filter on`);
      if (keys.some((k) => !ADHOC_KEY.test(k))) throw new BadRequestException(`Filter "${filter.label}": each key must be letters, digits and _, not starting with a digit`);
      filter.options = keys;
    }
    const def = strings(f.defaultValue, MAX_FILTER_VALUES).filter(Boolean);
    if (def.length) {
      if (f.type === 'date' && !resolveDateRange(def[0])) throw new BadRequestException(`The default of filter "${filter.label}" is not a date range`);
      if (f.type === 'interval' && def[0] !== AUTO_INTERVAL && !filter.intervals!.includes(def[0])) {
        throw new BadRequestException(`The default of filter "${filter.label}" is not one of its intervals`);
      }
      if (f.type === 'adhoc') {
        filter.defaultValue = def.slice(0, MAX_ADHOC_CONDITIONS).map((d) => {
          const c = parseAdhoc(d);
          if (!c || !filter.options!.includes(c.key)) throw new BadRequestException(`The default of filter "${filter.label}" is not a valid condition`);
          return d;
        });
      } else if (f.type !== 'datasource') {
        filter.defaultValue = f.type === 'select' && filter.multiple ? def : def.slice(0, 1);
      } else {
        filter.defaultValue = def.slice(0, 1);
      }
    }
    if (f.type === 'constant' && !filter.defaultValue?.length) throw new BadRequestException(`Constant "${filter.label}" needs a value`);
    out.push(filter);
  }
  for (const f of out) {
    for (const d of f.dependsOn ?? []) {
      if (!out.some((x) => x.id === d)) throw new BadRequestException(`Filter "${f.label}" depends on a filter that does not exist`);
    }
  }
  // Cascades must not loop, or a choice could never settle.
  const visiting = new Set<string>();
  const done = new Set<string>();
  const walk = (id: string) => {
    if (done.has(id)) return;
    if (visiting.has(id)) throw new BadRequestException('Filters cannot depend on each other in a circle');
    visiting.add(id);
    for (const d of out.find((x) => x.id === id)?.dependsOn ?? []) walk(d);
    visiting.delete(id);
    done.add(id);
  };
  out.forEach((f) => walk(f.id));
  return out;
}

/** Checks values sent by a viewer and fills in defaults. Unknown filters are ignored, bad values refused. */
export function cleanFilterValues(raw: unknown, filters: DashboardFilter[]): FilterValues {
  const given: FilterValues = {};
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException('Filter values are not valid');
    for (const f of filters) {
      if (!Object.prototype.hasOwnProperty.call(raw, f.id)) continue;
      given[f.id] = strings((raw as Record<string, unknown>)[f.id], MAX_FILTER_VALUES).filter((v) => v !== '');
    }
  }
  const values = effectiveFilterValues(filters, given);
  for (const f of filters) {
    const v = values[f.id];
    if (!v?.length) continue;
    if (f.type === 'date' && !resolveDateRange(v[0])) throw new BadRequestException(`"${f.label}" is not a date range`);
    if (f.type === 'select') {
      // A fixed list is a promise to the author: nothing outside it is run.
      const allowed = (x: string) => f.options!.includes(x) || (!!f.includeAll && x === ALL_VALUE);
      if (f.options?.length && !f.optionsQueryId && v.some((x) => !allowed(x))) {
        throw new BadRequestException(`"${f.label}" has a value that is not one of its choices`);
      }
      if (v.includes(ALL_VALUE)) values[f.id] = f.includeAll ? [ALL_VALUE] : v.filter((x) => x !== ALL_VALUE);
    }
    if (f.type === 'interval' && v[0] !== AUTO_INTERVAL && !(f.intervals ?? []).includes(v[0])) throw new BadRequestException(`"${f.label}" is not one of its intervals`);
    if (f.type === 'datasource' && !(f.options ?? []).includes(v[0])) throw new BadRequestException(`"${f.label}" is not one of its data sources`);
    if (f.type === 'adhoc') {
      if (v.length > MAX_ADHOC_CONDITIONS) throw new BadRequestException(`"${f.label}" can hold at most ${MAX_ADHOC_CONDITIONS} conditions`);
      for (const x of v) {
        const c = parseAdhoc(x);
        if (!c || !(f.options ?? []).includes(c.key)) throw new BadRequestException(`"${f.label}" has a condition on a column it does not allow`);
      }
    }
  }
  return values;
}

const SPEC_OP: Record<AdhocCondition['op'], Filter['op']> = { eq: 'eq', ne: 'ne', lt: 'lt', gt: 'gt', lte: 'lte', gte: 'gte', contains: 'contains' };

/** An ad hoc filter's conditions, each checked against the author's key list. Anything else is dropped. */
export function adhocConditions(f: DashboardFilter, v: string[] | undefined): AdhocCondition[] {
  if (f.type !== 'adhoc') return [];
  return (v ?? [])
    .map(parseAdhoc)
    .filter((c): c is AdhocCondition => !!c && (f.options ?? []).includes(c.key) && ADHOC_KEY.test(c.key))
    .slice(0, MAX_ADHOC_CONDITIONS);
}

/** Builder queries: one more condition per filter whose column the table has. Values are bound by the compiler. */
export function applyFiltersToSpec(spec: QuerySpec, filters: DashboardFilter[], values: FilterValues, columns: string[], only?: string[]): QuerySpec {
  const extra: Filter[] = [];
  for (const f of filters) {
    if (only && !only.includes(f.id)) continue;
    const v = values[f.id];
    if (f.type === 'adhoc') {
      for (const c of adhocConditions(f, v)) if (columns.includes(c.key)) extra.push({ column: c.key, op: SPEC_OP[c.op], value: c.value });
      continue;
    }
    if (f.type === 'interval' || f.type === 'datasource') continue;
    if (!f.column || !v?.length || !columns.includes(f.column)) continue;
    // "All" narrows nothing in a builder query.
    if (f.type === 'select' && v[0] === ALL_VALUE) continue;
    if (f.type === 'date') {
      const r = resolveDateRange(v[0]);
      if (r?.from) extra.push({ column: f.column, op: 'gte', value: r.from });
      if (r?.toExclusive) extra.push({ column: f.column, op: 'lt', value: r.toExclusive });
    } else {
      extra.push(v.length === 1 ? { column: f.column, op: 'eq', value: v[0] } : { column: f.column, op: 'in', value: v });
    }
  }
  return extra.length ? { ...spec, filters: [...(spec.filters ?? []), ...extra] } : spec;
}

/** What a select, text or constant filter puts in {{id}}, and whether it counts as chosen. "All" uses the custom all-value, else narrows nothing. */
function chosen(f: DashboardFilter, v: string[]): { list: string[]; set: boolean } {
  if (f.type === 'select' && v[0] === ALL_VALUE) return f.allValue ? { list: [f.allValue], set: true } : { list: [], set: false };
  return { list: v, set: v.length > 0 };
}

/** The interval in force: the viewer's pick, else the default, else auto. Auto follows the time range and panel width. */
export function intervalOf(f: DashboardFilter, v: string[] | undefined, range: { from: number; to: number }, widthPx = 1000): string {
  const pick = v?.[0] ?? f.defaultValue?.[0] ?? (f.autoInterval !== false ? AUTO_INTERVAL : f.intervals?.[0]);
  if (pick && pick !== AUTO_INTERVAL && intervalSeconds(pick) !== null) return pick;
  return autoInterval(range, widthPx);
}

export const autoInterval = (range: { from: number; to: number }, widthPx = 1000) => intervalText(Math.round(autoStepMs(range.to - range.from, widthPx) / 1000));

/** How a data source writes bound parameters: $1, $2 for PostgreSQL; ? for MySQL and SQLite. */
export type ParamStyle = 'postgres' | 'mysql' | 'sqlite';

/** The parameter style for a data source type. Anything unknown gets PostgreSQL's. */
export function paramStyle(type: string | undefined): ParamStyle {
  return type === 'mysql' || type === 'sqlite' ? type : 'postgres';
}

/** Quotes a column name. It must pass ADHOC_KEY (letters, digits, _), so no quote character can ever be inside. */
export function quoteIdent(name: string, dialect: ParamStyle): string {
  if (!ADHOC_KEY.test(name)) throw new BadRequestException('A filter names a column that is not allowed');
  return dialect === 'mysql' ? '`' + name + '`' : `"${name}"`;
}

/** LIKE pattern for "contains": %, _ and the escape character "!" are escaped, so the value matches only itself. */
export const likePattern = (v: string) => `%${v.replace(/[!%_]/g, (c) => `!${c}`)}%`;

const SQL_OP: Record<Exclude<AdhocCondition['op'], 'contains'>, string> = { eq: '=', ne: '<>', lt: '<', gt: '>', lte: '<=', gte: '>=' };

/**
 * Ad hoc conditions as one SQL condition: ("dept" = $1 AND "year" >= $2), or 1=1 when there are none.
 * Column names come only from the author's list and pass ADHOC_KEY; every value is a bound parameter.
 * Nothing a viewer types is ever written into the SQL text.
 */
export function adhocSql(conds: AdhocCondition[], dialect: ParamStyle, bind: (v: unknown) => string): string {
  if (!conds.length) return '1=1';
  const parts = conds.map((c) => {
    const col = quoteIdent(c.key, dialect);
    if (c.op === 'contains') return `CAST(${col} AS ${dialect === 'mysql' ? 'CHAR' : 'TEXT'}) LIKE ${bind(likePattern(c.value))} ESCAPE '!'`;
    return `${col} ${SQL_OP[c.op]} ${bind(c.value)}`;
  });
  return `(${parts.join(' AND ')})`;
}

/** The inside of a PromQL string literal: backslashes, quotes and line breaks escaped. */
export function promString(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

/** Ad hoc conditions as PromQL label matchers, for metric{job="x",{{id}}}. Comparisons other than equals and contains are refused. */
export function adhocProm(conds: AdhocCondition[]): string {
  return conds
    .map((c) => {
      if (!ADHOC_KEY.test(c.key)) throw new BadRequestException('A filter names a label that is not allowed');
      if (c.op === 'eq') return `${c.key}="${promString(c.value)}"`;
      if (c.op === 'ne') return `${c.key}!="${promString(c.value)}"`;
      if (c.op === 'contains') return `${c.key}=~".*${promRegexValue([c.value])}.*"`;
      throw new BadRequestException('Prometheus labels can be compared only with equals, not equals or contains');
    })
    .join(',');
}

/** What a panel run knows beside the filter values. */
export interface RunExtras {
  /** Panel width, for the auto interval. */
  widthPx?: number;
  builtins?: BuiltinValues;
}

const PLACEHOLDER = /\{\{\s*([a-z][a-z0-9_]{0,40}(?:\.[a-z][a-z_]{0,19})?)\s*\}\}/g;

/** Built-ins with a text or number value, shared by SQL and PromQL. Null when the name is not one. */
function builtinValue(name: string, range: { from: number; to: number }, extras: RunExtras): { v: unknown } | null {
  switch (name) {
    case 'range.interval': return { v: autoInterval(range, extras.widthPx) };
    case 'range.interval_seconds': return { v: intervalSeconds(autoInterval(range, extras.widthPx)) };
    case 'dashboard.name': return { v: extras.builtins?.dashboardName ?? '' };
    case 'user.name': return { v: extras.builtins?.userName ?? '' };
    case 'user.login': return { v: extras.builtins?.userLogin ?? '' };
  }
  return null;
}

const BUILTIN_HELP = 'Built-ins are {{range.from}}, {{range.to}}, {{range.interval}}, {{range.interval_seconds}}, {{dashboard.name}}, {{user.name}} and {{user.login}}.';

/**
 * SQL queries: replaces {{name}} placeholders with bound parameters ($1 or ?). Nothing a viewer sends
 * is ever written into the SQL text. A placeholder that names no filter is refused.
 *   {{id}}      the chosen values, one parameter each (for IN (...)); a single NULL when none
 *   {{id_set}}  true when something is chosen
 *   {{id_from}} {{id_to}}  date filters: first day, and the day after the last (compare with <)
 *   {{id_seconds}}  interval filters: the interval in seconds
 *   {{id}} of an ad hoc filter: a whole condition, e.g. ("dept" = $1 AND "year" > $2), or 1=1
 *   {{range.from}} {{range.to}}  the dashboard time range, as timestamps (last hour when there is none)
 *   {{range.interval}} {{dashboard.name}} {{user.name}} {{user.login}}  see BUILTIN_PLACEHOLDERS
 */
export function bindSqlFilters(
  sql: string, filters: DashboardFilter[], values: FilterValues, dialect: ParamStyle, lenient = false,
  range?: { from: number; to: number }, extras: RunExtras = {},
): { sql: string; values: unknown[] } {
  const bound: unknown[] = [];
  const bind = (v: unknown) => {
    bound.push(v);
    return dialect === 'postgres' ? `$${bound.length}` : '?';
  };
  const window = range ?? resolveTimeRange(undefined)!;
  const byName = (name: string): { f: DashboardFilter; part: 'list' | 'set' | 'from' | 'to' | 'seconds' } | null => {
    const exact = filters.find((f) => f.id === name);
    if (exact) return { f: exact, part: 'list' };
    for (const part of ['set', 'from', 'to', 'seconds'] as const) {
      const f = filters.find((x) => `${x.id}_${part}` === name);
      if (f) return { f, part };
    }
    return null;
  };
  const out = sql.replace(PLACEHOLDER, (_m, name: string) => {
    if (name === 'range.from' || name === 'range.to') return bind(new Date(name === 'range.from' ? window.from : window.to));
    if (name.includes('.')) {
      const b = builtinValue(name, window, extras);
      if (!b) throw new BadRequestException(`{{${name}}} is not a built-in. ${BUILTIN_HELP}`);
      return bind(b.v);
    }
    const hit = byName(name);
    // Lenient: outside a dashboard (the SQL editor) every placeholder counts as "nothing chosen".
    if (!hit && lenient) return name.endsWith('_set') ? bind(false) : bind(null);
    if (!hit) throw new BadRequestException(`{{${name}}} is not a filter on this dashboard`);
    const { f, part } = hit;
    const v = values[f.id] ?? [];
    if (f.type === 'adhoc') {
      if (part === 'set') return bind(adhocConditions(f, v).length > 0);
      if (part !== 'list') throw new BadRequestException(`{{${name}}} does not work with ad hoc filters`);
      return adhocSql(adhocConditions(f, v), dialect, bind);
    }
    if (f.type === 'interval') {
      const iv = intervalOf(f, v, window, extras.widthPx);
      if (part === 'set') return bind(true);
      if (part === 'seconds') return bind(intervalSeconds(iv));
      if (part !== 'list') throw new BadRequestException(`{{${name}}} works only with date filters`);
      return bind(iv);
    }
    if (part === 'seconds') throw new BadRequestException(`{{${name}}} works only with interval filters`);
    if (f.type === 'date') {
      if (part === 'set') return bind(v.length > 0);
      const r = resolveDateRange(v[0]);
      if (part === 'to') return bind(r?.toExclusive ?? null);
      return bind(r?.from ?? null);
    }
    if (part === 'from' || part === 'to') throw new BadRequestException(`{{${name}}} works only with date filters`);
    const c = chosen(f, v);
    if (part === 'set') return bind(c.set);
    return c.list.length ? c.list.map((x) => bind(x)).join(', ') : bind(null);
  });
  return { sql: out, values: bound };
}

/**
 * PromQL: {{id}} becomes the filter's chosen values as an escaped regular expression (".+" when none),
 * for label=~"{{id}}". Interval filters and {{range.interval}} become a duration such as 5m; ad hoc
 * filters become label matchers. {{range.window}} becomes a rate window suited to the step.
 * Text built-ins are regex-escaped like values. Unknown names are refused.
 */
export function bindPromFilters(
  expr: string, filters: DashboardFilter[], values: FilterValues, stepMs: number, lenient = false,
  range?: { from: number; to: number }, extras: RunExtras = {},
): string {
  const window = range ?? resolveTimeRange(undefined)!;
  return expr.replace(PLACEHOLDER, (_m, name: string) => {
    if (name === 'range.window') return rateWindow(stepMs);
    if (name.includes('.')) {
      const b = builtinValue(name, window, extras);
      if (!b) throw new BadRequestException(`{{${name}}} is not a built-in for PromQL`);
      return typeof b.v === 'number' ? String(b.v) : name === 'range.interval' ? String(b.v) : promRegexValue([String(b.v)]);
    }
    const f = filters.find((x) => x.id === name);
    if (!f && lenient) return '.+';
    if (!f) throw new BadRequestException(`{{${name}}} is not a filter on this dashboard`);
    const v = values[f.id] ?? [];
    if (f.type === 'interval') return intervalOf(f, v, window, extras.widthPx);
    if (f.type === 'adhoc') return adhocProm(adhocConditions(f, v));
    if (f.type === 'datasource') throw new BadRequestException(`{{${name}}} picks a data source and cannot be written into a query`);
    if (f.type === 'select' && v[0] === ALL_VALUE) return f.allValue ? promString(f.allValue) : '.+';
    return promRegexValue(v);
  });
}
