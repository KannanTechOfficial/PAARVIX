/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import type { ColumnType, QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';
import { compileQuery, MAX_ROWS, QUERY_TIMEOUT_MS, labelRows, trimRows } from '../query-compiler';
import type { Connector, LoadedDatasource } from './connector';
import { cleanServerUrl, parseJson, text, withShape } from './result-shape';
import { safeFetch } from './safe-fetch';
import { assertSingleReadStatement } from './statement-guard';

/**
 * ClickHouse over its HTTP interface (port 8123, or 8443 with TLS). Every request runs with readonly=1,
 * so the server itself refuses writes, settings changes and table functions such as url() or file().
 * Time and size limits are sent as settings and enforced again here. A server on the local network must be
 * allowed in PAARVIX_CLICKHOUSE_ALLOWED_HOSTS (or PAARVIX_REST_ALLOWED_HOSTS).
 */

export const CLICKHOUSE_ALLOW_VAR = 'PAARVIX_CLICKHOUSE_ALLOWED_HOSTS';
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_COLUMNS = 50_000;

interface ChConfig {
  url: string;
  database?: string;
  user?: string;
  password?: string;
}

interface ChJson {
  meta?: { name: string; type: string }[];
  data?: Record<string, unknown>[];
}

/** Error codes that mean the query itself has a mistake: the server's own explanation helps the person fix it. */
const QUERY_MISTAKES = new Set([6, 27, 36, 41, 43, 44, 46, 47, 48, 53, 60, 62, 70, 81, 107, 179, 184, 215, 352, 386, 395, 403]);

function validate(raw: unknown): Record<string, unknown> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const url = cleanServerUrl(r.url, 'http://clickhouse:8123');
  const database = text(r.database, 200, 'Database');
  const user = text(r.user, 200, 'User') || 'default';
  const password = text(r.password, 4000, 'Password');
  return { url, user, ...(database && { database }), ...(password && { password }) };
}

/** A value in the escaped text form ClickHouse reads query parameters in. */
export function chParamValue(v: unknown): string {
  if (v === null || v === undefined) return '\\N';
  if (v instanceof Date) return v.toISOString().replace('T', ' ').replace('Z', '');
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new BadRequestException('Values must be finite numbers');
    return String(v);
  }
  if (typeof v !== 'string') throw new BadRequestException('Values must be text, numbers, dates or true/false');
  return v.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
}

const unwrap = (type: string): string => {
  const m = /^(?:Nullable|LowCardinality)\((.*)\)$/.exec(type);
  return m ? unwrap(m[1]) : type;
};

export function chColumnType(type: string): ColumnType {
  const t = unwrap(type);
  if (/^(U?Int\d+|Float\d+|Decimal|BFloat16)/.test(t)) return 'number';
  if (/^(Date|DateTime)/.test(t)) return 'date';
  if (t === 'Bool') return 'boolean';
  return 'text';
}

/** 64-bit and wider integers arrive as text so they keep every digit; they become numbers when they fit. */
function convert(json: ChJson): { fields: string[]; rows: Record<string, unknown>[] } {
  const meta = json.meta ?? [];
  const numeric = meta.filter((m) => chColumnType(m.type) === 'number').map((m) => m.name);
  const rows = (json.data ?? []).map((row) => {
    for (const k of numeric) {
      const v = row[k];
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) row[k] = Number(v);
    }
    return row;
  });
  return { fields: meta.map((m) => m.name), rows };
}

function errorOf(status: number, body: string): BadRequestException {
  if (status === 401 || status === 403) return new BadRequestException('ClickHouse refused the sign-in. Check the user and password.');
  const m = /Code:\s*(\d+)\.\s*(?:DB::Exception:\s*)?([\s\S]*)/.exec(body);
  const code = m ? Number(m[1]) : 0;
  const msg = (m?.[2] ?? '').replace(/\s*\(version [^)]*\)\s*$/, '').trim();
  if (code === 516 || code === 192 || code === 194) return new BadRequestException('ClickHouse refused the sign-in. Check the user and password.');
  if (code === 497) return new BadRequestException('This ClickHouse user may not read that. Grant it SELECT, or use another user.');
  if (code === 159) return new BadRequestException(`Query stopped after ${QUERY_TIMEOUT_MS / 1000} seconds`);
  if (code === 164) return new BadRequestException('ClickHouse refused this because the connection is read-only. Paarvix only reads data.');
  if (code === 81) return new BadRequestException('There is no database with that name on this server.');
  if (QUERY_MISTAKES.has(code)) return new BadRequestException(msg.slice(0, 300));
  if (!m) return new BadRequestException(`The server did not answer like ClickHouse (status ${status}). Check the address and port (8123, or 8443 for https).`);
  return new BadRequestException(`ClickHouse error ${code}`);
}

