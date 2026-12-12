/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { QueryResult, SecurityContext } from '@paarvix/shared';
import { DatasourcesService } from '../datasources/datasources.service';
import { queryCacheKey, stableStringify } from './cache-key';
import { QueryCacheService, cacheBudgetBytes } from './query-cache.service';
import { MemoryQueryCacheStore } from './query-cache.store';
import { snapLiveRange } from './time-window';

const result = (rows: Record<string, unknown>[] = [{ n: 1 }]): QueryResult => ({ fields: Object.keys(rows[0] ?? {}), rows, truncated: false });
const ctx = (over: Partial<SecurityContext> = {}): SecurityContext => ({
  userId: 'u1', role: 'hod', permissions: [], attributes: {}, tenantId: null, rowFilters: [], ...over,
});
const key = (over: Partial<Parameters<typeof queryCacheKey>[0]> = {}) =>
  queryCacheKey({ sourceId: 'd1', kind: 'builder', query: { spec: { table: 'results' } }, ctx: ctx(), ...over });

describe('cache key', () => {
  it('is the same for the same inputs, whatever the order of object keys', () => {
    expect(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] })).toBe(stableStringify({ a: [1, { c: 3, d: 2 }], b: 1 }));
    expect(key({ query: { spec: { table: 't', limit: 5 } } })).toBe(key({ query: { spec: { limit: 5, table: 't' } } }));
  });

  it('differs when the effective row filters differ (two departments never share)', () => {
    const cse = key({ ctx: ctx({ rowFilters: [{ column: 'department', op: 'eq', value: 'CSE' }] }) });
    const ece = key({ ctx: ctx({ rowFilters: [{ column: 'department', op: 'eq', value: 'ECE' }] }) });
    const none = key();
    expect(new Set([cse, ece, none]).size).toBe(3);
  });

  it('differs by filter value type, column, operator, extra filters, role and tenant', () => {
    const base = ctx({ rowFilters: [{ column: 'dept', op: 'eq', value: '1' }] });
    const all = [
      key({ ctx: base }),
      key({ ctx: ctx({ rowFilters: [{ column: 'dept', op: 'eq', value: 1 }] }) }),
      key({ ctx: ctx({ rowFilters: [{ column: 'other', op: 'eq', value: '1' }] }) }),
      key({ ctx: ctx({ rowFilters: [{ column: 'dept', op: 'ne', value: '1' }] }) }),
      key({ ctx: ctx({ rowFilters: [...base.rowFilters, { column: 'year', op: 'eq', value: '2' }] }) }),
      key({ ctx: { ...base, role: 'viewer' } }),
      key({ ctx: { ...base, tenantId: 't2' } }),
    ];
    expect(new Set(all).size).toBe(all.length);
  });

  it('differs by source, kind, query text, bound values and time range', () => {
    const all = [
      key({ kind: 'sql', query: { sql: 'select 1', values: [] } }),
      key({ kind: 'sql', query: { sql: 'select 2', values: [] } }),
      key({ kind: 'sql', query: { sql: 'select 1', values: ['x'] } }),
      key({ kind: 'sql', query: { sql: 'select 1', values: [new Date(0)] } }),
      key({ kind: 'sql', query: { sql: 'select 1', values: [new Date(1000)] } }),
      key({ kind: 'sql', sourceId: 'd2', query: { sql: 'select 1', values: [] } }),
      key({ kind: 'promql', query: { expr: 'up', run: { from: 0, to: 60_000, stepMs: 15_000 } } }),
      key({ kind: 'promql', query: { expr: 'up', run: { from: 0, to: 120_000, stepMs: 15_000 } } }),
    ];
    expect(new Set(all).size).toBe(all.length);
  });

  it('does not depend on the user id when the security is the same (same role, same filters)', () => {
    expect(key({ ctx: ctx({ userId: 'a' }) })).toBe(key({ ctx: ctx({ userId: 'b' }) }));
  });

  it('tells a string apart from a value that looks like it', () => {
    expect(stableStringify(['1'])).not.toBe(stableStringify([1]));
    expect(stableStringify([null])).not.toBe(stableStringify(['null']));
    expect(stableStringify([10n])).not.toBe(stableStringify([10]));
  });
});

