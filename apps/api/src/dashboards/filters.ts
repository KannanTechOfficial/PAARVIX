/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import {
  type DashboardFilter, FILTER_ID, type Filter, type FilterValues, MAX_FILTER_OPTIONS, MAX_FILTER_VALUE_CHARS, MAX_FILTER_VALUES,
  MAX_FILTERS, type QuerySpec, effectiveFilterValues, promRegexValue, rateWindow, resolveDateRange, resolveTimeRange,
} from '@paarvix/shared';

const text = (v: unknown, max: number) => (v === undefined || v === null ? '' : String(v).slice(0, max));
const strings = (v: unknown, maxItems: number): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' && typeof x !== 'number')) throw new BadRequestException('Filter values must be a list of text');
  if (v.length > maxItems) throw new BadRequestException(`A filter can hold at most ${maxItems} values`);
  return v.map((x) => String(x).slice(0, MAX_FILTER_VALUE_CHARS));
};

/** Checks the filters a dashboard is saved with. Query ids are checked by the caller, like panel queries. */
export function cleanFilterConfig(raw: unknown): DashboardFilter[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new BadRequestException('Filters must be a list');
  if (raw.length > MAX_FILTERS) throw new BadRequestException(`A dashboard can have at most ${MAX_FILTERS} filters`);
  const out: DashboardFilter[] = [];
  for (const f of raw as DashboardFilter[]) {
    if (typeof f?.id !== 'string' || !FILTER_ID.test(f.id) || out.some((x) => x.id === f.id)) {
      throw new BadRequestException('Each filter needs a unique name of lower-case letters, digits and _');
    }
    if (f.type !== 'date' && f.type !== 'select') throw new BadRequestException('Unknown filter type');
    const filter: DashboardFilter = { id: f.id, label: text(f.label, 60).trim() || f.id, type: f.type };
    const column = text(f.column, 100).trim();
    if (column) filter.column = column;
    if (f.type === 'select') {
      filter.multiple = !!f.multiple;
      const options = [...new Set(strings(f.options, MAX_FILTER_OPTIONS).map((o) => o.trim()).filter(Boolean))];
      if (options.length) filter.options = options;
      if (typeof f.optionsQueryId === 'string' && f.optionsQueryId) filter.optionsQueryId = f.optionsQueryId;
      const deps = strings(f.dependsOn, MAX_FILTERS).filter((d) => d !== f.id);
      if (deps.length) filter.dependsOn = [...new Set(deps)];
    }
    const def = strings(f.defaultValue, MAX_FILTER_VALUES).filter(Boolean);
    if (def.length) {
      if (f.type === 'date' && !resolveDateRange(def[0])) throw new BadRequestException(`The default of filter "${filter.label}" is not a date range`);
      filter.defaultValue = f.type === 'date' || !filter.multiple ? def.slice(0, 1) : def;
    }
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
    // A fixed list is a promise to the author: nothing outside it is run.
    if (f.type === 'select' && f.options?.length && !f.optionsQueryId && v.some((x) => !f.options!.includes(x))) {
      throw new BadRequestException(`"${f.label}" has a value that is not one of its choices`);
    }
  }
  return values;
}

/** Builder queries: one more condition per filter whose column the table has. Values are bound by the compiler. */
export function applyFiltersToSpec(spec: QuerySpec, filters: DashboardFilter[], values: FilterValues, columns: string[], only?: string[]): QuerySpec {
  const extra: Filter[] = [];
  for (const f of filters) {
    if (only && !only.includes(f.id)) continue;
    const v = values[f.id];
    if (!f.column || !v?.length || !columns.includes(f.column)) continue;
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

const PLACEHOLDER = /\{\{\s*([a-z][a-z0-9_]{0,40}(?:\.[a-z]{1,20})?)\s*\}\}/g;

/** How a data source writes bound parameters: $1, $2 for PostgreSQL; ? for MySQL and SQLite. */
export type ParamStyle = 'postgres' | 'mysql' | 'sqlite' | 'mssql';

/** The parameter style for a data source type. Anything unknown gets PostgreSQL's. */
export function paramStyle(type: string | undefined): ParamStyle {
  return type === 'mysql' || type === 'sqlite' || type === 'mssql' ? type : 'postgres';
}

/**
 * SQL queries: replaces {{name}} placeholders with bound parameters ($1 or ?). Nothing a viewer sends
 * is ever written into the SQL text. A placeholder that names no filter is refused.
 *   {{id}}      the chosen values, one parameter each (for IN (...)); a single NULL when none
 *   {{id_set}}  true when something is chosen
 *   {{id_from}} {{id_to}}  date filters: first day, and the day after the last (compare with <)
 *   {{range.from}} {{range.to}}  the dashboard time range, as timestamps (last hour when there is none)
 */
export function bindSqlFilters(
  sql: string, filters: DashboardFilter[], values: FilterValues, dialect: ParamStyle, lenient = false,
  range?: { from: number; to: number },
): { sql: string; values: unknown[] } {
  const bound: unknown[] = [];
  const bind = (v: unknown) => {
    bound.push(v);
    if (dialect === 'postgres') return `$${bound.length}`;
    return dialect === 'mssql' ? `@p${bound.length}` : '?';
  };
  const byName = (name: string): { f: DashboardFilter; part: 'list' | 'set' | 'from' | 'to' } | null => {
    const exact = filters.find((f) => f.id === name);
    if (exact) return { f: exact, part: 'list' };
    for (const part of ['set', 'from', 'to'] as const) {
      const f = filters.find((x) => `${x.id}_${part}` === name);
      if (f) return { f, part };
    }
    return null;
  };
  const out = sql.replace(PLACEHOLDER, (_m, name: string) => {
    if (name === 'range.from' || name === 'range.to') {
      const r = range ?? resolveTimeRange(undefined)!;
      return bind(new Date(name === 'range.from' ? r.from : r.to));
    }
    if (name.includes('.')) throw new BadRequestException(`{{${name}}} is not a built-in. Use {{range.from}} or {{range.to}}.`);
    const hit = byName(name);
    // Lenient: outside a dashboard (the SQL editor) every placeholder counts as "nothing chosen".
    if (!hit && lenient) return bind(name.endsWith('_set') ? false : null);
    if (!hit) throw new BadRequestException(`{{${name}}} is not a filter on this dashboard`);
    const v = values[hit.f.id] ?? [];
    if (hit.part === 'set') return bind(v.length > 0);
    if (hit.f.type === 'date') {
      const r = resolveDateRange(v[0]);
      if (hit.part === 'to') return bind(r?.toExclusive ?? null);
      return bind(r?.from ?? null);
    }
    if (hit.part !== 'list') throw new BadRequestException(`{{${name}}} works only with date filters`);
    return v.length ? v.map((x) => bind(x)).join(', ') : bind(null);
  });
  return { sql: out, values: bound };
}

/**
 * PromQL: {{id}} becomes the filter's chosen values as an escaped regular expression (".+" when none),
 * for label=~"{{id}}". {{range.window}} becomes a rate window suited to the step. Unknown names are refused.
 */
export function bindPromFilters(expr: string, filters: DashboardFilter[], values: FilterValues, stepMs: number, lenient = false): string {
  return expr.replace(PLACEHOLDER, (_m, name: string) => {
    if (name === 'range.window') return rateWindow(stepMs);
    const f = filters.find((x) => x.id === name);
    if (!f && lenient) return '.+';
    if (!f) throw new BadRequestException(`{{${name}}} is not a filter on this dashboard`);
    return promRegexValue(values[f.id] ?? []);
  });
}
