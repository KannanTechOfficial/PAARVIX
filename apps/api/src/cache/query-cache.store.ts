/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { QueryResult } from '@paarvix/shared';

export interface CachedResult {
  result: QueryResult;
  /** When the query ran, ms since 1970. */
  storedAt: number;
}

export interface CacheStats {
  entries: number;
  bytes: number;
  maxBytes: number;
}

/**
 * Where query results are kept. Lite mode keeps them in this process (MemoryQueryCacheStore);
 * scale mode can put a shared store such as Redis behind the same methods. Methods are async for that reason.
 * Keys already include every security input (see cache-key.ts); the store only keeps and drops entries.
 */
export interface QueryCacheStore {
  get(key: string): Promise<CachedResult | undefined>;
  /** `bytes` is the caller's estimate of the entry's size. */
  set(key: string, sourceId: string, value: CachedResult, ttlMs: number, bytes: number): Promise<void>;
  /** Drops every entry of one data source. */
  deleteSource(sourceId: string): Promise<number>;
  clear(): Promise<number>;
  stats(): Promise<CacheStats>;
}

interface Entry {
  value: CachedResult;
  sourceId: string;
  bytes: number;
  expiresAt: number;
}

/** Least recently used entries go first once the byte budget is full; expired ones are dropped when met. */
export class MemoryQueryCacheStore implements QueryCacheStore {
  private readonly entries = new Map<string, Entry>(); // insertion order = least recently used first
  private readonly bySource = new Map<string, Set<string>>();
  private bytes = 0;

  constructor(
    readonly maxBytes: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** The biggest single entry: a quarter of the budget, so one huge result cannot push out everything else. */
  get maxEntryBytes(): number {
    return Math.floor(this.maxBytes / 4);
  }

  async get(key: string): Promise<CachedResult | undefined> {
    const e = this.entries.get(key);
    if (!e) return undefined;
    if (e.expiresAt <= this.now()) {
      this.drop(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, e);
    return e.value;
  }

  async set(key: string, sourceId: string, value: CachedResult, ttlMs: number, bytes: number): Promise<void> {
    this.drop(key);
    if (ttlMs <= 0 || bytes > this.maxEntryBytes || this.maxBytes <= 0) return;
    while (this.bytes + bytes > this.maxBytes && this.entries.size) {
      this.drop(this.entries.keys().next().value as string);
    }
    this.entries.set(key, { value, sourceId, bytes, expiresAt: this.now() + ttlMs });
    this.bytes += bytes;
    let keys = this.bySource.get(sourceId);
    if (!keys) this.bySource.set(sourceId, (keys = new Set()));
    keys.add(key);
  }

  async deleteSource(sourceId: string): Promise<number> {
    const keys = [...(this.bySource.get(sourceId) ?? [])];
    for (const k of keys) this.drop(k);
    return keys.length;
  }

  async clear(): Promise<number> {
    const n = this.entries.size;
    this.entries.clear();
    this.bySource.clear();
    this.bytes = 0;
    return n;
  }

  async stats(): Promise<CacheStats> {
    return { entries: this.entries.size, bytes: this.bytes, maxBytes: this.maxBytes };
  }

  private drop(key: string) {
    const e = this.entries.get(key);
    if (!e) return;
    this.entries.delete(key);
    this.bytes -= e.bytes;
    const keys = this.bySource.get(e.sourceId);
    keys?.delete(key);
    if (keys && !keys.size) this.bySource.delete(e.sourceId);
  }
}

/** A rough size in bytes: the result as JSON text, two bytes a character, plus a little per row. */
export function estimateBytes(result: QueryResult): number {
  let chars = 0;
  try {
    chars = JSON.stringify(result, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).length;
  } catch {
    return Number.MAX_SAFE_INTEGER; // cannot be measured, so it is never kept
  }
  return chars * 2 + result.rows.length * 64;
}
