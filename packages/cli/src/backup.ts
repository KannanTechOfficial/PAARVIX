/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

// Backup and restore of a Paarvix install: the app database (every table Paarvix owns, including
// imported sheets in paarvix_data) and the uploads folder, in one .tar.gz.
//
// Archive layout:
//   manifest.json            what is inside, with a SHA-256 for every other file
//   db/tables.json           each table's columns and types
//   db/<schema>.<table>.ndjson   one row per line, as Postgres's own JSON for the row
//   uploads/...              the uploads folder as it was
// Next to the archive, <name>.sha256 holds the archive's own checksum (sha256sum format).
// With a passphrase, the archive is encrypted (AES-256-GCM, key from scrypt) and named .tar.gz.enc.

import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt as scryptCb } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  closeSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  cpSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { PassThrough, type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { TarWriter, readTar, safeJoin } from './tar';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

export const FORMAT = 1;
const SCHEMAS = ['public', 'paarvix_data'];
const MAGIC = Buffer.from('PVXENC1\n');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const BATCH = 2000;

export interface TableInfo {
  schema: string;
  name: string;
  columns: { name: string; type: string; notNull: boolean }[];
  rows: number;
  file: string;
}

export interface Manifest {
  format: number;
  app: 'paarvix';
  createdAt: string;
  database: { tables: { schema: string; name: string; rows: number }[] };
  uploads: { files: number; bytes: number };
  /** SHA-256 of every file in the archive except this manifest. */
  files: Record<string, { sha256: string; size: number }>;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;
const qualified = (schema: string, name: string) => `${q(schema)}.${q(name)}`;

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function deriveKey(passphrase: string, salt: Buffer) {
  return scrypt(passphrase, salt, 32, SCRYPT);
}

export function timestamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ---- Database ------------------------------------------------------------------------------

async function listTables(db: PoolClient): Promise<{ schema: string; name: string }[]> {
  const { rows } = await db.query<{ schema: string; name: string }>(
    `SELECT n.nspname AS schema, c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname = ANY($1) ORDER BY 1, 2`,
    [SCHEMAS],
  );
  return rows;
}

async function columnsOf(db: PoolClient, schema: string, name: string) {
  const { rows } = await db.query<{ name: string; type: string; notNull: boolean }>(
    `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS "notNull"
     FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    [qualified(schema, name)],
  );
  return rows;
}

/** Dumps every table in one read-only snapshot, so the backup is consistent even while Paarvix runs. */
async function dumpDatabase(pool: Pool, outDir: string, log: (s: string) => void): Promise<TableInfo[]> {
  const db = await pool.connect();
  const tables: TableInfo[] = [];
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const t of await listTables(db)) {
      const file = `db/${t.schema}.${t.name}.ndjson`;
      const path = join(outDir, file);
      mkdirSync(join(outDir, 'db'), { recursive: true });
      const out = createWriteStream(path);
      let count = 0;
      await db.query(`DECLARE pvx_dump NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS j FROM ${qualified(t.schema, t.name)} t`);
      for (;;) {
        const { rows } = await db.query<{ j: string }>(`FETCH ${BATCH} FROM pvx_dump`);
        if (!rows.length) break;
        const text = rows.map((r) => r.j).join('\n') + '\n';
        if (!out.write(text)) await new Promise((r) => out.once('drain', r));
        count += rows.length;
      }
      await db.query('CLOSE pvx_dump');
      await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
      tables.push({ ...t, columns: await columnsOf(db, t.schema, t.name), rows: count, file });
      log(`  ${t.schema}.${t.name}: ${count} rows`);
    }
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    db.release();
  }
  return tables;
}

// ---- Backup --------------------------------------------------------------------------------

export interface BackupOptions {
  dir: string;
  uploads: string;
  passphrase?: string;
  log: (s: string) => void;
}

export async function backup(pool: Pool, opts: BackupOptions): Promise<{ path: string; sha256: string; manifest: Manifest }> {
  mkdirSync(opts.dir, { recursive: true });
  const stage = mkdtempSync(join(tmpdir(), 'paarvix-backup-'));
  try {
    opts.log('Reading the database…');
    const tables = await dumpDatabase(pool, stage, opts.log);
    writeFileSync(join(stage, 'db/tables.json'), JSON.stringify(tables, null, 2));

    const uploadFiles = walk(opts.uploads);
    let uploadBytes = 0;
    if (uploadFiles.length) {
      opts.log(`Copying ${uploadFiles.length} uploaded file(s)…`);
      cpSync(opts.uploads, join(stage, 'uploads'), { recursive: true });
      for (const f of uploadFiles) uploadBytes += statSync(f).size;
    }

    const files: Manifest['files'] = {};
    const entries = walk(stage).map((full) => relative(stage, full).split('\\').join('/')).sort();
    for (const name of entries) {
      files[name] = { sha256: await sha256File(join(stage, name)), size: statSync(join(stage, name)).size };
    }
    const manifest: Manifest = {
      format: FORMAT,
      app: 'paarvix',
      createdAt: new Date().toISOString(),
      database: { tables: tables.map(({ schema, name, rows }) => ({ schema, name, rows })) },
      uploads: { files: uploadFiles.length, bytes: uploadBytes },
      files,
    };

    const name = `paarvix-backup-${timestamp()}.tar.gz${opts.passphrase ? '.enc' : ''}`;
    const path = join(opts.dir, name);
    const hash = createHash('sha256');
    const fileOut = createWriteStream(path, { mode: 0o600 });
    const hashing = new Transform({
      transform(chunk, _enc, cb) {
        hash.update(chunk);
        cb(null, chunk);
      },
    });

    const gzip = createGzip({ level: 6 });
    const tarIn = new PassThrough();
    const stages: NodeJS.ReadWriteStream[] = [gzip];
    let finishEnc: (() => Buffer) | null = null;
    if (opts.passphrase) {
      const salt = randomBytes(SALT_LEN);
      const iv = randomBytes(IV_LEN);
      const cipher = createCipheriv('aes-256-gcm', await deriveKey(opts.passphrase, salt), iv);
      const head = Buffer.concat([MAGIC, salt, iv]);
      hashing.write(head);
      stages.push(cipher);
      finishEnc = () => cipher.getAuthTag();
    }
    const done = pipeline(tarIn, ...(stages as [NodeJS.ReadWriteStream]), hashing, fileOut, { end: !finishEnc });

    const tar = new TarWriter(tarIn);
    await tar.addBuffer('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    for (const entry of entries) await tar.addFile(entry, join(stage, entry), files[entry].size);
    await tar.finish();
    await done;
    if (finishEnc) {
      const tag = finishEnc();
      hash.update(tag);
      await new Promise<void>((resolve, reject) => fileOut.end(tag, (err?: Error | null) => (err ? reject(err) : resolve())));
    }

    const sha256 = hash.digest('hex');
    writeFileSync(`${path}.sha256`, `${sha256}  ${name}\n`, { mode: 0o600 });
    return { path, sha256, manifest };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// ---- Reading a backup ----------------------------------------------------------------------

export const isEncrypted = (path: string) => {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(MAGIC.length);
    readSync(fd, head, 0, MAGIC.length, 0);
    return head.equals(MAGIC);
  } finally {
    closeSync(fd);
  }
};

/** Checks the archive against its .sha256 file. Returns false when there is no .sha256 file. */
export async function verifyArchive(path: string): Promise<boolean> {
  const side = `${path}.sha256`;
  if (!existsSync(side)) return false;
  const expected = readFileSync(side, 'utf8').trim().split(/\s+/)[0]?.toLowerCase();
  const actual = await sha256File(path);
  if (expected !== actual) throw new Error(`Checksum does not match: the backup file is damaged or was changed.\n  expected ${expected}\n  found    ${actual}`);
  return true;
}

/** The archive's tar stream: decrypted when needed, then unzipped. */
async function tarStream(path: string, passphrase?: string): Promise<Readable> {
  if (!isEncrypted(path)) return createReadStream(path).pipe(createGunzip());
  if (!passphrase) throw new Error('This backup is encrypted. Give its passphrase with --passphrase or PAARVIX_BACKUP_PASSPHRASE.');
  const size = statSync(path).size;
  const fd = openSync(path, 'r');
  const head = Buffer.alloc(MAGIC.length + SALT_LEN + IV_LEN);
  const tag = Buffer.alloc(TAG_LEN);
  readSync(fd, head, 0, head.length, 0);
  readSync(fd, tag, 0, TAG_LEN, size - TAG_LEN);
  closeSync(fd);
  const salt = head.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
  const iv = head.subarray(MAGIC.length + SALT_LEN);
  const decipher = createDecipheriv('aes-256-gcm', await deriveKey(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  const gunzip = createGunzip();
  const body = createReadStream(path, { start: head.length, end: size - TAG_LEN - 1 });
  body.on('error', (e) => gunzip.destroy(e));
  decipher.on('error', () => gunzip.destroy(new Error('Wrong passphrase, or the backup file is damaged.')));
  return body.pipe(decipher).pipe(gunzip);
}

/** Reads only the manifest (the first entry). */
export async function readManifest(path: string, passphrase?: string): Promise<Manifest> {
  let manifest: Manifest | null = null;
  const stream = await tarStream(path, passphrase);
  await readTar(stream, { keepInMemory: (n) => n === 'manifest.json', stopAfter: (n) => n === 'manifest.json' }, (n, _s, data) => {
    if (n === 'manifest.json' && data) manifest = JSON.parse(data.toString('utf8')) as Manifest;
  }).catch((e) => {
    if (!manifest) throw e;
  });
  if (!manifest) throw new Error('This file has no Paarvix manifest; it is not a Paarvix backup.');
  return manifest;
}

/** Unpacks into a temporary folder and checks every file against the manifest. */
export async function unpack(path: string, passphrase?: string): Promise<{ dir: string; manifest: Manifest }> {
  const dir = mkdtempSync(join(tmpdir(), 'paarvix-restore-'));
  let manifest: Manifest | null = null;
  try {
    await readTar(await tarStream(path, passphrase), { root: dir, keepInMemory: (n) => n === 'manifest.json' }, (n, _s, data) => {
      if (n === 'manifest.json' && data) manifest = JSON.parse(data.toString('utf8')) as Manifest;
    });
    const m = manifest as Manifest | null;
    if (!m || m.app !== 'paarvix') throw new Error('This file has no Paarvix manifest; it is not a Paarvix backup.');
    if (m.format > FORMAT) throw new Error(`This backup was made by a newer Paarvix (format ${m.format}). Update Paarvix first.`);
    for (const [name, info] of Object.entries(m.files)) {
      const full = safeJoin(dir, name);
      if (!existsSync(full)) throw new Error(`The backup is missing ${name}.`);
      if ((await sha256File(full)) !== info.sha256) throw new Error(`Checksum does not match for ${name}: the backup is damaged.`);
    }
    return { dir, manifest: m };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// ---- Restore -------------------------------------------------------------------------------

async function* ndjsonBatches(path: string): AsyncGenerator<string[]> {
  let rest = '';
  let batch: string[] = [];
  for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line) continue;
      batch.push(line);
      if (batch.length >= BATCH) {
        yield batch;
        batch = [];
      }
    }
  }
  if (rest) batch.push(rest);
  if (batch.length) yield batch;
}

/**
 * Replaces everything in the database with the backup, in one transaction: if anything fails,
 * nothing changes. Foreign keys are dropped while loading (users and dashboards point at each
 * other) and added back at the end, which also checks the data is whole.
 */
export async function restoreDatabase(pool: Pool, dir: string, log: (s: string) => void) {
  const tables = JSON.parse(readFileSync(join(dir, 'db/tables.json'), 'utf8')) as TableInfo[];
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const present = new Set((await listTables(db)).map((t) => `${t.schema}.${t.name}`));
    const missing = tables.filter((t) => t.schema === 'public' && !present.has(`public.${t.name}`));
    if (missing.length === tables.filter((t) => t.schema === 'public').length) {
      throw new Error('The database has no Paarvix tables yet. Run "paarvix migrate" first, then restore.');
    }

    const { rows: fks } = await db.query<{ tbl: string; name: string; def: string }>(
      `SELECT conrelid::regclass::text AS tbl, conname AS name, pg_get_constraintdef(oid) AS def
       FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
    );
    for (const fk of fks) await db.query(`ALTER TABLE ${fk.tbl} DROP CONSTRAINT ${q(fk.name)}`);

    const publicTables = [...present].filter((t) => t.startsWith('public.')).map((t) => qualified('public', t.slice(7)));
    if (publicTables.length) await db.query(`TRUNCATE ${publicTables.join(', ')}`);

    await db.query('DROP SCHEMA IF EXISTS paarvix_data CASCADE');
    await db.query('CREATE SCHEMA paarvix_data');
    for (const t of tables.filter((x) => x.schema === 'paarvix_data')) {
      const cols = t.columns.map((c) => `${q(c.name)} ${c.type}${c.notNull ? ' NOT NULL' : ''}`).join(', ');
      await db.query(`CREATE TABLE ${qualified(t.schema, t.name)} (${cols})`);
    }

    for (const t of tables) {
      if (t.schema === 'public' && !present.has(`public.${t.name}`)) {
        log(`  skipped ${t.name}: this version of Paarvix no longer has it`);
        continue;
      }
      // Only columns both sides have; a column added since the backup gets its default.
      const now = new Set((await columnsOf(db, t.schema, t.name)).map((c) => c.name));
      const cols = t.columns.map((c) => c.name).filter((c) => now.has(c)).map(q).join(', ');
      const target = qualified(t.schema, t.name);
      let count = 0;
      for await (const batch of ndjsonBatches(join(dir, t.file))) {
        await db.query(`INSERT INTO ${target} (${cols}) SELECT ${cols} FROM json_populate_recordset(NULL::${target}, $1::json)`, [
          `[${batch.join(',')}]`,
        ]);
        count += batch.length;
      }
      if (count !== t.rows) throw new Error(`${t.schema}.${t.name}: expected ${t.rows} rows, loaded ${count}.`);
      log(`  ${t.schema}.${t.name}: ${count} rows`);
    }

    for (const fk of fks) await db.query(`ALTER TABLE ${fk.tbl} ADD CONSTRAINT ${q(fk.name)} ${fk.def}`);
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    db.release();
  }
}

/** Puts the uploads folder back as it was in the backup. The old folder is kept beside it until this succeeds. */
export function restoreUploads(dir: string, target: string, log: (s: string) => void) {
  const from = join(dir, 'uploads');
  if (!existsSync(from)) return;
  const old = `${target}.before-restore-${timestamp()}`;
  if (existsSync(target)) cpSync(target, old, { recursive: true });
  rmSync(target, { recursive: true, force: true });
  cpSync(from, target, { recursive: true });
  if (existsSync(old)) rmSync(old, { recursive: true, force: true });
  log(`  uploads: ${walk(target).length} file(s) into ${target}`);
}

export function listBackups(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^paarvix-backup-.*\.tar\.gz(\.enc)?$/.test(f))
    .map((f) => {
      const full = join(dir, f);
      const st = statSync(full);
      return { name: basename(f), path: full, size: st.size, modified: st.mtime, encrypted: f.endsWith('.enc'), hasChecksum: existsSync(`${full}.sha256`) };
    })
    .sort((a, b) => b.modified.getTime() - a.modified.getTime());
}
