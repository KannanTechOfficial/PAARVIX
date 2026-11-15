/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import {
  MAX_PROM_COLUMNS, MAX_PROM_EXPR, type PromQueryOptions, type QueryResult, type QuerySpec, type SecurityContext, type TableSchema,
} from '@paarvix/shared';
import type { Connector, LoadedDatasource } from './connector';
import { runMemoryQuery, toMemoryTable } from './memory-query';
import { safeFetch } from './safe-fetch';

/**
 * Prometheus and servers that speak its HTTP API (VictoriaMetrics, Thanos, Mimir, Cortex). Read-only:
 * only the query and metadata endpoints are called. Prometheus usually runs on the local network, so private
 * addresses are allowed when an administrator lists them in PAARVIX_PROMETHEUS_ALLOWED_HOSTS
 * (or PAARVIX_REST_ALLOWED_HOSTS).
 */

export const PROM_ALLOW_VAR = 'PAARVIX_PROMETHEUS_ALLOWED_HOSTS';
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_SERIES = 100;
const MAX_ROWS = 10_000;
const MAX_METRICS = 5_000;

type AuthType = 'none' | 'basic' | 'bearer';

interface PromConfig {
  url: string;
  auth: { type: AuthType; username?: string };
  authSecret?: string;
}

export interface PromRunOptions {
  /** Epoch milliseconds. */
  from: number;
  to: number;
  stepMs: number;
}

type Labels = Record<string, string>;
interface PromSeries { metric: Labels; values?: [number, string][]; value?: [number, string] }

const str = (v: unknown, max: number, what: string): string => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new BadRequestException(`${what} must be text`);
  if (v.length > max) throw new BadRequestException(`${what} is too long`);
  return v.trim();
};

function validate(raw: unknown): Record<string, unknown> {
  const r = (raw ?? {}) as Record<string, any>;
  const url = str(r.url, 2000, 'Address').replace(/\/+$/, '');
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
    if (u.username || u.password || u.search || u.hash) throw new Error();
  } catch {
    throw new BadRequestException('Enter the server address, e.g. http://prometheus:9090, without sign-in details or ?');
  }
  const a = (r.auth ?? {}) as Record<string, unknown>;
  const type = (['basic', 'bearer'].includes(a.type as string) ? a.type : 'none') as AuthType;
  const auth: PromConfig['auth'] = { type };
  if (type === 'basic') auth.username = str(a.username, 200, 'User name');
  const authSecret = str(r.authSecret, 4000, 'Secret');
  if (/[\r\n\0]/.test(authSecret)) throw new BadRequestException('Secret is not valid');
  if (type !== 'none' && !authSecret) throw new BadRequestException('Enter the password or token');
  return { url, auth, ...(authSecret && type !== 'none' && { authSecret }) };
}

async function call(cfg: PromConfig, path: string, params: Record<string, string | string[]>): Promise<any> {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) for (const x of Array.isArray(v) ? v : [v]) form.append(k, x);
  // Queries go as a form POST (long expressions fit); label value lists only answer GET.
  const get = path.startsWith('/api/v1/label/');
  const headers: Record<string, string> = get ? {} : { 'content-type': 'application/x-www-form-urlencoded' };
  if (cfg.auth.type === 'bearer') headers.authorization = `Bearer ${cfg.authSecret}`;
  if (cfg.auth.type === 'basic') headers.authorization = `Basic ${Buffer.from(`${cfg.auth.username ?? ''}:${cfg.authSecret}`).toString('base64')}`;
  const qs = form.toString();
  const res = await safeFetch(`${cfg.url}${path}${get && qs ? `?${qs}` : ''}`, {
    method: get ? 'GET' : 'POST', headers, ...(!get && { body: qs }), maxBytes: MAX_BYTES, timeoutMs: TIMEOUT_MS, allowHostsVar: PROM_ALLOW_VAR,
  });
  let json: any;
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch {
    if (res.status === 401 || res.status === 403) throw new BadRequestException(`The server refused the request (${res.status}). Check the user name and password or token.`);
    if (res.status === 404) throw new BadRequestException('Nothing answered at that address. Check it points at the Prometheus server (for Mimir, include its /prometheus path).');
    throw new BadRequestException(`The server did not answer like Prometheus (status ${res.status})`);
  }
  if (json?.status !== 'success') {
    const msg = typeof json?.error === 'string' ? json.error.slice(0, 300) : `status ${res.status}`;
    throw new BadRequestException(`The query was refused: ${msg}`);
  }
  return json.data;
}

const sec = (ms: number) => (ms / 1000).toFixed(3);
const num = (v: string): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** "{instance} {mode}" with each {label} filled in. */
function legendOf(pattern: string, m: Labels): string {
  return pattern.replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, (_x, k: string) => m[k] ?? '');
}

