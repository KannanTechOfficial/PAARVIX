/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable } from '@nestjs/common';
// Types only here: the driver is loaded on first use, so installs without SQL Server never pay its memory.
import type * as Mssql from 'mssql';
import {
  type ColumnType, type MssqlConfig, type QueryResult, type QuerySpec, type SecurityContext, type TableSchema, configProblem, mssqlConfigSchema,
} from '@paarvix/shared';
import { compileQuery, MAX_ROWS, QUERY_TIMEOUT_MS, toQueryResult, trimRows } from '../query-compiler';
import { assertReadOnlySql } from '../sql-guard';
import type { Connector, LoadedDatasource } from './connector';

const NUMBER_TYPES = new Set(['tinyint', 'smallint', 'int', 'bigint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney']);
const DATE_TYPES = new Set(['date', 'datetime', 'datetime2', 'smalldatetime', 'datetimeoffset']);

function columnType(dataType: string): ColumnType {
  const t = dataType.toLowerCase();
  if (NUMBER_TYPES.has(t)) return 'number';
  if (t === 'bit') return 'boolean';
  if (DATE_TYPES.has(t)) return 'date';
  return 'text';
}

/**
 * SQL Server error numbers whose text only describes the person's own SQL, names or sign-in.
 * Others (conversion errors, for one) can quote values from the rows, so only their number is shown.
 */
const SAFE_NUMBERS = new Set([102, 103, 105, 107, 156, 170, 207, 208, 209, 4104, 4145, 8120, 8127, 1038, 1505, 4060, 18456, 229, 230, 262, 297, 916]);

function userError(err: any): Error {
  if (err instanceof BadRequestException) return err;
  const code = String(err?.code ?? '');
  const number = Number(err?.number ?? err?.originalError?.info?.number);
  if (code === 'ETIMEOUT' && /request/i.test(String(err?.message))) return new BadRequestException(`Query stopped after ${QUERY_TIMEOUT_MS / 1000} seconds`);
  if (code === 'ETIMEOUT') return new BadRequestException('The server did not answer in time. Check the host, the port and any firewall.');
  if (code === 'ELOGIN' || number === 18456) return new BadRequestException('Sign-in failed. Check the user name, the password and the database name.');
  if (code === 'EINSTLOOKUP') return new BadRequestException('That instance name was not found. Check it, or that SQL Server Browser is running.');
  if (code === 'ESOCKET' && /certificate|self[- ]signed|SSL|TLS/i.test(String(err?.message))) {
    return new BadRequestException('The server certificate could not be verified. Install a trusted certificate, or turn on "Trust the server certificate" for a self-signed one.');
  }
  if (code === 'ESOCKET' || code === 'ECONNREFUSED') return new BadRequestException('Nothing is answering at that host and port. Check the host, the port, and that SQL Server accepts TCP connections.');
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new BadRequestException('That host name could not be found. Check the host.');
  if (SAFE_NUMBERS.has(number)) return new BadRequestException(String(err?.message ?? '').slice(0, 300));
  return new BadRequestException(`SQL Server error ${Number.isFinite(number) ? number : code || 'unknown'}`);
}

function poolConfig(ds: LoadedDatasource): Mssql.config {
  const cfg = ds.config as unknown as MssqlConfig;
  return {
    server: cfg.host,
    ...(cfg.instance ? {} : { port: cfg.port ?? 1433 }),
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    connectionTimeout: 10_000,
    requestTimeout: QUERY_TIMEOUT_MS,
    // One connection per query, closed afterwards, so session settings never leak between people.
    pool: { min: 0, max: 1, idleTimeoutMillis: 1000 },
    options: {
      encrypt: cfg.encrypt !== false,
      trustServerCertificate: cfg.trustServerCertificate === true,
      ...(cfg.instance && { instanceName: cfg.instance }),
      appName: 'Paarvix',
      useUTC: true,
    },
  };
}

/**
 * Runs one statement inside a transaction that is always rolled back, with a time limit and a row cap.
 * Values are always bound (sp_executesql). The SQL guard is the first barrier, the rollback the last.
 */
