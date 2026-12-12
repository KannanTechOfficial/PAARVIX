/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import { placeholder } from './param-style';
import type { ColumnSchema, Filter, QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';

export type Dialect = 'postgres' | 'mysql' | 'sqlite' | 'clickhouse' | 'mssql';

/** Row cap and time limit shared by every connector. Queries fetch one row past the cap to detect truncation. */
export const MAX_ROWS = 10000;
export const QUERY_TIMEOUT_MS = 30000;

export interface CompiledQuery {
  text: string;
  values: unknown[];
  labels: string[];
  /** The effective row cap. The SQL fetches one more row than this. */
  limit: number;
}

// Maps, not objects: a hostile key like 'constructor' must not resolve through the prototype chain.
const COMPARE = new Map([
  ['eq', '='],
  ['ne', '<>'],
  ['gt', '>'],
  ['gte', '>='],
  ['lt', '<'],
  ['lte', '<='],
]);
const AGGREGATES = new Map([
  ['count', 'COUNT'],
  ['sum', 'SUM'],
  ['avg', 'AVG'],
  ['min', 'MIN'],
  ['max', 'MAX'],
]);

const missing = (name: string) => new BadRequestException(`column no longer exists: ${String(name).slice(0, 64)}`);

/** Rejects a malformed request body before any database work. */
export function assertSpecShape(spec: unknown): asserts spec is QuerySpec {
  const s = spec as Record<string, unknown> | null | undefined;
  const lists = ['columns', 'filters', 'groupBy', 'aggregates', 'orderBy'];
  if (typeof s?.table !== 'string' || lists.some((k) => s[k] !== undefined && !Array.isArray(s[k]))) {
    throw new BadRequestException('This query is not valid');
  }
}

/**
 * The safety boundary for data queries. Names come only from the discovered schema,
 * identifiers are quoted, and every value is a bound parameter.
 */
export function compileQuery(
  spec: QuerySpec,
  table: TableSchema,
  dialect: Dialect,
  ctx: SecurityContext,
): CompiledQuery {
  if (spec.table !== table.name) throw missing(spec.table);

  const q = (name: string) => {
    if (dialect === 'mssql') return `[${name.replace(/]/g, ']]')}]`;
    if (dialect === 'mysql') return `\`${name.replace(/`/g, '``')}\``;
    // ClickHouse reads backslash escapes inside quoted identifiers, so both are escaped.
    if (dialect === 'clickhouse') return `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    return `"${name.replace(/"/g, '""')}"`;
  };
  const values: unknown[] = [];
  const bind = (v: unknown) => {
    values.push(v);
    return placeholder(dialect, values.length, v);
  };
  const col = (name: string): ColumnSchema => {
    const c = table.columns.find((x) => x.name === name);
    if (!c) throw missing(name);
    return c;
  };
  const ref = (name: string) => q(col(name).storageName ?? name);

  const labels: string[] = [];
  const select: string[] = [];
  const add = (expr: string, label: string) => {
    if (typeof label !== 'string' || !label || labels.includes(label)) {
      throw new BadRequestException('each output column needs a unique, non-empty name');
    }
    select.push(`${expr} AS ${q(`f${labels.length}`)}`);
    labels.push(label);
  };
  const aliasOf = new Map<string, string>();

  if (spec.aggregates?.length || spec.groupBy?.length) {
    for (const g of spec.groupBy ?? []) add(ref(g), g);
    for (const a of spec.aggregates ?? []) {
      const fn = AGGREGATES.get(a.fn);
      if (!fn) throw new BadRequestException(`unknown aggregate: ${String(a.fn).slice(0, 64)}`);
      let expr: string;
      if (!a.column) {
        if (a.fn !== 'count') throw new BadRequestException(`${a.fn} needs a column`);
        expr = 'COUNT(*)';
      } else {
        if ((a.fn === 'sum' || a.fn === 'avg') && col(a.column).type !== 'number') {
          throw new BadRequestException(`${a.fn} needs a number column`);
        }
        expr = `${fn}(${ref(a.column)})`;
      }
      aliasOf.set(a.as, q(`f${labels.length}`));
      add(expr, a.as);
    }
  } else {
    for (const c of spec.columns?.length ? spec.columns : table.columns.map((x) => x.name)) add(ref(c), c);
  }

  const where = [...(spec.filters ?? []), ...ctx.rowFilters].map((f) => condition(f, ref, bind, dialect));

  const from = table.storageName ? table.storageName.split('.').map(q).join('.') : q(table.name);
  const limit = Math.min(Math.max(Math.floor(Number(spec.limit ?? MAX_ROWS)) || MAX_ROWS, 1), MAX_ROWS);
  // SQL Server has no LIMIT: TOP goes after SELECT. One extra row tells the caller the result was truncated.
  const top = dialect === 'mssql' ? `TOP (${limit + 1}) ` : '';
  let text = `SELECT ${top}${select.join(', ')} FROM ${from}`;
  if (where.length) text += ` WHERE ${where.join(' AND ')}`;
  if (spec.groupBy?.length) text += ` GROUP BY ${spec.groupBy.map(ref).join(', ')}`;
  if (spec.orderBy?.length) {
    const order = spec.orderBy.map((o) => `${aliasOf.get(o.column) ?? ref(o.column)} ${o.dir === 'desc' ? 'DESC' : 'ASC'}`);
    text += ` ORDER BY ${order.join(', ')}`;
  }
  if (dialect !== 'mssql') text += ` LIMIT ${limit + 1}`;

  return { text, values, labels, limit };
}

