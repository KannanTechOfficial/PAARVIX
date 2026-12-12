/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import type { ColumnType, QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';
import { MAX_ROWS, QUERY_TIMEOUT_MS, trimRows } from '../query-compiler';
import type { Connector, LoadedDatasource } from './connector';
import { runMemoryQuery, toMemoryTable } from './memory-query';
import { cleanServerUrl, parseJson, text, withShape } from './result-shape';
import { safeFetch } from './safe-fetch';
import { assertSingleReadStatement } from './statement-guard';

/**
 * InfluxDB, read-only, over plain HTTP:
 *   1.x  InfluxQL through GET /query, which the server itself limits to SELECT and SHOW.
 *   2.x  InfluxQL through the same /query compatibility endpoint, with a token; the bucket is the database.
 *   3.x  SQL through /api/v3/query_sql, or InfluxQL through /api/v3/query_influxql. Both only read.
 * Flux is not supported. A server on the local network must be allowed in PAARVIX_INFLUXDB_ALLOWED_HOSTS
 * (or PAARVIX_REST_ALLOWED_HOSTS).
 */

export const INFLUX_ALLOW_VAR = 'PAARVIX_INFLUXDB_ALLOWED_HOSTS';
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_QUERY_GET = 16_000;
const MAX_MEASUREMENTS = 2_000;

type Version = '1' | '2' | '3';
type Language = 'influxql' | 'sql';
type AuthType = 'none' | 'basic' | 'token';

interface InfluxConfig {
  url: string;
  version: Version;
  database: string;
  language: Language;
  auth: { type: AuthType; username?: string };
  authSecret?: string;
}

interface InfluxSeries { name?: string; tags?: Record<string, string>; columns?: string[]; values?: unknown[][] }

function validate(raw: unknown): Record<string, unknown> {
  const r = (raw ?? {}) as Record<string, any>;
  const url = cleanServerUrl(r.url, 'http://influxdb:8086');
  const version: Version = r.version === '1' || r.version === '3' ? r.version : '2';
  const database = text(r.database, 200, 'Database');
  if (!database) throw new BadRequestException(version === '2' ? 'Enter the bucket' : 'Enter the database');
  const language: Language = version === '3' && r.language === 'sql' ? 'sql' : 'influxql';
  const a = (r.auth ?? {}) as Record<string, unknown>;
  const type = (['basic', 'token'].includes(a.type as string) ? a.type : 'none') as AuthType;
  const auth: InfluxConfig['auth'] = { type };
  if (type === 'basic') auth.username = text(a.username, 200, 'User name');
  const authSecret = text(r.authSecret, 4000, 'Secret');
  if (type !== 'none' && !authSecret) throw new BadRequestException('Enter the password or token');
  if (version === '2' && type === 'none') throw new BadRequestException('InfluxDB 2 needs an API token, or a user name and password');
  return { url, version, database, language, auth, ...(authSecret && type !== 'none' && { authSecret }) };
}

function authHeaders(cfg: InfluxConfig): Record<string, string> {
  if (cfg.auth.type === 'basic') return { authorization: `Basic ${Buffer.from(`${cfg.auth.username ?? ''}:${cfg.authSecret ?? ''}`).toString('base64')}` };
  if (cfg.auth.type === 'token') return { authorization: `${cfg.version === '3' ? 'Bearer' : 'Token'} ${cfg.authSecret ?? ''}` };
  return {};
}

/** Values for $p1, $p2 ...: dates as RFC 3339 text, which InfluxQL and InfluxDB 3 SQL compare with time. */
function namedParams(values: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  values.forEach((v, i) => {
    if (v instanceof Date) out[`p${i + 1}`] = v.toISOString();
    else if (v === null || v === undefined || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[`p${i + 1}`] = v ?? null;
    else throw new BadRequestException('Values must be text, numbers, dates or true/false');
  });
  return out;
}

function errorFrom(status: number, json: any): BadRequestException {
  if (status === 401 || status === 403) return new BadRequestException(`InfluxDB refused the request (${status}). Check the user name and password or token.`);
  if (status === 404) return new BadRequestException('Nothing answered at that address. Check it, and that the InfluxDB version is right.');
  const msg = typeof json?.error === 'string' ? json.error : typeof json?.message === 'string' ? json.message : '';
  if (/database not found|bucket .*not found|not found: database/i.test(msg)) return new BadRequestException('There is no database or bucket with that name.');
  return new BadRequestException(msg ? `The query was refused: ${msg.slice(0, 300)}` : `InfluxDB error (status ${status})`);
}

/** InfluxQL on 1.x and 2.x: one statement, read through GET so the server allows only SELECT and SHOW. */
async function influxqlV1(cfg: InfluxConfig, q: string, values: unknown[]): Promise<InfluxSeries[]> {
  if (q.length > MAX_QUERY_GET) throw new BadRequestException('This query is too long');
  const qs = new URLSearchParams({ db: cfg.database, q, epoch: 'ms' });
  if (values.length) qs.set('params', JSON.stringify(namedParams(values)));
  const res = await safeFetch(`${cfg.url}/query?${qs.toString()}`, {
    method: 'GET', headers: authHeaders(cfg), maxBytes: MAX_BYTES, timeoutMs: QUERY_TIMEOUT_MS, allowHostsVar: INFLUX_ALLOW_VAR,
  });
  const json = res.status === 401 || res.status === 403 || res.status === 404 ? null : (parseJson(res.body, 'InfluxDB') as any);
  if (res.status !== 200) throw errorFrom(res.status, json);
  if (typeof json?.error === 'string') throw errorFrom(400, json);
  const first = Array.isArray(json?.results) ? json.results[0] : undefined;
  if (typeof first?.error === 'string') throw errorFrom(400, first);
  return Array.isArray(first?.series) ? (first.series as InfluxSeries[]) : [];
}

/** InfluxDB 3: rows as a JSON list of objects. */
async function queryV3(cfg: InfluxConfig, language: Language, q: string, values: unknown[]): Promise<Record<string, unknown>[]> {
  const body = JSON.stringify({ db: cfg.database, q, format: 'json', ...(values.length && { params: namedParams(values) }) });
  const res = await safeFetch(`${cfg.url}/api/v3/query_${language}`, {
    method: 'POST', headers: { ...authHeaders(cfg), 'content-type': 'application/json' }, body, maxBytes: MAX_BYTES, timeoutMs: QUERY_TIMEOUT_MS, allowHostsVar: INFLUX_ALLOW_VAR,
  });
  let json: any = null;
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch {
    if (res.status === 200) throw new BadRequestException('The server did not answer like InfluxDB 3. Check the address and version.');
    json = { error: res.body.toString('utf8').slice(0, 300) };
  }
  if (res.status !== 200) throw errorFrom(res.status, json);
  if (!Array.isArray(json)) throw new BadRequestException('The server did not answer like InfluxDB 3. Check the address and version.');
  return json as Record<string, unknown>[];
}

const iso = (v: unknown): unknown => {
  if (typeof v === 'number') return new Date(v).toISOString();
  // InfluxDB 3 writes UTC times without a zone.
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(v)) return `${v}Z`;
  return v;
};

/**
 * InfluxQL series to rows. Several series over time (GROUP BY time and a tag) become one column per series,
 * named by its tag values, so charts draw a line each. Anything else is one row per point with the tags as columns.
 */
export function seriesToResult(series: InfluxSeries[]): QueryResult {
  if (!series.length) return { fields: [], rows: [], truncated: false };
  const cols = series[0].columns ?? [];
  const timeFirst = cols[0] === 'time';
  const wide = series.length > 1 && timeFirst && series.every((s) => (s.values?.length ?? 0) > 1 && Object.keys(s.tags ?? {}).length);
  if (wide) {
    const valueCols = cols.slice(1);
    const byTime = new Map<string, Record<string, unknown>>();
    const names: string[] = [];
    for (const s of series.slice(0, 100)) {
      const label = Object.values(s.tags ?? {}).join(', ') || s.name || 'value';
      const sc = s.columns ?? cols;
      for (const [ci, c] of sc.entries()) {
        if (ci === 0) continue;
        const name = valueCols.length > 1 ? `${label} ${c}` : label;
        if (!names.includes(name)) names.push(name);
        for (const v of s.values ?? []) {
          const t = String(iso(v[0]));
          let row = byTime.get(t);
          if (!row) byTime.set(t, (row = { time: t }));
          row[name] = v[ci] ?? null;
        }
      }
    }
    const times = [...byTime.keys()].sort();
    const rows = times.map((t) => {
      const row = byTime.get(t)!;
      for (const n of names) if (!(n in row)) row[n] = null;
      return row;
    });
    return withShape({ fields: ['time', ...names], ...trimRows(rows), truncated: rows.length > MAX_ROWS || series.length > 100 });
  }
  const tagKeys = [...new Set(series.flatMap((s) => Object.keys(s.tags ?? {})))];
  const fields = [...(series.length > 1 && !tagKeys.length ? ['name'] : []), ...tagKeys.filter((k) => !cols.includes(k)), ...cols];
  const rows: Record<string, unknown>[] = [];
  for (const s of series) {
    const sc = s.columns ?? cols;
    for (const v of s.values ?? []) {
      if (rows.length > MAX_ROWS) break;
      const row: Record<string, unknown> = {};
      if (fields[0] === 'name') row['name'] = s.name ?? '';
      for (const k of tagKeys) row[k] = s.tags?.[k] ?? '';
      sc.forEach((c, i) => (row[c] = c === 'time' ? iso(v[i]) : v[i] ?? null));
      rows.push(row);
    }
  }
  return withShape({ fields, ...trimRows(rows) });
}

function rowsToResult(list: Record<string, unknown>[]): QueryResult {
  const fields: string[] = [];
  for (const r of list.slice(0, 1000)) for (const k of Object.keys(r)) if (!fields.includes(k) && k !== 'iox::measurement') fields.push(k);
  // Time first, as charts expect.
  if (fields.includes('time')) fields.splice(0, fields.length, 'time', ...fields.filter((f) => f !== 'time'));
  const rows = list.map((r) => Object.fromEntries(fields.map((f) => [f, f === 'time' ? iso(r[f]) : r[f] ?? null])));
  return withShape({ fields, ...trimRows(rows) });
}

const influxqlName = (n: string) => `"${n.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const sqlName = (n: string) => `"${n.replace(/"/g, '""')}"`;

