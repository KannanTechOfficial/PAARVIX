/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SecurityContext } from '@paarvix/shared';
import { allowedDirs, assertSqliteFile, dataDir, SqliteConnector } from './sqlite.connector';

jest.setTimeout(30_000);

const ctx = (rowFilters: SecurityContext['rowFilters'] = []): SecurityContext => ({ userId: 'u', role: 'r', permissions: [], tenantId: null, rowFilters });

describe('SqliteConnector', () => {
  const root = mkdtempSync(join(tmpdir(), 'pvx-sqlite-'));
  const allowed = join(root, 'allowed');
  const outside = join(root, 'outside');
  const db = join(allowed, 'college.db');
  const secret = join(outside, 'secret.db');
  const conn = new SqliteConnector();

  beforeAll(() => {
    mkdirSync(allowed);
    mkdirSync(outside);
    for (const p of [db, secret]) {
      const d = new Database(p);
      d.exec("create table results (dept text, marks integer, passed boolean, day date); insert into results values ('CSE', 90, 1, '2026-01-01'), ('ECE', 40, 0, '2026-01-02');");
      d.close();
    }
    writeFileSync(join(allowed, 'fake.db'), 'not a database at all');
    symlinkSync(secret, join(allowed, 'link.db'));
    process.env.PAARVIX_SQLITE_ALLOWED_DIRS = `${allowed}, relative/dir, /does/not/exist`;
    process.env.PAARVIX_DATA_DIR = join(root, 'data');
  });
  afterAll(() => {
    delete process.env.PAARVIX_SQLITE_ALLOWED_DIRS;
    delete process.env.PAARVIX_DATA_DIR;
    rmSync(root, { recursive: true, force: true });
  });

  it('reads only absolute, existing allowed folders', () => {
    expect(allowedDirs()).toEqual([allowed]);
    expect(dataDir()).toBe(join(root, 'data'));
  });

  it('accepts a database inside an allowed folder', () => {
    expect(conn.validateConfig({ path: db })).toEqual({ mode: 'path', path: db });
  });

  it.each([
    ['outside the folder', () => secret, /not in a folder/],
    ['dot-dot escape', () => join(allowed, '..', 'outside', 'secret.db'), /not in a folder/],
    ['symlink escape', () => join(allowed, 'link.db'), /not in a folder/],
    ['prefix trick', () => `${allowed}-evil/x.db`, /no file/],
    ['relative path', () => 'college.db', /full path/],
    ['folder', () => allowed, /not a file/],
    ['not SQLite', () => join(allowed, 'fake.db'), /not an SQLite/],
    ['missing', () => join(allowed, 'none.db'), /no file/],
  ])('refuses %s', (_n, path, msg) => {
    expect(() => conn.validateConfig({ path: path() })).toThrow(msg);
  });

  it('refuses every server path when no folder is allowed', () => {
    const saved = process.env.PAARVIX_SQLITE_ALLOWED_DIRS;
    delete process.env.PAARVIX_SQLITE_ALLOWED_DIRS;
    expect(() => conn.validateConfig({ path: db })).toThrow(/turned off/);
    process.env.PAARVIX_SQLITE_ALLOWED_DIRS = saved;
  });

  it('assertSqliteFile', () => {
    expect(() => assertSqliteFile(db)).not.toThrow();
    expect(() => assertSqliteFile(join(root, 'nope'))).toThrow(/could not be opened/);
  });

  it('stores, queries and removes an upload in a read-only worker', async () => {
    await conn.storeUpload('ds-1/../x', db);
    const ds = { id: 'ds-1/../x', type: 'sqlite', config: { mode: 'upload' } };
    const schema = await conn.discoverSchema(ds);
    expect(schema[0].columns.map((c) => c.type)).toEqual(['text', 'number', 'boolean', 'date']);

    const r = await conn.query(ds, { table: 'results', columns: ['dept', 'marks'] }, ctx([{ column: 'dept', op: 'eq', value: 'CSE' }]));
    expect(r.rows).toEqual([{ dept: 'CSE', marks: 90 }]);

    const raw = await conn.runSql(ds, 'select dept from results where marks > ?', [50], ctx());
    expect(raw.rows).toEqual([{ dept: 'CSE' }]);
    await expect(conn.runSql(ds, 'delete from results', [], ctx())).rejects.toThrow();
    await expect(conn.query(ds, { table: 'gone' }, ctx())).rejects.toThrow(/no longer exists/);
    await conn.testConnection(ds);

    await conn.removeUpload(ds.id);
    await expect(conn.testConnection(ds)).rejects.toThrow();
  });

  it('storeUpload refuses files that are not SQLite', async () => {
    await expect(conn.storeUpload('x', join(allowed, 'fake.db'))).rejects.toThrow(/not an SQLite/);
  });
});