/** Runs one read-only statement and returns its rows as JSON. Values go as param_p1, param_p2, ... */
async function call(cfg: ChConfig, sql: string, values: unknown[] = [], settings = true): Promise<ChJson> {
  const qs = new URLSearchParams();
  if (cfg.database) qs.set('database', cfg.database);
  qs.set('readonly', '1');
  if (settings) {
    qs.set('max_execution_time', String(QUERY_TIMEOUT_MS / 1000));
    qs.set('max_result_rows', String(MAX_ROWS + 1));
    qs.set('max_result_bytes', String(MAX_BYTES));
    qs.set('result_overflow_mode', 'break');
    qs.set('date_time_output_format', 'iso');
  }
  values.forEach((v, i) => qs.set(`param_p${i + 1}`, chParamValue(v)));
  const headers: Record<string, string> = { 'content-type': 'text/plain; charset=utf-8', 'X-ClickHouse-User': cfg.user || 'default' };
  if (cfg.password) headers['X-ClickHouse-Key'] = cfg.password;
  const res = await safeFetch(`${cfg.url}/?${qs.toString()}`, {
    method: 'POST', headers, body: `${sql}\nFORMAT JSON`, maxBytes: MAX_BYTES + 1024 * 1024, timeoutMs: QUERY_TIMEOUT_MS + 5_000, allowHostsVar: CLICKHOUSE_ALLOW_VAR,
  });
  const body = res.body.toString('utf8');
  if (res.status !== 200) {
    // An account whose profile is read-only may not change limits; readonly=1 is still sent, so it stays read-only.
    if (settings && /Code:\s*164\b/.test(body) && /Cannot modify/i.test(body) && !/'readonly'/.test(body)) return call(cfg, sql, values, false);
    throw errorOf(res.status, body);
  }
  try {
    return JSON.parse(body) as ChJson;
  } catch {
    // An error can arrive after the first rows; ClickHouse then writes it into the body.
    const at = body.lastIndexOf('Code:');
    if (at >= 0) throw errorOf(500, body.slice(at));
    return parseJson(res.body, 'ClickHouse') as ChJson;
  }
}

export async function discoverClickhouse(ds: LoadedDatasource): Promise<TableSchema[]> {
  const cfg = ds.config as unknown as ChConfig;
  const where = cfg.database ? 'database = {p1:String}' : "database NOT IN ('system', 'INFORMATION_SCHEMA', 'information_schema')";
  const json = await call(
    cfg,
    `SELECT database, table, name, type FROM system.columns WHERE ${where} ORDER BY database = 'default' DESC, database, table, position LIMIT ${MAX_COLUMNS}`,
    cfg.database ? [cfg.database] : [],
  );
  const tables = new Map<string, TableSchema>();
  for (const r of json.data ?? []) {
    const db = String(r['database']);
    const table = String(r['table']);
    // compileQuery splits the stored name on dots, so names that contain one are left out.
    if (db.includes('.') || table.includes('.')) continue;
    const storageName = `${db}.${table}`;
    let t = tables.get(storageName);
    if (!t) {
      t = { name: cfg.database || db === 'default' ? table : storageName, storageName, columns: [] };
      tables.set(storageName, t);
    }
    t.columns.push({ name: String(r['name']), type: chColumnType(String(r['type'])) });
  }
  return [...tables.values()];
}

export const clickhouseConnector: Connector = {
  type: 'clickhouse',
  capabilities: { supportsRawSql: true, supportsWrite: false },
  secretFields: ['password'],
  validateConfig: validate,

  async testConnection(ds) {
    await call(ds.config as unknown as ChConfig, 'SELECT 1');
  },

  discoverSchema: discoverClickhouse,

  async query(ds, spec: QuerySpec, ctx: SecurityContext): Promise<QueryResult> {
    const table = (await discoverClickhouse(ds)).find((t) => t.name === spec.table);
    if (!table) throw new BadRequestException('table no longer exists');
    const compiled = compileQuery(spec, table, 'clickhouse', ctx);
    const out = convert(await call(ds.config as unknown as ChConfig, compiled.text, compiled.values));
    const { rows, truncated } = trimRows(out.rows, compiled.limit);
    return { fields: compiled.labels, rows: labelRows(rows, compiled.labels), truncated };
  },

  async runSql(ds, sql, values, _ctx): Promise<QueryResult> {
    const stmt = assertSingleReadStatement(sql, { starts: ['select', 'with'], backslash: true });
    // The new line keeps a closing -- comment from swallowing the bracket.
    const out = convert(await call(ds.config as unknown as ChConfig, `SELECT * FROM (\n${stmt}\n) LIMIT ${MAX_ROWS + 1}`, values));
    return withShape({ fields: out.fields, ...trimRows(out.rows) });
  },
};