function arrowType(t: string): ColumnType {
  if (/^Timestamp|^Date/.test(t)) return 'date';
  if (/^(U?Int|Float|Decimal)/.test(t)) return 'number';
  if (t === 'Boolean') return 'boolean';
  return 'text';
}

export async function discoverInflux(ds: LoadedDatasource): Promise<TableSchema[]> {
  const cfg = ds.config as unknown as InfluxConfig;
  if (cfg.version === '3') {
    // information_schema answers in every 3.x setup, whichever language queries use.
    const rows = await queryV3(
      cfg, 'sql',
      "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'iox' ORDER BY table_name, ordinal_position",
      [],
    );
    const tables = new Map<string, TableSchema>();
    for (const r of rows) {
      const name = String(r['table_name']);
      let t = tables.get(name);
      if (!t) {
        if (tables.size >= MAX_MEASUREMENTS) continue;
        tables.set(name, (t = { name, columns: [] }));
      }
      t.columns.push({ name: String(r['column_name']), type: arrowType(String(r['data_type'])) });
    }
    return [...tables.values()];
  }
  const [fieldSeries, tagSeries] = await Promise.all([influxqlV1(cfg, 'SHOW FIELD KEYS', []), influxqlV1(cfg, 'SHOW TAG KEYS', [])]);
  const tags = new Map(tagSeries.map((s) => [s.name ?? '', (s.values ?? []).map((v) => String(v[0]))]));
  return fieldSeries.slice(0, MAX_MEASUREMENTS).map((s) => {
    const name = s.name ?? '';
    const fieldCols = (s.values ?? []).map((v) => ({
      name: String(v[0]),
      type: (v[1] === 'float' || v[1] === 'integer' || v[1] === 'unsigned' ? 'number' : v[1] === 'boolean' ? 'boolean' : 'text') as ColumnType,
    }));
    return { name, columns: [{ name: 'time', type: 'date' as ColumnType }, ...(tags.get(name) ?? []).map((t) => ({ name: t, type: 'text' as ColumnType })), ...fieldCols] };
  });
}

