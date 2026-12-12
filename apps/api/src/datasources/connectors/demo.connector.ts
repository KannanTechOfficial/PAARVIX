/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import {
  type ColumnSchema, type DemoConfig, type DemoTable, type QueryResult, type QuerySpec, type SecurityContext, type TableSchema,
  DEMO_TABLES, autoStepMs, configProblem, demoConfigSchema,
} from '@paarvix/shared';
import { MAX_ROWS } from '../query-compiler';
import type { Connector, LoadedDatasource, QueryRunOptions } from './connector';
import { type MemoryTable, type Row, runMemoryQuery } from './memory-query';

/**
 * Built-in sample data. No service to reach and nothing to set up: every row is computed on the server.
 *
 * Time tables (random_walk, sine_wave, server_metrics, service_status, logs) follow the dashboard time range and step.
 * A value depends only on the seed and its own timestamp, never on the range asked for, so moving or zooming the
 * range shows the same line. The sales table is a fixed year of orders (2026), the same for the same seed.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DEFAULT_RANGE = HOUR;
/** Never more than this many points per series, whatever the range and step. */
const MAX_POINTS = 2_000;

const HOSTS = ['web-1', 'web-2', 'db-1'];
const SERVICES = ['api', 'worker', 'database', 'payments'];
const REGIONS: [string, string[]][] = [
  ['Tamil Nadu', ['Chennai', 'Coimbatore', 'Madurai']],
  ['Karnataka', ['Bengaluru', 'Mysuru']],
  ['Kerala', ['Kochi', 'Thiruvananthapuram']],
  ['Maharashtra', ['Mumbai', 'Pune']],
  ['Telangana', ['Hyderabad']],
  ['Delhi', ['New Delhi']],
];
const PRODUCTS: [string, string, number][] = [
  ['Stationery', 'Notebook pack', 180], ['Stationery', 'Gel pens (10)', 120], ['Stationery', 'Geometry box', 250],
  ['Electronics', 'Scientific calculator', 1150], ['Electronics', 'USB drive 64 GB', 520], ['Electronics', 'Headphones', 1499],
  ['Books', 'Engineering maths', 640], ['Books', 'Tamil literature reader', 380], ['Books', 'Physics guide', 560],
  ['Uniform', 'Lab coat', 450], ['Uniform', 'Sports T-shirt', 399],
];

const col = (name: string, type: ColumnSchema['type']): ColumnSchema => ({ name, type });

function schemas(series: number): TableSchema[] {
  const tables: Record<DemoTable, ColumnSchema[]> = {
    random_walk: [col('time', 'date'), ...Array.from({ length: series }, (_x, i) => col(`series_${i + 1}`, 'number'))],
    sine_wave: [col('time', 'date'), col('sine', 'number'), col('cosine', 'number'), col('noisy', 'number'), col('daily', 'number')],
    server_metrics: [
      col('time', 'date'), col('host', 'text'), col('up', 'number'), col('cpu_pct', 'number'), col('memory_pct', 'number'),
      col('disk_pct', 'number'), col('requests_per_s', 'number'), col('latency_ms', 'number'),
    ],
    service_status: [col('time', 'date'), col('service', 'text'), col('state', 'text'), col('state_code', 'number')],
    logs: [col('time', 'date'), col('level', 'text'), col('service', 'text'), col('message', 'text'), col('duration_ms', 'number')],
    sales: [
      col('order_id', 'text'), col('order_date', 'date'), col('region', 'text'), col('city', 'text'), col('channel', 'text'),
      col('category', 'text'), col('product', 'text'), col('quantity', 'number'), col('unit_price', 'number'), col('revenue', 'number'),
    ],
  };
  return DEMO_TABLES.map((name) => ({ name, columns: tables[name] }));
}