/** Names that tell the series apart: the labels whose values differ, or the metric name for a single series. */
function seriesNames(list: Labels[], legend?: string): string[] {
  if (legend) return list.map((m) => legendOf(legend, m) || '—');
  const keys = [...new Set(list.flatMap((m) => Object.keys(m)))].filter((k) => new Set(list.map((m) => m[k] ?? '')).size > 1);
  return list.map((m) => {
    if (!keys.length) return m['__name__'] ?? (Object.entries(m).map(([k, v]) => `${k}=${v}`).join(', ') || 'value');
    if (keys.length === 1) return m[keys[0]] ?? '—';
    return keys.filter((k) => k !== '__name__').map((k) => `${k}=${m[k] ?? ''}`).join(', ');
  });
}

/** Wide rows for charts: one row per time, one column per series. */
function matrixToResult(series: PromSeries[], legend?: string): QueryResult {
  const kept = series.slice(0, MAX_SERIES);
  const names = seriesNames(kept.map((s) => s.metric), legend);
  // Two series with the same name would overwrite each other, so later ones get a number.
  const seen = new Map<string, number>();
  const unique = names.map((n) => {
    const c = (seen.get(n) ?? 0) + 1;
    seen.set(n, c);
    return c === 1 ? n : `${n} (${c})`;
  });
  const byTime = new Map<number, Record<string, unknown>>();
  kept.forEach((s, i) => {
    for (const [t, v] of s.values ?? []) {
      let row = byTime.get(t);
      if (!row) byTime.set(t, (row = { time: new Date(t * 1000).toISOString() }));
      row[unique[i]] = num(v);
    }
  });
  const times = [...byTime.keys()].sort((a, b) => a - b);
  const rows = times.slice(0, MAX_ROWS).map((t) => {
    const row = byTime.get(t)!;
    for (const n of unique) if (!(n in row)) row[n] = null;
    return row;
  });
  return { fields: ['time', ...unique], rows, truncated: series.length > MAX_SERIES || times.length > MAX_ROWS, timeSeries: true };
}

const mapped = (v: number | null, map?: Record<string, string>) => (v !== null && map && map[String(v)] !== undefined ? map[String(v)] : v);

/** One row per series: its labels as columns, then the value. */
function vectorRows(series: PromSeries[], opts: PromQueryOptions): { fields: string[]; rows: Record<string, unknown>[] } {
  const valueName = opts.valueName || 'value';
  const labelKeys = opts.labels?.length
    ? opts.labels
    : [...new Set(series.flatMap((s) => Object.keys(s.metric)))].filter((k) => k !== '__name__' || series.length === 1).sort();
  const rows = series.slice(0, MAX_ROWS).map((s) => {
    const row: Record<string, unknown> = {};
    for (const k of labelKeys) row[k] = s.metric[k] ?? '';
    row[valueName] = mapped(s.value ? num(s.value[1]) : null, opts.valueMap);
    return row;
  });
  return { fields: [...labelKeys.filter((k) => k !== valueName), valueName], rows };
}

function cleanOptions(raw: unknown): PromQueryOptions {
  const r = (raw ?? {}) as Record<string, any>;
  const map = (m: unknown) => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(m as Record<string, unknown>).slice(0, 20)) out[String(k).slice(0, 40)] = String(v).slice(0, 40);
    return Object.keys(out).length ? out : undefined;
  };
  const label = /^[a-zA-Z_][a-zA-Z0-9_]{0,99}$/;
  const opts: PromQueryOptions = { mode: r.mode === 'instant' ? 'instant' : 'range' };
  if (typeof r.legend === 'string' && r.legend.trim()) opts.legend = r.legend.trim().slice(0, 200);
  if (typeof r.valueName === 'string' && r.valueName.trim()) opts.valueName = r.valueName.trim().slice(0, 100);
  opts.valueMap = map(r.valueMap);
  if (Array.isArray(r.labels)) opts.labels = r.labels.filter((l: unknown) => typeof l === 'string' && label.test(l)).slice(0, 20);
  if (typeof r.joinLabel === 'string' && label.test(r.joinLabel)) opts.joinLabel = r.joinLabel;
  if (Array.isArray(r.columns)) {
    if (r.columns.length > MAX_PROM_COLUMNS) throw new BadRequestException(`At most ${MAX_PROM_COLUMNS} extra columns`);
    opts.columns = r.columns.map((c: any) => {
      const as = String(c?.as ?? '').trim().slice(0, 100);
      const expr = String(c?.expr ?? '').trim();
      if (!as || !expr) throw new BadRequestException('Each extra column needs a name and an expression');
      if (expr.length > MAX_PROM_EXPR) throw new BadRequestException('An expression is too long');
      return { as, expr, valueMap: map(c?.valueMap) };
    });
    if (opts.columns?.length && !opts.joinLabel) throw new BadRequestException('Choose the label the extra columns are joined on');
  }
  for (const k of Object.keys(opts) as (keyof PromQueryOptions)[]) if (opts[k] === undefined) delete opts[k];
  return opts;
}

