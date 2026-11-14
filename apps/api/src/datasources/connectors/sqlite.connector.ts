/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { fork } from 'node:child_process';
import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { ColumnType, QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';
import { compileQuery, MAX_ROWS, QUERY_TIMEOUT_MS, toQueryResult, trimRows } from '../query-compiler';
import { assertReadOnlySql } from '../sql-guard';
import type { Connector, LoadedDatasource } from './connector';
import type { SqliteRequest, SqliteResponse } from './sqlite-worker';

const MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const WORKER_HEAP_MB = 256;

/** Where uploaded files live. Mount it as a volume in Docker so files survive a restart. */
export function dataDir(): string {
  return resolve(process.env.PAARVIX_DATA_DIR || join(process.cwd(), 'data'));
}

const uploadedPath = (id: string) => join(dataDir(), 'sqlite', `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.sqlite`);

/** Folders an administrator allows server paths in, from PAARVIX_SQLITE_ALLOWED_DIRS. Empty means no server paths. */
export function allowedDirs(): string[] {
  return (process.env.PAARVIX_SQLITE_ALLOWED_DIRS ?? '')
    .split(',')
    .map((d) => d.trim())
    .filter((d) => d && isAbsolute(d))
    .map((d) => {
      try {
        return realpathSync(d);
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

/** Throws unless the file starts like an SQLite database. Read-only mode is still what protects it. */
export function assertSqliteFile(path: string): void {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const head = Buffer.alloc(16);
    if (readSync(fd, head, 0, 16, 0) < 16 || !head.equals(MAGIC)) throw new BadRequestException('This is not an SQLite database file');
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    throw new BadRequestException('This file could not be opened');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** A server path, accepted only inside an allowed folder after resolving links, so `..` and symlinks cannot escape. */
function checkServerPath(raw: unknown): string {
  const dirs = allowedDirs();
  if (!dirs.length) throw new BadRequestException('Opening files on the server is turned off. An administrator can allow folders with PAARVIX_SQLITE_ALLOWED_DIRS.');
  if (typeof raw !== 'string' || !isAbsolute(raw.trim())) throw new BadRequestException('Enter the full path of the database file');
  let real: string;
  try {
    real = realpathSync(raw.trim());
  } catch {
    throw new BadRequestException('There is no file at that path');
  }
  if (!dirs.some((d) => real === d || real.startsWith(d.endsWith(sep) ? d : d + sep))) {
    throw new BadRequestException('That file is not in a folder the administrator allows');
  }
  if (!statSync(real).isFile()) throw new BadRequestException('That path is not a file');
  assertSqliteFile(real);
  return real;
}

function columnType(declared: string): ColumnType {
  const t = declared.toUpperCase();
  if (/BOOL/.test(t)) return 'boolean';
  if (/DATE|TIME/.test(t)) return 'date';
  if (/INT|REAL|FLOA|DOUB|NUM|DEC/.test(t)) return 'number';
  return 'text';
}

@Injectable()
export class SqliteConnector implements Connector {
  readonly type = 'sqlite' as const;
  readonly capabilities = { supportsRawSql: true, supportsWrite: false } as const;
  readonly secretFields: string[] = [];
  private readonly logger = new Logger(SqliteConnector.name);

  /** Only server paths come through here; uploads are created by the upload route. */
  validateConfig(raw: unknown): Record<string, unknown> {
    const { path } = (raw ?? {}) as Record<string, unknown>;
    return { mode: 'path', path: checkServerPath(path) };
  }

  /** Stores an uploaded file for a source, replacing any earlier one in a single rename. */
  async storeUpload(id: string, file: string): Promise<void> {
    assertSqliteFile(file);
    const target = uploadedPath(id);
    await mkdir(join(dataDir(), 'sqlite'), { recursive: true, mode: 0o700 });
    const tmp = `${target}.${process.pid}.tmp`;
    await copyFile(file, tmp);
    await rename(tmp, target);
  }

  async removeUpload(id: string): Promise<void> {
    await rm(uploadedPath(id), { force: true });
  }

  private path(ds: LoadedDatasource): string {
    if (ds.config.mode === 'path') return checkServerPath(ds.config.path); // checked again: the allowed folders may have changed
    return uploadedPath(ds.id);
  }

  /** One request in a child process with a heap limit, killed when the time limit passes. */
  private call(req: SqliteRequest): Promise<SqliteResponse & { ok: true }> {
    return new Promise((resolvePromise, reject) => {
      const ts = __filename.endsWith('.ts');
      const child = fork(join(__dirname, ts ? 'sqlite-worker.ts' : 'sqlite-worker.js'), [], {
        execArgv: [`--max-old-space-size=${WORKER_HEAP_MB}`, ...(ts ? ['--require', require.resolve('ts-node/register/transpile-only')] : [])],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        // Run from source (tests): TypeScript 6 makes ts-node state the source root.
        env: ts ? { ...process.env, TS_NODE_COMPILER_OPTIONS: JSON.stringify({ rootDir: join(__dirname, '..', '..', '..') }) } : process.env,
      });
      let answer: SqliteResponse | undefined;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, QUERY_TIMEOUT_MS);
      child.on('message', (m: SqliteResponse) => (answer = m));
      child.on('error', (e) => this.logger.warn(`SQLite process error: ${e.message}`));
      child.on('exit', () => {
        clearTimeout(timer);
        if (answer?.ok) return resolvePromise(answer);
        if (answer) return reject(new BadRequestException(answer.message));
        reject(new BadRequestException(timedOut ? `Query stopped after ${QUERY_TIMEOUT_MS / 1000} seconds` : 'The query used too much memory'));
      });
      child.send(req);
    });
  }

  async testConnection(ds: LoadedDatasource): Promise<void> {
    await this.call({ op: 'test', path: this.path(ds) });
  }

  async discoverSchema(ds: LoadedDatasource): Promise<TableSchema[]> {
    const res = await this.call({ op: 'schema', path: this.path(ds) });
    return (res.tables ?? []).map((t) => ({ name: t.name, columns: t.columns.map((c) => ({ name: c.name, type: columnType(c.type) })) }));
  }

  async query(ds: LoadedDatasource, spec: QuerySpec, ctx: SecurityContext): Promise<QueryResult> {
    const table = (await this.discoverSchema(ds)).find((t) => t.name === spec.table);
    if (!table) throw new BadRequestException('table no longer exists');
    const compiled = compileQuery(spec, table, 'sqlite', ctx);
    const res = await this.call({ op: 'query', path: this.path(ds), sql: compiled.text, values: compiled.values, maxRows: compiled.limit });
    return toQueryResult(res.rows ?? [], compiled);
  }

  async runSql(ds: LoadedDatasource, sql: string, values: unknown[], _ctx: SecurityContext): Promise<QueryResult> {
    const text = assertReadOnlySql(sql, 'sqlite');
    const res = await this.call({ op: 'query', path: this.path(ds), sql: `SELECT * FROM (${text}) LIMIT ${MAX_ROWS + 1}`, values, maxRows: MAX_ROWS });
    return { fields: res.fields ?? [], ...trimRows(res.rows ?? []) };
  }
}
