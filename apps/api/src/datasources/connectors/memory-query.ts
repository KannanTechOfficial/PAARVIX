/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import type { ColumnSchema, ColumnType, Filter, QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';
import { ColumnTracker, normalise } from '../import/infer';
import { MAX_ROWS, trimRows } from '../query-compiler';

export type Row = Record<string, unknown>;

/** A table held in memory: rows fetched from an API or pasted JSON, already converted to their column types. */
export interface MemoryTable {
  schema: TableSchema;
  rows: Row[];
}

const MAX_KEYS = 500;

/** Nested objects become `a.b` columns; arrays are kept as JSON text. */
function flatten(value: unknown, prefix = '', out: Row = {}): Row {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
    for (const [k, v] of Object.entries(value as Row)) {
      if (Object.keys(out).length >= MAX_KEYS) break;
      flatten(v, prefix ? `${prefix}.${k}` : k, out);
    }
  } else {
    out[prefix || 'value'] = Array.isArray(value) ? JSON.stringify(value) : value;
  }
  return out;
}

/** Builds a typed table from any list of JSON values. Column order follows first appearance. */
export function toMemoryTable(name: string, items: unknown[]): MemoryTable {
  const flat = items.map((i) => flatten(i));
  const names: string[] = [];
  const seen = new Set<string>();
  for (const r of flat) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k) && names.length < MAX_KEYS) {
        seen.add(k);
        names.push(k);
      }
    }
  }
  const types: ColumnType[] = names.map((n) => {
    const t = new ColumnTracker();
    for (const r of flat) t.add(r[n]);
    return t.type();
  });
  const columns: ColumnSchema[] = names.map((n, i) => ({ name: n, type: types[i] }));
  const rows = flat.map((r) => Object.fromEntries(names.map((n, i) => [n, normalise(r[n], types[i])])));
  return { schema: { name, columns, rowCount: rows.length }, rows };
}

const comparable = (v: unknown, type: ColumnType): number | string | boolean | null => {
  if (v === null || v === undefined) return null;
  if (type === 'number') return typeof v === 'number' ? v : Number(v);
  if (type === 'date') return v instanceof Date ? v.getTime() : (normalise(String(v), 'date') as Date | null)?.getTime() ?? Date.parse(String(v));
  if (type === 'boolean') return typeof v === 'boolean' ? v : String(v).toLowerCase() === 'true';
  return String(v);
};

function scalar(v: unknown): string | number | boolean {
  if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
  throw new BadRequestException('filter values must be text, numbers or true/false');
}

function matcher(f: Filter, col: ColumnSchema): (r: Row) => boolean {
  const get = (r: Row) => comparable(r[col.name], col.type);
  switch (f.op) {
    case 'isNull':
      return (r) => r[col.name] === null || r[col.name] === undefined;
    case 'in': {
      if (!Array.isArray(f.value) || !f.value.length) throw new BadRequestException('in needs a list of values');
      const set = new Set((f.value as unknown[]).map((v) => comparable(scalar(v), col.type)));
      return (r) => set.has(get(r));
    }
    case 'contains': {
      const needle = String(scalar(f.value)).toLowerCase();
      return (r) => r[col.name] !== null && r[col.name] !== undefined && String(r[col.name]).toLowerCase().includes(needle);
    }
    default: {
      const want = comparable(scalar(f.value), col.type);
      const test: Record<string, (a: any, b: any) => boolean> = {
        eq: (a, b) => a === b,
        ne: (a, b) => a !== b,
        gt: (a, b) => a > b,
        gte: (a, b) => a >= b,
        lt: (a, b) => a < b,
        lte: (a, b) => a <= b,
      };
      if (!Object.prototype.hasOwnProperty.call(test, f.op)) throw new BadRequestException(`unknown filter: ${String(f.op).slice(0, 64)}`);
      const fn = test[f.op];
      // Like SQL, a missing value never matches a comparison.
      return (r) => {
        const v = get(r);
        return v !== null && want !== null && fn(v, want);
      };
    }
  }
}

