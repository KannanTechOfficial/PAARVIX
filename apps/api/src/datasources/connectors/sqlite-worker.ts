/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

// Runs one SQLite request in its own process. better-sqlite3 is synchronous and cannot be interrupted,
// so the parent enforces the time limit by killing this process. See sqlite.connector.ts.

import Database from 'better-sqlite3';

export type SqliteRequest =
  | { op: 'test' | 'schema'; path: string }
  | { op: 'query'; path: string; sql: string; values: unknown[]; maxRows: number };

export interface SqliteColumn {
  name: string;
  type: string;
}

export type SqliteResponse =
  | { ok: true; tables?: { name: string; columns: SqliteColumn[] }[]; fields?: string[]; rows?: Record<string, unknown>[] }
  | { ok: false; message: string };

/** better-sqlite3 binds no booleans; big integers become numbers when safe, else text. */
const bindable = (v: unknown) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
const plain = (v: unknown) => (typeof v === 'bigint' ? (Number.isSafeInteger(Number(v)) ? Number(v) : v.toString()) : Buffer.isBuffer(v) ? `<${v.length} bytes>` : v);

function run(req: SqliteRequest): SqliteResponse {
  const db = new Database(req.path, { readonly: true, fileMustExist: true });
  try {
    db.pragma('query_only = ON'); // a second barrier after read-only mode
    if (req.op === 'test') {
      db.prepare('SELECT count(*) FROM sqlite_master').get();
      return { ok: true };
    }
    if (req.op === 'schema') {
      const names = db
        .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all() as { name: string }[];
      const tables = names.map(({ name }) => ({
        name,
        columns: (db.prepare('SELECT name, type FROM pragma_table_info(?)').all(name) as SqliteColumn[]).map((c) => ({ name: c.name, type: c.type ?? '' })),
      }));
      return { ok: true, tables };
    }
    if (req.op !== 'query') return { ok: false, message: 'Unknown request' };
    const stmt = db.prepare(req.sql);
    // The statement must only read. better-sqlite3 asks SQLite itself, so this holds for any SQL text.
    if (!stmt.readonly || !stmt.reader) return { ok: false, message: 'Only a single SELECT or WITH statement is allowed' };
    const fields = stmt.columns().map((c) => c.name);
    const rows: Record<string, unknown>[] = [];
    for (const row of stmt.iterate(...req.values.map(bindable)) as Iterable<Record<string, unknown>>) {
      rows.push(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, plain(v)])));
      if (rows.length > req.maxRows) break; // one past the cap tells the caller it was truncated
    }
    return { ok: true, fields, rows };
  } finally {
    db.close();
  }
}

if (process.send) {
  process.on('disconnect', () => process.exit(1));
  process.once('message', (req: SqliteRequest) => {
    let res: SqliteResponse;
    try {
      res = run(req);
    } catch (e) {
      // SQLite's own messages name tables and columns, never row values, and help fix a query.
      res = { ok: false, message: String((e as Error)?.message ?? 'SQLite error').slice(0, 300) };
    }
    process.send!(res, () => process.exit(0));
  });
}
