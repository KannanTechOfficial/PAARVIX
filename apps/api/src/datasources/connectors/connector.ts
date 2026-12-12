/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';

/** A stored data source with secrets already decrypted. Never log or return it. */
export interface LoadedDatasource {
  id: string;
  type: string;
  config: Record<string, unknown>;
}

/** The dashboard time range a query runs over, in epoch milliseconds, and the step between points. */
export interface QueryRunOptions {
  from: number;
  to: number;
  stepMs: number;
}

export interface Connector {
  type: 'postgres' | 'mysql' | 'excel' | 'gsheet' | 'csv' | 'sqlite' | 'rest' | 'json' | 'prometheus' | 'uptime' | 'clickhouse' | 'influxdb' | 'mssql' | 'demo';
  capabilities: { supportsRawSql: boolean; supportsWrite: false };
  /** Config keys that hold secrets. The service stores each as `encrypted<Key>` and never returns it. Values must be strings. */
  secretFields: string[];
  /** Checks required fields and returns the config to store. Plaintext secrets stay in it; the service encrypts them. */
  validateConfig(raw: unknown): Record<string, unknown>;
  testConnection(ds: LoadedDatasource): Promise<void>;
  discoverSchema(ds: LoadedDatasource): Promise<TableSchema[]>;
  /** `run` is set when a dashboard or the editor knows its time range; sources without time ignore it. */
  query(ds: LoadedDatasource, spec: QuerySpec, ctx: SecurityContext, run?: QueryRunOptions): Promise<QueryResult>;
  runSql?(ds: LoadedDatasource, sql: string, values: unknown[], ctx: SecurityContext): Promise<QueryResult>;
}