/** Runs a QuerySpec over rows in memory with the same rules as the SQL compiler, row filters included. */
export function runMemoryQuery(table: MemoryTable, spec: QuerySpec, ctx: SecurityContext): QueryResult {
  if (spec.table !== table.schema.name) throw new BadRequestException('table no longer exists');
  const col = (name: string): ColumnSchema => {
    const c = table.schema.columns.find((x) => x.name === name);
    if (!c) throw new BadRequestException(`column no longer exists: ${String(name).slice(0, 64)}`);
    return c;
  };
  const tests = [...(spec.filters ?? []), ...ctx.rowFilters].map((f) => matcher(f, col(f.column)));
  let rows = table.rows.filter((r) => tests.every((t) => t(r)));

  const labels: string[] = [];
  const label = (l: string) => {
    if (typeof l !== 'string' || !l || labels.includes(l)) throw new BadRequestException('each output column needs a unique, non-empty name');
    labels.push(l);
  };

  let out: Row[];
  if (spec.aggregates?.length || spec.groupBy?.length) {
    const groupBy = spec.groupBy ?? [];
    groupBy.forEach((g) => (col(g), label(g)));
    const aggs = (spec.aggregates ?? []).map((a) => {
      if (!['count', 'sum', 'avg', 'min', 'max'].includes(a.fn)) throw new BadRequestException(`unknown aggregate: ${String(a.fn).slice(0, 64)}`);
      if (!a.column && a.fn !== 'count') throw new BadRequestException(`${a.fn} needs a column`);
      if (a.column && (a.fn === 'sum' || a.fn === 'avg') && col(a.column).type !== 'number') throw new BadRequestException(`${a.fn} needs a number column`);
      if (a.column) col(a.column);
      label(a.as);
      return a;
    });
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const key = JSON.stringify(groupBy.map((g) => r[g] ?? null));
      const list = groups.get(key);
      if (list) list.push(r);
      else groups.set(key, [r]);
    }
    if (!groupBy.length && !groups.size) groups.set('[]', []);
    out = [...groups.values()].map((list) => {
      const o: Row = {};
      for (const g of groupBy) o[g] = list[0]?.[g] ?? null;
      for (const a of aggs) {
        const vals = a.column ? list.map((r) => r[a.column!]).filter((v) => v !== null && v !== undefined) : list;
        if (a.fn === 'count') o[a.as] = vals.length;
        else if (!vals.length) o[a.as] = null;
        else if (a.fn === 'sum' || a.fn === 'avg') {
          const sum = (vals as number[]).reduce((s, v) => s + Number(v), 0);
          o[a.as] = a.fn === 'sum' ? sum : sum / vals.length;
        } else {
          const key = (v: unknown) => (v instanceof Date ? v.getTime() : (v as number | string));
          o[a.as] = vals.reduce((m, v) => ((a.fn === 'min' ? key(v) < key(m) : key(v) > key(m)) ? v : m));
        }
      }
      return o;
    });
  } else {
    const names = spec.columns?.length ? spec.columns : table.schema.columns.map((c) => c.name);
    names.forEach((n) => (col(n), label(n)));
    out = rows.map((r) => Object.fromEntries(names.map((n) => [n, r[n] ?? null])));
  }
  rows = [];

  if (spec.orderBy?.length) {
    for (const o of spec.orderBy) if (!labels.includes(o.column)) col(o.column);
    const key = (v: unknown) => (v instanceof Date ? v.getTime() : v);
    out.sort((a, b) => {
      for (const o of spec.orderBy!) {
        const x = key(a[o.column]);
        const y = key(b[o.column]);
        if (x === y) continue;
        // Nulls last when ascending, as in PostgreSQL.
        const cmp = x === null || x === undefined ? 1 : y === null || y === undefined ? -1 : (x as number) < (y as number) ? -1 : 1;
        return o.dir === 'desc' ? -cmp : cmp;
      }
      return 0;
    });
  }
  const limit = Math.min(Math.max(Math.floor(Number(spec.limit ?? MAX_ROWS)) || MAX_ROWS, 1), MAX_ROWS);
  return { fields: labels, ...trimRows(out, limit) };
}
