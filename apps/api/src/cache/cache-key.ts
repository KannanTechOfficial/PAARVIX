/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { createHash } from 'node:crypto';
import type { Filter, SecurityContext } from '@paarvix/shared';

/**
 * JSON with object keys sorted, so the same value always gives the same text.
 * Dates become ISO text, bigints become text with an "n", undefined object fields are left out
 * (as JSON does), and anything else that JSON cannot show becomes its type name.
 */
export function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  if (value instanceof Date) return JSON.stringify(`date:${Number.isNaN(value.getTime()) ? 'invalid' : value.toISOString()}`);
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      return Number.isFinite(value) ? String(value) : JSON.stringify(`number:${value}`);
    case 'bigint':
      return JSON.stringify(`${value}n`);
    case 'undefined':
      return '"undefined"';
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
      if (Buffer.isBuffer(value)) return JSON.stringify(`buffer:${value.toString('base64')}`);
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
    }
    default:
      return JSON.stringify(typeof value);
  }
}

export type CachedQueryKind = 'builder' | 'sql' | 'promql';

export interface CacheKeyParts {
  sourceId: string;
  kind: CachedQueryKind;
  /** Everything that decides the query: the spec, or the SQL and its bound values, or the PromQL, options and time range. */
  query: unknown;
  /** The security context the query runs with, after the source's row rules were added to its row filters. */
  ctx: Pick<SecurityContext, 'tenantId' | 'role' | 'rowFilters'>;
}

/**
 * The cache key for one query result. It holds every input that can change the rows, including
 * the security that was applied: the tenant, the role and the effective row filters (the row rules
 * with this person's own values filled in). So two people whose row rules differ never share an entry.
 * Row filters keep their order: the same filters in another order only miss the cache, never leak.
 */
export function queryCacheKey(parts: CacheKeyParts): string {
  const security = {
    tenant: parts.ctx.tenantId ?? null,
    role: parts.ctx.role,
    // Whole filter objects, so a field added to Filter later is part of the key too.
    rowFilters: (parts.ctx.rowFilters ?? []) as Filter[],
  };
  const text = stableStringify({ v: 1, source: parts.sourceId, kind: parts.kind, query: parts.query, security });
  return `q1:${createHash('sha256').update(text).digest('hex')}`;
}