/** A number in [0, 1) from any list of integers. The same inputs always give the same number. */
export function unit(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    // Both halves of large integers (timestamps) take part.
    for (const x of [p | 0, Math.floor(p / 4294967296) | 0]) {
      h = Math.imul(h ^ x, 0x01000193);
      h ^= h >>> 15;
      h = Math.imul(h, 0x2c1b3c6d);
      h ^= h >>> 12;
    }
  }
  h = Math.imul(h ^ (h >>> 16), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Smooth noise in [-1, 1] over absolute time: random heights at each multiple of `scale`, eased between them. */
function noise(seed: number, key: number, scale: number, t: number): number {
  const x = t / scale;
  const k = Math.floor(x);
  const f = x - k;
  const ease = f * f * (3 - 2 * f);
  const a = unit(seed, key, scale, k) * 2 - 1;
  const b = unit(seed, key, scale, k + 1) * 2 - 1;
  return a + (b - a) * ease;
}

/** Wanders like a random walk at every zoom level: noise at several time scales added together. */
function walk(seed: number, key: number, t: number): number {
  const scales: [number, number][] = [[5 * MINUTE, 1.5], [30 * MINUTE, 3], [3 * HOUR, 6], [DAY, 10], [7 * DAY, 14]];
  return scales.reduce((sum, [scale, amp]) => sum + amp * noise(seed, key, scale, t), 0);
}

const round = (v: number, places = 2) => Math.round(v * 10 ** places) / 10 ** places;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Daily rhythm in [0, 1], peaking mid-afternoon in India (UTC+5:30). */
const daytime = (t: number) => (1 - Math.cos((2 * Math.PI * (t + 5.5 * HOUR - 3 * HOUR)) / DAY)) / 2;

/** Timestamps on whole multiples of the step inside the range. The step grows if the range would need too many points. */
export function timeline(run: QueryRunOptions, perStep = 1): number[] {
  const span = Math.max(0, run.to - run.from);
  const budget = Math.max(1, Math.floor(Math.min(MAX_POINTS, MAX_ROWS / perStep)));
  let step = Math.max(1000, Math.floor(run.stepMs) || 1000);
  if (span / step > budget) step = Math.ceil(span / budget / step) * step;
  const out: number[] = [];
  for (let t = Math.ceil(run.from / step) * step; t <= run.to && out.length < budget; t += step) out.push(t);
  return out;
}

function stateOf(seed: number, service: number, t: number): [string, number] {
  const v = noise(seed, 500 + service, 20 * MINUTE, t) + 0.4 * noise(seed, 600 + service, 3 * HOUR, t);
  if (v < -0.95) return ['Down', 2];
  if (v < -0.6) return ['Warning', 1];
  return ['OK', 0];
}

const LOG_LINES: Record<string, string[]> = {
  info: ['GET /api/dashboards 200', 'GET /api/students 200', 'POST /api/attendance 201', 'User signed in', 'Report emailed', 'Cache refreshed'],
  warn: ['Slow query on attendance', 'Retrying payment callback', 'Disk usage above 80%', 'Queue is filling up'],
  error: ['Payment gateway timed out', 'Database connection reset', 'POST /api/fees 500', 'Email could not be sent'],
  debug: ['Plan cached', 'Health check passed'],
};

/** The rows of one demo table. Pure: the same seed, series count and range give the same rows. */
export function demoRows(table: DemoTable, cfg: DemoConfig, run: QueryRunOptions): Row[] {
  const seed = cfg.seed;
  switch (table) {
    case 'random_walk':
      return timeline(run).map((t) => {
        const row: Row = { time: new Date(t) };
        for (let s = 1; s <= cfg.series; s++) row[`series_${s}`] = round(30 + 40 * unit(seed, s, 7) + walk(seed, s, t));
        return row;
      });
    case 'sine_wave':
      return timeline(run).map((t) => {
        const phase = (2 * Math.PI * t) / HOUR;
        return {
          time: new Date(t),
          sine: round(50 + 40 * Math.sin(phase)),
          cosine: round(50 + 40 * Math.cos(phase)),
          noisy: round(50 + 40 * Math.sin(phase) + 12 * (unit(seed, 31, t) * 2 - 1)),
          daily: round(100 * daytime(t)),
        };
      });
    case 'server_metrics': {
      const rows: Row[] = [];
      for (const t of timeline(run, HOSTS.length)) {
        HOSTS.forEach((host, h) => {
          const busy = daytime(t);
          const down = unit(seed, 900 + h, Math.floor(t / (10 * MINUTE))) < 0.01;
          const cpu = clamp(18 + 45 * busy + 6 * walk(seed, 100 + h, t) / 5, 1, 99);
          rows.push({
            time: new Date(t),
            host,
            up: down ? 0 : 1,
            cpu_pct: down ? null : round(cpu, 1),
            memory_pct: down ? null : round(clamp(48 + 10 * h + walk(seed, 200 + h, t) / 3, 5, 98), 1),
            // Fills slowly over each 30 days, then a clean-up empties it again.
            disk_pct: round(35 + 10 * h + 1.5 * ((t / DAY + 7 * h) % 30), 1),
            requests_per_s: down ? 0 : round(clamp(40 + 160 * busy + 8 * walk(seed, 300 + h, t), 0, 1000), 0),
            latency_ms: down ? null : round(clamp(60 + 2.2 * cpu + 4 * walk(seed, 400 + h, t), 5, 5000), 0),
          });
        });
      }
      return rows;
    }
    case 'service_status': {
      const rows: Row[] = [];
      for (const t of timeline(run, SERVICES.length)) {
        SERVICES.forEach((service, s) => {
          const [state, code] = stateOf(seed, s, t);
          rows.push({ time: new Date(t), service, state, state_code: code });
        });
      }
      return rows;
    }
    case 'logs': {
      const rows: Row[] = [];
      const slots = timeline(run, 3);
      const step = slots.length > 1 ? slots[1] - slots[0] : Math.max(1000, run.stepMs);
      for (const slot of slots) {
        const count = Math.floor(unit(seed, 41, slot) * 4); // 0 to 3 lines per step
        for (let i = 0; i < count; i++) {
          const t = slot + Math.floor(unit(seed, 42, slot, i) * step);
          if (t < run.from || t > run.to) continue;
          const r = unit(seed, 43, slot, i);
          const level = r < 0.03 ? 'debug' : r < 0.12 ? 'error' : r < 0.3 ? 'warn' : 'info';
          const lines = LOG_LINES[level];
          const service = SERVICES[Math.floor(unit(seed, 44, slot, i) * SERVICES.length)];
          const base = level === 'warn' ? 600 : level === 'error' ? 1500 : 40;
          rows.push({
            time: new Date(t), level, service,
            message: lines[Math.floor(unit(seed, 45, slot, i) * lines.length)],
            duration_ms: Math.round(base + unit(seed, 46, slot, i) * base * 2),
          });
        }
      }
      return rows;
    }
    case 'sales': {
      const rows: Row[] = [];
      const start = Date.UTC(2026, 0, 1);
      for (let i = 0; i < 600; i++) {
        const [region, cities] = REGIONS[Math.floor(unit(seed, 61, i) * REGIONS.length)];
        const [category, product, price] = PRODUCTS[Math.floor(unit(seed, 62, i) * PRODUCTS.length)];
        // More orders in June to August (the new academic year) than in the rest of the year.
        const d = unit(seed, 63, i);
        const day = Math.floor(d < 0.35 ? 151 + unit(seed, 64, i) * 92 : unit(seed, 64, i) * 365);
        const quantity = 1 + Math.floor(unit(seed, 65, i) ** 2 * 12);
        rows.push({
          order_id: `SO-${String(10001 + i)}`,
          order_date: new Date(start + day * DAY),
          region,
          city: cities[Math.floor(unit(seed, 66, i) * cities.length)],
          channel: unit(seed, 67, i) < 0.55 ? 'Online' : 'Store',
          category,
          product,
          quantity,
          unit_price: price,
          revenue: quantity * price,
        });
      }
      return rows.sort((a, b) => (a.order_date as Date).getTime() - (b.order_date as Date).getTime());
    }
  }
}

function config(ds: LoadedDatasource): DemoConfig {
  const parsed = demoConfigSchema.safeParse(ds.config ?? {});
  return parsed.success ? parsed.data : { seed: 1, series: 3 };
}

export const demoConnector: Connector = {
  type: 'demo',
  capabilities: { supportsRawSql: false, supportsWrite: false },
  secretFields: [],

  validateConfig(raw) {
    const parsed = demoConfigSchema.safeParse(raw ?? {});
    if (!parsed.success) throw new BadRequestException(configProblem(parsed.error));
    return parsed.data;
  },

  async testConnection() {
    // Nothing to reach.
  },

  async discoverSchema(ds) {
    return schemas(config(ds).series);
  },

  async query(ds, spec: QuerySpec, ctx: SecurityContext, run?: QueryRunOptions): Promise<QueryResult> {
    const cfg = config(ds);
    const schema = schemas(cfg.series).find((t) => t.name === spec.table);
    if (!schema) throw new BadRequestException('table no longer exists');
    const now = Date.now();
    const range = run && Number.isFinite(run.from) && Number.isFinite(run.to) && run.to > run.from
      ? run
      : { from: now - DEFAULT_RANGE, to: now, stepMs: autoStepMs(DEFAULT_RANGE) };
    const table: MemoryTable = { schema, rows: demoRows(schema.name as DemoTable, cfg, range) };
    // Filters and row rules are applied here, like every other in-memory source.
    const result = runMemoryQuery(table, spec, ctx);
    // A plain pick of time and number columns is a time series: charts draw every column as a line.
    const wide = (spec.table === 'random_walk' || spec.table === 'sine_wave') && !spec.groupBy?.length && !spec.aggregates?.length && result.fields[0] === 'time';
    return wide ? { ...result, timeSeries: true } : result;
  },
};
