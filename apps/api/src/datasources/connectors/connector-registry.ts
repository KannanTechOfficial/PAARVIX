/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable } from '@nestjs/common';
import type { Connector } from './connector';
import { importedConnector } from './imported.connector';
import { demoConnector } from './demo.connector';
import { MssqlConnector } from './mssql.connector';
import { MysqlConnector } from './mysql.connector';
import { PostgresConnector } from './postgres.connector';
import { restConnector } from './rest.connector';
import { SqliteConnector } from './sqlite.connector';
import { prometheusConnector } from './prometheus.connector';
import { clickhouseConnector } from './clickhouse.connector';
import { influxdbConnector } from './influxdb.connector';
import { UptimeConnector } from './uptime.connector';
import { TableStore } from '../import/table-store';

@Injectable()
export class ConnectorRegistry {
  private readonly connectors = new Map<string, Connector>();

  constructor(postgres: PostgresConnector, mysql: MysqlConnector, sqlite: SqliteConnector, store: TableStore, uptime: UptimeConnector, mssql: MssqlConnector) {
    const imported = (['excel', 'gsheet', 'csv'] as const).map((t) => importedConnector(store, t));
    for (const c of [postgres, mysql, sqlite, ...imported, restConnector('rest'), restConnector('json'), prometheusConnector, uptime, clickhouseConnector, influxdbConnector, mssql, demoConnector]) {
      this.connectors.set(c.type, c);
    }
  }

  /** Every connector's secret keys. Never throws, so rows of an unknown type can still be listed and removed. */
  allSecretFields(): Set<string> {
    return new Set([...this.connectors.values()].flatMap((c) => c.secretFields));
  }

  /** Installed connectors, for the Plugins page. */
  list(): { type: string; supportsRawSql: boolean; secretFields: string[] }[] {
    return [...this.connectors.values()].map((c) => ({
      type: c.type,
      supportsRawSql: c.capabilities.supportsRawSql,
      secretFields: c.secretFields,
    }));
  }

  get(type: string): Connector {
    const connector = this.connectors.get(type);
    if (!connector) throw new BadRequestException(`Datasource type ${String(type).slice(0, 32)} is not supported`);
    return connector;
  }
}
