/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/** Seconds. Most pages answer well under a second; the top buckets catch slow sources. */
const HTTP_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const QUERY_BUCKETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60];

/**
 * Paarvix's own measurements, in the Prometheus text format at /api/metrics.
 * Labels are kept to small, fixed sets (route templates, connector types, outcomes):
 * never user ids, source ids, raw addresses or query text, so the number of series stays small.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpRequests = new Counter({
    name: 'paarvix_http_requests_total',
    help: 'HTTP requests answered, by method, route template and status class',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [this.registry],
  });

  readonly httpDuration = new Histogram({
    name: 'paarvix_http_request_duration_seconds',
    help: 'Time to answer an HTTP request, by method and route template',
    labelNames: ['method', 'route'] as const,
    buckets: HTTP_BUCKETS,
    registers: [this.registry],
  });

  readonly queries = new Counter({
    name: 'paarvix_queries_total',
    help: 'Queries run against data sources (cache hits not included), by connector type, kind and outcome',
    labelNames: ['connector', 'kind', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly queryDuration = new Histogram({
    name: 'paarvix_query_duration_seconds',
    help: 'Time a data source took to answer a query, by connector type and kind',
    labelNames: ['connector', 'kind'] as const,
    buckets: QUERY_BUCKETS,
    registers: [this.registry],
  });

  readonly cacheLookups = new Counter({
    name: 'paarvix_query_cache_lookups_total',
    help: 'Query cache lookups, by result: hit, miss, or shared (joined a run already in progress)',
    labelNames: ['result'] as const,
    registers: [this.registry],
  });

  readonly cacheBytes = new Gauge({
    name: 'paarvix_query_cache_bytes',
    help: 'Estimated size of the query cache in bytes',
    registers: [this.registry],
  });

  readonly cacheEntries = new Gauge({
    name: 'paarvix_query_cache_entries',
    help: 'Results held in the query cache',
    registers: [this.registry],
  });

  readonly alertEvaluations = new Counter({
    name: 'paarvix_alert_evaluations_total',
    help: 'Alert rule evaluations, by outcome: ok, firing, pending or error',
    labelNames: ['outcome'] as const,
    registers: [this.registry],
  });

  /** Set from outside (the sessions count needs the database), read when scraped. */
  readonly activeSessions = new Gauge({
    name: 'paarvix_active_sessions',
    help: 'Signed-in sessions that have not expired or been revoked',
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  /** Runs `fn` and records it as one query. */
  async timeQuery<T>(connector: string, kind: string, fn: () => Promise<T>): Promise<T> {
    const end = this.queryDuration.startTimer({ connector, kind });
    try {
      const out = await fn();
      this.queries.inc({ connector, kind, outcome: 'ok' });
      return out;
    } catch (e) {
      this.queries.inc({ connector, kind, outcome: 'error' });
      throw e;
    } finally {
      end();
    }
  }

  recordHttp(method: string, route: string, statusCode: number, seconds: number) {
    const status = `${Math.floor(statusCode / 100)}xx`;
    this.httpRequests.inc({ method, route, status });
    this.httpDuration.observe({ method, route }, seconds);
  }
}