/** Checks the statement for the source's language. */
export function assertInfluxStatement(cfg: Pick<InfluxConfig, 'version' | 'language'>, q: string): string {
  if (cfg.version === '3' && cfg.language === 'sql') return assertSingleReadStatement(q, { starts: ['select', 'with'], backslash: false });
  // SELECT ... INTO writes into another measurement, so INTO is refused anywhere.
  return assertSingleReadStatement(q, { starts: ['select', 'show'], forbidden: ['into'], backslash: true });
}

async function run(cfg: InfluxConfig, q: string, values: unknown[]): Promise<QueryResult> {
  if (cfg.version === '3') {
    if (cfg.language === 'sql') return rowsToResult(await queryV3(cfg, 'sql', `SELECT * FROM (\n${q}\n) AS paarvix_q LIMIT ${MAX_ROWS + 1}`, values));
    return rowsToResult(await queryV3(cfg, 'influxql', q, values));
  }
  return seriesToResult(await influxqlV1(cfg, q, values));
}

export const influxdbConnector: Connector = {
  type: 'influxdb',
  capabilities: { supportsRawSql: true, supportsWrite: false },
  secretFields: ['authSecret'],
  validateConfig: validate,

  async testConnection(ds) {
    const cfg = ds.config as unknown as InfluxConfig;
    if (cfg.version === '3') await queryV3(cfg, 'sql', 'SELECT 1', []);
    else await influxqlV1(cfg, 'SHOW MEASUREMENTS LIMIT 1', []);
  },

  discoverSchema: discoverInflux,

  /** A builder query on a measurement: its latest points, then filtered and summarised in memory with the row rules. */
  async query(ds, spec: QuerySpec, ctx: SecurityContext): Promise<QueryResult> {
    const cfg = ds.config as unknown as InfluxConfig;
    if (!(await discoverInflux(ds)).some((t) => t.name === spec.table)) throw new BadRequestException('table no longer exists');
    const sqlish = cfg.version === '3' && cfg.language === 'sql';
    const q = `SELECT * FROM ${sqlish ? sqlName(spec.table) : influxqlName(spec.table)} ORDER BY time DESC LIMIT ${MAX_ROWS}`;
    const r = await run(cfg, q, []);
    return runMemoryQuery(toMemoryTable(spec.table, r.rows), spec, ctx);
  },

  async runSql(ds, sql, values, _ctx): Promise<QueryResult> {
    const cfg = ds.config as unknown as InfluxConfig;
    return run(cfg, assertInfluxStatement(cfg, sql), values);
  },
};
