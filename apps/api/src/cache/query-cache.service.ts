/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { QueryResult } from '@paarvix/shared';
import { MetricsService } from '../metrics/metrics.service';
import { type CacheKeyParts, queryCacheKey } from './cache-key';
import { type CacheStats, MemoryQueryCacheStore, type QueryCacheStore, estimateBytes } from './query-cache.store';

/** The size of the in-memory cache, from PAARVIX_QUERY_CACHE_MB. Default 64 MB; 0 turns the cache off. */
export function cacheBudgetBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PAARVIX_QUERY_CACHE_MB;
  const mb = raw === undefined || raw.trim() === '' ? 64 : Number(raw);
  if (!Number.isFinite(mb) || mb < 0) return 64 * 1024 * 1024;
  return Math.floor(Math.min(mb, 4096) * 1024 * 1024);
}

/** Provide a QueryCacheStore under this token (e.g. Redis, in scale mode) to replace the in-memory one. */
export const QUERY_CACHE_STORE = Symbol('QUERY_CACHE_STORE');

/** The longest time a source may keep results: one day. */
export const MAX_CACHE_TTL_SECONDS = 86_400;

export interface CachedRun {
  sourceId: string;
  ttlSeconds: number;
  key: Omit<CacheKeyParts, 'sourceId'>;
}

/**
 * Query results kept for a short time, so a dashboard opened by many people asks the source once.
 *
 * Safety: callers check access and add the row rules first, and pass the effective security context
 * in the key (see cache-key.ts). The cache never decides who may see what; it only remembers answers
 * to questions that were already allowed, keyed by everything that shaped the answer.
 *
 * Identical queries that arrive while one is running wait for it instead of running again.
 * Editing, re-uploading, syncing or deleting a source drops its entries, and a run that was
 * still going when that happened is not stored.
 */
@Injectable()
export class QueryCacheService {
  private readonly logger = new Logger(QueryCacheService.name);
  private readonly store: QueryCacheStore;
  private readonly inFlight = new Map<string, { sourceId: string; promise: Promise<QueryResult> }>();
  /** Raised each time a source is invalidated, so a run that started before is not stored. */
  private readonly generation = new Map<string, number>();
  /** Raised when the whole cache is cleared, for the same reason. */
  private epoch = 0;
  private readonly maxEntryBytes: number;

  constructor(@Optional() private readonly metrics?: MetricsService, @Optional() @Inject(QUERY_CACHE_STORE) store?: QueryCacheStore) {
    const budget = cacheBudgetBytes();
    this.store = store ?? new MemoryQueryCacheStore(budget);
    this.maxEntryBytes = Math.floor(budget / 4);
  }

  get enabled(): boolean {
    return this.maxEntryBytes > 0;
  }

  /**
   * Answers from the cache when it can, else runs `fn` (once for all identical callers) and keeps the result.
   * With caching off for this run (ttl 0 or the cache disabled), `fn` simply runs.
   */
  async run(opts: CachedRun, fn: () => Promise<QueryResult>): Promise<QueryResult> {
    const ttlMs = Math.min(Math.max(0, Math.floor(opts.ttlSeconds)), MAX_CACHE_TTL_SECONDS) * 1000;
    if (!ttlMs || !this.enabled) return fn();
    const key = queryCacheKey({ ...opts.key, sourceId: opts.sourceId });
    // Taken before the first wait, so an invalidation from here on stops this run's result being kept.
    const startedIn = this.stamp(opts.sourceId);

    const hit = await this.safeGet(key);
    if (hit) {
      this.metrics?.cacheLookups.inc({ result: 'hit' });
      return { ...hit.result, fromCache: true, cachedAt: new Date(hit.storedAt).toISOString() };
    }
    const running = this.inFlight.get(key);
    if (running) {
      this.metrics?.cacheLookups.inc({ result: 'shared' });
      return running.promise;
    }
    this.metrics?.cacheLookups.inc({ result: 'miss' });

    const p = (async () => {
      const result = await fn();
      const storedAt = Date.now();
      if (this.stamp(opts.sourceId) === startedIn) {
        const bytes = estimateBytes(result);
        if (bytes <= this.maxEntryBytes) {
          await this.store.set(key, opts.sourceId, { result, storedAt }, ttlMs, bytes).catch((e) => this.warn('store', e));
          await this.updateGauges();
        }
      }
      return result;
    })();
    this.inFlight.set(key, { sourceId: opts.sourceId, promise: p });
    try {
      return await p;
    } finally {
      if (this.inFlight.get(key)?.promise === p) this.inFlight.delete(key);
    }
  }

  /** Drops every kept result of one source. Call after the source or its data changes. */
  async invalidateSource(sourceId: string): Promise<void> {
    this.generation.set(sourceId, (this.generation.get(sourceId) ?? 0) + 1);
    // Runs already going for this source are left to finish for their callers, but nobody new joins them.
    for (const [key, run] of this.inFlight) if (run.sourceId === sourceId) this.inFlight.delete(key);
    await this.store.deleteSource(sourceId).catch((e) => this.warn('invalidate', e));
    await this.updateGauges();
  }

  /** Empties the whole cache (the admin's "Clear cache" button). */
  async clear(): Promise<{ cleared: number }> {
    this.epoch++;
    this.inFlight.clear();
    const cleared = await this.store.clear();
    await this.updateGauges();
    return { cleared };
  }

  async stats(): Promise<CacheStats & { enabled: boolean }> {
    return { ...(await this.store.stats()), enabled: this.enabled };
  }

  private stamp(sourceId: string): string {
    return `${this.epoch}:${this.generation.get(sourceId) ?? 0}`;
  }

  private async safeGet(key: string) {
    try {
      return await this.store.get(key);
    } catch (e) {
      this.warn('read', e);
      return undefined;
    }
  }

  private async updateGauges() {
    if (!this.metrics) return;
    try {
      const s = await this.store.stats();
      this.metrics.cacheBytes.set(s.bytes);
      this.metrics.cacheEntries.set(s.entries);
    } catch {
      /* gauges are best effort */
    }
  }

  /** A broken store never fails a query: the query just runs uncached. Only the error's type is logged. */
  private warn(what: string, e: unknown) {
    this.logger.warn(`Query cache ${what} failed: ${(e as Error)?.name ?? 'unknown error'}`);
  }
}