describe('memory store', () => {
  it('drops entries after their keep time', async () => {
    let now = 1000;
    const store = new MemoryQueryCacheStore(10_000, () => now);
    await store.set('k', 'd1', { result: result(), storedAt: now }, 5000, 10);
    expect(await store.get('k')).toBeDefined();
    now += 5000;
    expect(await store.get('k')).toBeUndefined();
    expect((await store.stats()).entries).toBe(0);
  });

  it('pushes out the least recently used entry when full', async () => {
    const store = new MemoryQueryCacheStore(400);
    const v = { result: result(), storedAt: 0 };
    await store.set('a', 'd1', v, 60_000, 100);
    await store.set('b', 'd1', v, 60_000, 100);
    await store.set('c', 'd1', v, 60_000, 100);
    await store.get('a'); // a is now the most recent
    await store.set('d', 'd1', v, 60_000, 100);
    await store.set('e', 'd1', v, 60_000, 100);
    expect(await store.get('b')).toBeUndefined();
    expect(await store.get('a')).toBeDefined();
    expect((await store.stats()).bytes).toBeLessThanOrEqual(400);
  });

  it('never keeps an entry bigger than a quarter of the budget', async () => {
    const store = new MemoryQueryCacheStore(400);
    await store.set('big', 'd1', { result: result(), storedAt: 0 }, 60_000, 101);
    expect(await store.get('big')).toBeUndefined();
  });

  it('drops one source only', async () => {
    const store = new MemoryQueryCacheStore(10_000);
    const v = { result: result(), storedAt: 0 };
    await store.set('a', 'd1', v, 60_000, 10);
    await store.set('b', 'd2', v, 60_000, 10);
    expect(await store.deleteSource('d1')).toBe(1);
    expect(await store.get('a')).toBeUndefined();
    expect(await store.get('b')).toBeDefined();
  });
});

