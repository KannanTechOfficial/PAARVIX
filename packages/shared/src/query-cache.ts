/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { z } from 'zod';

/**
 * Query result cache: how long each data source keeps answers. 0 means off (the default):
 * every panel asks the source each time.
 */
export const CACHE_TTL_MAX_SECONDS = 86_400;

/** Choices offered on the data sources page; the API accepts any whole number of seconds in range. */
export const CACHE_TTL_CHOICES = [0, 30, 60, 300, 900, 3600] as const;

export const cacheTtlInputSchema = z.object({
  ttlSeconds: z.int().min(0).max(CACHE_TTL_MAX_SECONDS),
});
export type CacheTtlInput = z.infer<typeof cacheTtlInputSchema>;

/** What the admin screen shows about the cache. */
export interface QueryCacheStats {
  enabled: boolean;
  entries: number;
  bytes: number;
  maxBytes: number;
}