function condition(f: Filter, ref: (n: string) => string, bind: (v: unknown) => string, dialect: Dialect): string {
  const c = ref(f.column);
  if (f.op === 'isNull') return `${c} IS NULL`;
  if (f.op === 'in') {
    if (!Array.isArray(f.value) || !f.value.length) throw new BadRequestException('in needs a list of values');
    return `${c} IN (${f.value.map((v) => bind(scalar(v))).join(', ')})`;
  }
  if (f.op === 'contains') {
    // In SQL Server LIKE, [ opens a character class, so it is escaped too.
    const escaped = String(scalar(f.value)).replace(dialect === 'mssql' ? /[\\%_[]/g : /[\\%_]/g, '\\$&');
    // SQLite and SQL Server have no default escape character for LIKE, so it is named.
    const escape = dialect === 'sqlite' || dialect === 'mssql' ? " ESCAPE '\\'" : '';
    return `${c} ${dialect === 'postgres' || dialect === 'clickhouse' ? 'ILIKE' : 'LIKE'} ${bind(`%${escaped}%`)}${escape}`;
  }
  const op = COMPARE.get(f.op);
  if (!op) throw new BadRequestException(`unknown filter: ${String(f.op).slice(0, 64)}`);
  return `${c} ${op} ${bind(scalar(f.value))}`;
}

/** Only plain scalars are bound: objects and arrays can expand into identifiers in some drivers, null needs isNull. */
function scalar(v: unknown): string | number | boolean {
  if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
  throw new BadRequestException('filter values must be text, numbers or true/false');
}

/** Restores display names for the generated aliases f0, f1, ... */
export function labelRows(rows: Record<string, unknown>[], labels: string[]): Record<string, unknown>[] {
  return rows.map((r) => Object.fromEntries(labels.map((l, i) => [l, r[`f${i}`]])));
}

/** Trims the extra row and reports `truncated`, so every connector applies the cap the same way. */
export function trimRows<T>(rows: T[], limit = MAX_ROWS): { rows: T[]; truncated: boolean } {
  return { rows: rows.slice(0, limit), truncated: rows.length > limit };
}

export function toQueryResult(rows: Record<string, unknown>[], compiled: CompiledQuery): QueryResult {
  const { rows: kept, truncated } = trimRows(rows, compiled.limit);
  return { fields: compiled.labels, rows: labelRows(kept, compiled.labels), truncated };
}