export const promOptions = cleanOptions;

export function assertPromExpr(expr: unknown): string {
  const e = String(expr ?? '').trim();
  if (!e) throw new BadRequestException('Write a PromQL expression first');
  if (e.length > MAX_PROM_EXPR) throw new BadRequestException('This expression is too long');
  return e;
}

/** Runs a PromQL expression. Range: chart rows. Instant: one row per series at the end of the window. */
export async function runPromql(ds: LoadedDatasource, expr: string, rawOpts: unknown, run: PromRunOptions): Promise<QueryResult> {
  const cfg = ds.config as unknown as PromConfig;
  const opts = cleanOptions(rawOpts);
  if (opts.mode === 'range') {
    const data = await call(cfg, '/api/v1/query_range', { query: expr, start: sec(run.from), end: sec(run.to), step: `${Math.max(1, Math.round(run.stepMs / 1000))}s` });
    if (data?.resultType !== 'matrix') throw new BadRequestException('A range query must return series over time');
    return matrixToResult(data.result as PromSeries[], opts.legend);
  }
  const at = sec(run.to);
  const data = await call(cfg, '/api/v1/query', { query: expr, time: at });
  if (data?.resultType === 'scalar' || data?.resultType === 'string') {
    const name = opts.valueName || 'value';
    return { fields: [name], rows: [{ [name]: mapped(num(data.result[1]), opts.valueMap) }], truncated: false };
  }
  const series = (data?.result ?? []) as PromSeries[];
  const out = vectorRows(series, opts);
  if (opts.columns?.length && opts.joinLabel) {
    const key = opts.joinLabel;
    for (const col of opts.columns) {
      const extra = await call(cfg, '/api/v1/query', { query: col.expr, time: at });
      const byKey = new Map<string, number | null>();
      for (const s of (extra?.result ?? []) as PromSeries[]) if (s.metric?.[key] !== undefined && s.value) byKey.set(s.metric[key], num(s.value[1]));
      for (const row of out.rows) row[col.as] = mapped(byKey.get(String(row[key] ?? '')) ?? null, col.valueMap);
      out.fields.push(col.as);
    }
  }
  return { ...out, truncated: series.length > MAX_ROWS };
}

/** Metric names, label names and label values, for the editor's suggestions and the metric picker. */
export async function promLookup(ds: LoadedDatasource, kind: string, metric?: string, label?: string): Promise<string[]> {
  const cfg = ds.config as unknown as PromConfig;
  const match: Record<string, string> = metric && /^[a-zA-Z_:][a-zA-Z0-9_:]{0,199}$/.test(metric) ? { 'match[]': metric } : {};
  let list: unknown;
  if (kind === 'metrics') list = await call(cfg, '/api/v1/label/__name__/values', {});
  else if (kind === 'labels') list = await call(cfg, '/api/v1/labels', match);
  else if (kind === 'values') {
    if (!label || !/^[a-zA-Z_][a-zA-Z0-9_]{0,99}$/.test(label)) throw new BadRequestException('Choose a label');
    list = await call(cfg, `/api/v1/label/${label}/values`, match);
  } else throw new BadRequestException('Unknown lookup');
  return Array.isArray(list) ? (list as unknown[]).map(String).slice(0, MAX_METRICS) : [];
}

export const prometheusConnector: Connector = {
  type: 'prometheus',
  capabilities: { supportsRawSql: false, supportsWrite: false },
  secretFields: ['authSecret'],
  validateConfig: validate,

  async testConnection(ds) {
    await call(ds.config as unknown as PromConfig, '/api/v1/query', { query: 'vector(1)' });
  },

  /** One table per metric, so the metric list shows like tables. Labels come from promLookup. */
  async discoverSchema(ds): Promise<TableSchema[]> {
    const names = await promLookup(ds, 'metrics');
    return names.map((name) => ({ name, columns: [{ name: 'time', type: 'date' }, { name: 'value', type: 'number' }] }));
  },

  /** A builder query on a metric: its latest values with labels, then filtered and summarised in memory. */
  async query(ds, spec: QuerySpec, ctx: SecurityContext): Promise<QueryResult> {
    if (!/^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(spec.table)) throw new BadRequestException('Unknown metric');
    const now = Date.now();
    const r = await runPromql(ds, spec.table, { mode: 'instant' }, { from: now - 300_000, to: now, stepMs: 60_000 });
    return runMemoryQuery(toMemoryTable(spec.table, r.rows), spec, ctx);
  },
};