async function readOnly(ds: LoadedDatasource, text: string, values: unknown[], rowCap?: number) {
  const sql: typeof Mssql = await import('mssql');
  const pool = new sql.ConnectionPool(poolConfig(ds));
  let tx: Mssql.Transaction | undefined;
  try {
    await pool.connect();
    tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    const req = new sql.Request(tx);
    values.forEach((v, i) => req.input(`p${i + 1}`, v));
    // SET ROWCOUNT stops after the cap for any SELECT, including a WITH or an ORDER BY that TOP cannot wrap.
    const batch = rowCap ? `SET ROWCOUNT ${Math.floor(rowCap)};\n${text}` : text;
    const res = await req.query(batch);
    const recordset = res.recordset ?? ([] as unknown as Mssql.IRecordSet<Record<string, unknown>>);
    const fields = Object.values((recordset as { columns?: Record<string, { name: string; index: number }> }).columns ?? {})
      .sort((a, b) => a.index - b.index)
      .map((c) => c.name);
    return { rows: [...recordset] as Record<string, unknown>[], fields };
  } catch (err) {
    throw userError(err);
  } finally {
    await tx?.rollback().catch(() => undefined);
    await pool.close().catch(() => undefined);
  }
}

@Injectable()
export class MssqlConnector implements Connector {
  readonly type = 'mssql' as const;
  readonly capabilities = { supportsRawSql: true, supportsWrite: false } as const;
  readonly secretFields = ['password'];

  validateConfig(raw: unknown): Record<string, unknown> {
    const parsed = mssqlConfigSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path[0];
      if (path === 'host' || path === 'database' || path === 'user') throw new BadRequestException('Host, database and user are required');
      if (path === 'port') throw new BadRequestException('Port is not valid');
      throw new BadRequestException(configProblem(parsed.error));
    }
    const { password, port, instance, ...rest } = parsed.data;
    return { ...rest, ...(instance ? { instance } : { port: port ?? 1433 }), ...(password ? { password } : {}) };
  }

  async testConnection(ds: LoadedDatasource): Promise<void> {
    await readOnly(ds, 'SELECT 1 AS ok', []);
  }

  async discoverSchema(ds: LoadedDatasource): Promise<TableSchema[]> {
    // Only tables and views this login may read, so no one is offered a table that would fail.
    const res = await readOnly(
      ds,
      `SELECT c.TABLE_SCHEMA AS s, c.TABLE_NAME AS t, c.COLUMN_NAME AS c, c.DATA_TYPE AS d
         FROM INFORMATION_SCHEMA.COLUMNS c
        WHERE c.TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA')
          AND HAS_PERMS_BY_NAME(QUOTENAME(c.TABLE_SCHEMA) + '.' + QUOTENAME(c.TABLE_NAME), 'OBJECT', 'SELECT') = 1
        ORDER BY CASE WHEN c.TABLE_SCHEMA = 'dbo' THEN 0 ELSE 1 END, c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`,
      [],
    );
    const tables = new Map<string, TableSchema>();
    for (const r of res.rows) {
      const storageName = `${r.s}.${r.t}`;
      let t = tables.get(storageName);
      if (!t) {
        t = { name: r.s === 'dbo' ? String(r.t) : storageName, storageName, columns: [] };
        tables.set(storageName, t);
      }
      t.columns.push({ name: String(r.c), type: columnType(String(r.d)) });
    }
    return [...tables.values()];
  }

  async query(ds: LoadedDatasource, spec: QuerySpec, ctx: SecurityContext): Promise<QueryResult> {
    const table = (await this.discoverSchema(ds)).find((t) => t.name === spec.table);
    if (!table) throw new BadRequestException('table no longer exists');
    // Row rules arrive in ctx.rowFilters and are compiled into the WHERE clause as bound values.
    const compiled = compileQuery(spec, table, 'mssql', ctx);
    const res = await readOnly(ds, compiled.text, compiled.values);
    return toQueryResult(res.rows, compiled);
  }

  async runSql(ds: LoadedDatasource, text: string, values: unknown[], _ctx: SecurityContext): Promise<QueryResult> {
    const checked = assertReadOnlySql(text, 'mssql');
    const res = await readOnly(ds, checked, values, MAX_ROWS + 1);
    return { fields: res.fields, ...trimRows(res.rows) };
  }
}