describe('query cache service', () => {
  const run = (over: Partial<Parameters<QueryCacheService['run']>[0]['key']> = {}, ttlSeconds = 60, sourceId = 'd1') => ({
    sourceId, ttlSeconds, key: { kind: 'builder' as const, query: { spec: { table: 't' } }, ctx: ctx(), ...over },
  });

  it('answers the second run from the cache and says so', async () => {
    const cache = new QueryCacheService();
    const fn = jest.fn(async () => result());
    const first = await cache.run(run(), fn);
    const second = await cache.run(run(), fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(first.fromCache).toBeUndefined();
    expect(second.fromCache).toBe(true);
    expect(typeof second.cachedAt).toBe('string');
  });

  it('never gives one person the rows cached for another person with different row filters', async () => {
    const cache = new QueryCacheService();
    const cse = await cache.run(run({ ctx: ctx({ rowFilters: [{ column: 'dept', op: 'eq', value: 'CSE' }] }) }), async () => result([{ dept: 'CSE' }]));
    const ece = await cache.run(run({ ctx: ctx({ rowFilters: [{ column: 'dept', op: 'eq', value: 'ECE' }] }) }), async () => result([{ dept: 'ECE' }]));
    expect(cse.rows).toEqual([{ dept: 'CSE' }]);
    expect(ece.rows).toEqual([{ dept: 'ECE' }]);
    expect(ece.fromCache).toBeUndefined();
  });

  it('runs identical concurrent queries once', async () => {
    const cache = new QueryCacheService();
    let release: (() => void) | undefined;
    const fn = jest.fn(() => new Promise<QueryResult>((r) => (release = () => r(result()))));
    const all = [cache.run(run(), fn), cache.run(run(), fn), cache.run(run(), fn)];
    while (!release) await new Promise((r) => setImmediate(r));
    release();
    await Promise.all(all);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not join or share concurrent runs with different security', async () => {
    const cache = new QueryCacheService();
    const fn = jest.fn(async () => result());
    await Promise.all([
      cache.run(run({ ctx: ctx({ role: 'a' }) }), fn),
      cache.run(run({ ctx: ctx({ role: 'b' }) }), fn),
    ]);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('passes errors through and keeps nothing', async () => {
    const cache = new QueryCacheService();
    await expect(cache.run(run(), async () => { throw new Error('down'); })).rejects.toThrow('down');
    const fn = jest.fn(async () => result());
    await cache.run(run(), fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('with keep time 0, always runs', async () => {
    const cache = new QueryCacheService();
    const fn = jest.fn(async () => result());
    await cache.run(run({}, 0), fn);
    await cache.run(run({}, 0), fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('invalidating a source drops its results, and a run that was going does not store stale rows', async () => {
    const cache = new QueryCacheService();
    let release!: () => void;
    const slow = new Promise<QueryResult>((r) => (release = () => r(result([{ v: 'old' }]))));
    const pending = cache.run(run(), () => slow);
    await cache.invalidateSource('d1');
    release();
    await pending;
    const fresh = await cache.run(run(), async () => result([{ v: 'new' }]));
    expect(fresh.rows).toEqual([{ v: 'new' }]);
    expect(fresh.fromCache).toBeUndefined();
  });

  it('clear empties everything', async () => {
    const cache = new QueryCacheService();
    await cache.run(run(), async () => result());
    expect((await cache.stats()).entries).toBe(1);
    expect(await cache.clear()).toEqual({ cleared: 1 });
    expect((await cache.stats()).entries).toBe(0);
  });

  it('reads its size from PAARVIX_QUERY_CACHE_MB', () => {
    expect(cacheBudgetBytes({})).toBe(64 * 1024 * 1024);
    expect(cacheBudgetBytes({ PAARVIX_QUERY_CACHE_MB: '0' })).toBe(0);
    expect(cacheBudgetBytes({ PAARVIX_QUERY_CACHE_MB: '8' })).toBe(8 * 1024 * 1024);
    expect(cacheBudgetBytes({ PAARVIX_QUERY_CACHE_MB: 'lots' })).toBe(64 * 1024 * 1024);
  });
});

describe('data source service with the cache', () => {
  /** A connector that answers with the row filters it was given, so a leak would show. */
  function make(rules: { column: string; attribute: string }[], ttl = 60) {
    const connector = {
      discoverSchema: jest.fn(async () => [{ name: 'results', columns: [{ name: 'department', type: 'text' }] }]),
      query: jest.fn(async (_ds: unknown, _spec: unknown, c: SecurityContext) => result([{ filters: JSON.stringify(c.rowFilters) }])),
      runSql: jest.fn(async () => result()),
    };
    const prisma = {
      datasource: { findUnique: jest.fn(async () => ({ id: 'd1', type: 'postgres', config: {}, cacheTtlSeconds: ttl })) },
      rowRule: { findMany: jest.fn(async () => rules) },
    };
    const cache = new QueryCacheService();
    const service = new DatasourcesService(prisma as any, { get: () => connector } as any, {} as any, {} as any, {} as any, cache);
    return { service, connector };
  }
  const person = (department: string) => ctx({ attributes: { department } });

  it('two HODs of different departments each get their own rows', async () => {
    const { service, connector } = make([{ column: 'department', attribute: 'department' }]);
    const a1 = await service.data('d1', { table: 'results' }, person('CSE'), { cache: true });
    const b1 = await service.data('d1', { table: 'results' }, person('ECE'), { cache: true });
    const a2 = await service.data('d1', { table: 'results' }, person('CSE'), { cache: true });
    expect(a1.rows[0].filters).toContain('CSE');
    expect(b1.rows[0].filters).toContain('ECE');
    expect(b1.fromCache).toBeUndefined();
    expect(a2.fromCache).toBe(true);
    expect(a2.rows[0].filters).toContain('CSE');
    expect(connector.query).toHaveBeenCalledTimes(2);
  });

  it('checks row rules before the cache: a person without the attribute is refused even when rows are cached', async () => {
    const { service } = make([{ column: 'department', attribute: 'department' }]);
    await service.data('d1', { table: 'results' }, person('CSE'), { cache: true });
    await expect(service.data('d1', { table: 'results' }, ctx({ attributes: {} }), { cache: true })).rejects.toThrow(/cannot be shown/);
  });

  it('uses no cache unless the caller asks, or when the source keep time is 0', async () => {
    const asked = make([]);
    await asked.service.data('d1', { table: 'results' }, ctx());
    await asked.service.data('d1', { table: 'results' }, ctx());
    expect(asked.connector.query).toHaveBeenCalledTimes(2);
    const off = make([], 0);
    await off.service.data('d1', { table: 'results' }, ctx(), { cache: true });
    await off.service.data('d1', { table: 'results' }, ctx(), { cache: true });
    expect(off.connector.query).toHaveBeenCalledTimes(2);
  });

  it('caches SQL by its text and bound values', async () => {
    const { service, connector } = make([]);
    await service.query('d1', 'select $1', ['a'], ctx(), { cache: true });
    await service.query('d1', 'select $1', ['b'], ctx(), { cache: true });
    const again = await service.query('d1', 'select $1', ['a'], ctx(), { cache: true });
    expect(connector.runSql).toHaveBeenCalledTimes(2);
    expect(again.fromCache).toBe(true);
  });
});

describe('live time ranges', () => {
  it('moves a range ending now back to the last whole step, keeping its width', () => {
    const now = 1_000_000_123;
    const t = snapLiveRange({ from: now - 3_600_000, to: now }, 60, now);
    expect(t.to % 60_000).toBe(0);
    expect(t.to - t.from).toBe(3_600_000);
    expect(now - t.to).toBeLessThan(60_000);
  });

  it('leaves past ranges, and everything when caching is off', () => {
    const now = 10_000_000;
    expect(snapLiveRange({ from: 0, to: 1_234 }, 60, now)).toEqual({ from: 0, to: 1_234 });
    expect(snapLiveRange({ from: 5, to: now }, 0, now)).toEqual({ from: 5, to: now });
  });
});
