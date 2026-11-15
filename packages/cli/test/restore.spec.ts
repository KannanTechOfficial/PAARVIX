/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { restoreDatabase, TableInfo } from '../src/backup';

/** A fake pg pool that records SQL and answers the catalogue queries restore makes. */
function fakePool(present: { schema: string; name: string }[], opts: { failOn?: RegExp } = {}) {
  const sql: string[] = [];
  const client = {
    released: false,
    async query(text: string, params?: unknown[]) {
      sql.push(text);
      if (opts.failOn?.test(text)) throw new Error('boom');
      if (text.includes('FROM pg_class')) return { rows: present };
      if (text.includes('FROM pg_constraint')) return { rows: [{ tbl: 'users', name: 'fk_u', def: 'FOREIGN KEY (x) REFERENCES y(id)' }] };
      if (text.includes('FROM pg_attribute')) return { rows: [{ name: 'id', type: 'integer', notNull: true }, { name: 'name', type: 'text', notNull: false }] };
      void params;
      return { rows: [] };
    },
    release() {
      client.released = true;
    },
  };
  return { pool: { connect: async () => client } as unknown as Pool, sql, client };
}

describe('restoreDatabase', () => {
  let dir: string;
  const tables: TableInfo[] = [
    { schema: 'public', name: 'users', columns: [{ name: 'id', type: 'integer', notNull: true }, { name: 'gone', type: 'text', notNull: false }], rows: 3, file: 'db/users.ndjson' },
    { schema: 'public', name: 'old_table', columns: [], rows: 0, file: 'db/old.ndjson' },
    { schema: 'paarvix_data', name: 'ds_1', columns: [{ name: 'id', type: 'integer', notNull: true }, { name: 'name', type: 'text', notNull: false }], rows: 1, file: 'db/ds_1.ndjson' },
  ];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pvx-restore-'));
    mkdirSync(join(dir, 'db'));
    writeFileSync(join(dir, 'db/tables.json'), JSON.stringify(tables));
    writeFileSync(join(dir, 'db/users.ndjson'), '{"id":1}\n\n{"id":2}\n{"id":3}');
    writeFileSync(join(dir, 'db/ds_1.ndjson'), '{"id":1,"name":"a"}\n');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('loads shared columns, skips dropped tables and restores foreign keys in one transaction', async () => {
    const { pool, sql, client } = fakePool([{ schema: 'public', name: 'users' }]);
    const log: string[] = [];
    await restoreDatabase(pool, dir, (s) => log.push(s));
    expect(sql[0]).toBe('BEGIN');
    expect(sql.at(-1)).toBe('COMMIT');
    expect(sql).toContain('ALTER TABLE users DROP CONSTRAINT "fk_u"');
    expect(sql.some((s) => s.startsWith('TRUNCATE "public"."users"'))).toBe(true);
    expect(sql.some((s) => s.startsWith('CREATE TABLE "paarvix_data"."ds_1" ("id" integer NOT NULL, "name" text)'))).toBe(true);
    const insert = sql.find((s) => s.startsWith('INSERT INTO "public"."users"'))!;
    expect(insert).toContain('("id")');
    expect(insert).not.toContain('gone');
    expect(log.join('\n')).toMatch(/skipped old_table/);
    expect(log.join('\n')).toMatch(/public\.users: 3 rows/);
    expect(client.released).toBe(true);
  });

  it('refuses an empty database', async () => {
    const { pool, sql } = fakePool([]);
    await expect(restoreDatabase(pool, dir, () => undefined)).rejects.toThrow(/paarvix migrate/);
    expect(sql).toContain('ROLLBACK');
  });

  it('rolls back when a row count does not match', async () => {
    writeFileSync(join(dir, 'db/users.ndjson'), '{"id":1}\n');
    const { pool, sql } = fakePool([{ schema: 'public', name: 'users' }]);
    await expect(restoreDatabase(pool, dir, () => undefined)).rejects.toThrow(/expected 3 rows, loaded 1/);
    expect(sql).toContain('ROLLBACK');
    expect(sql).not.toContain('COMMIT');
  });
});
