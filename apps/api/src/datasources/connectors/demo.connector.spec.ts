/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { SecurityContext } from '@paarvix/shared';
import { demoConnector, demoRows, timeline } from './demo.connector';

const ctx: SecurityContext = { userId: 'u1', role: 'viewer', permissions: [], tenantId: null, rowFilters: [] };
const ds = (config: Record<string, unknown>) => ({ id: 'd', type: 'demo', config });
const HOUR = 3_600_000;
const run = { from: Date.UTC(2026, 5, 1), to: Date.UTC(2026, 5, 1) + 6 * HOUR, stepMs: 60_000 };

describe('demo data', () => {
  it('is the same for the same seed, and different for another seed', () => {
    const a = demoRows('random_walk', { seed: 7, series: 2 }, run);
    expect(demoRows('random_walk', { seed: 7, series: 2 }, run)).toEqual(a);
    expect(demoRows('random_walk', { seed: 8, series: 2 }, run)).not.toEqual(a);
    expect(Object.keys(a[0])).toEqual(['time', 'series_1', 'series_2']);
  });

  it('gives a point the same value whatever range it is asked in', () => {
    const wide = demoRows('server_metrics', { seed: 1, series: 3 }, run);
    const narrow = demoRows('server_metrics', { seed: 1, series: 3 }, { ...run, from: run.from + 2 * HOUR, to: run.from + 3 * HOUR });
    const at = (rows: typeof wide) => rows.find((r) => (r.time as Date).getTime() === run.from + 2 * HOUR + 30 * 60_000 && r.host === 'db-1');
    expect(at(narrow)).toEqual(at(wide));
  });

  it('puts points on the step inside the range and caps their number', () => {
    const t = timeline(run);
    expect(t.length).toBe(361);
    expect(t.every((x) => x % 60_000 === 0 && x >= run.from && x <= run.to)).toBe(true);
    expect(timeline({ from: 0, to: 365 * 24 * HOUR, stepMs: 1000 }).length).toBeLessThanOrEqual(2000);
  });

  it('applies filters and row rules, and marks wide tables as time series', async () => {
    const res = await demoConnector.query(ds({ seed: 1 }), { table: 'server_metrics', columns: ['host'] }, { ...ctx, rowFilters: [{ column: 'host', op: 'eq', value: 'web-2' }] }, run);
    expect(res.rows.length).toBeGreaterThan(0);
    expect(res.rows.every((r) => r.host === 'web-2')).toBe(true);
    const walk = await demoConnector.query(ds({}), { table: 'random_walk' }, ctx, run);
    expect(walk.timeSeries).toBe(true);
    expect(walk.fields).toEqual(['time', 'series_1', 'series_2', 'series_3']);
  });

  it('has a fixed year of sales', async () => {
    const res = await demoConnector.query(ds({ seed: 3 }), { table: 'sales', aggregates: [{ fn: 'count', as: 'n' }] }, ctx);
    expect(res.rows[0].n).toBe(600);
  });
});
