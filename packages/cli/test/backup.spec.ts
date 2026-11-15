/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { backup, isEncrypted, listBackups, readManifest, restoreUploads, timestamp, unpack, verifyArchive } from '../src/backup';
import { readTar, safeJoin, TarWriter } from '../src/tar';
import { ddmmyyyy, humanSize } from '../src/env';

jest.setTimeout(60_000);

async function tarBytes(build: (t: TarWriter) => Promise<void>): Promise<Buffer> {
  const out = new PassThrough();
  const chunks: Buffer[] = [];
  out.on('data', (c) => chunks.push(c));
  const t = new TarWriter(out);
  await build(t);
  await t.finish();
  return Buffer.concat(chunks);
}

describe('tar', () => {
  const root = mkdtempSync(join(tmpdir(), 'pvx-tar-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('round-trips files of any size, long names and unicode', async () => {
    const big = Buffer.alloc(70_000, 7);
    const long = `uploads/${'d'.repeat(90)}/${'f'.repeat(60)}.xlsx`;
    const src = join(root, 'src.bin');
    writeFileSync(src, big);
    const bytes = await tarBytes(async (t) => {
      await t.addBuffer('manifest.json', Buffer.from('{"a":1}'));
      await t.addBuffer('empty.txt', Buffer.alloc(0));
      await t.addFile(long, src, big.length);
      await t.addBuffer('db/தமிழ்.ndjson', Buffer.from('x\n'));
    });
    expect(bytes.length % 512).toBe(0);
    const seen: [string, number, string?][] = [];
    const out = join(root, 'out');
    // Feed in odd-sized chunks so every boundary case in the reader runs.
    const pieces = Array.from({ length: Math.ceil(bytes.length / 333) }, (_, i) => bytes.subarray(i * 333, (i + 1) * 333));
    await readTar(Readable.from(pieces), { root: out, keepInMemory: (n) => n === 'manifest.json' }, (n, s, d) => seen.push([n, s, d?.toString()]));
    expect(seen).toEqual([['manifest.json', 7, '{"a":1}'], ['empty.txt', 0, undefined], [long, 70_000, undefined], ['db/தமிழ்.ndjson', 2, undefined]]);
    expect(readFileSync(join(out, long)).equals(big)).toBe(true);
  });

  it('is readable by the system tar tool', async () => {
    const file = join(root, 'sys.tar');
    writeFileSync(file, await tarBytes((t) => t.addBuffer('a/b.txt', Buffer.from('hello'))));
    let listing = '';
    try {
      listing = execFileSync('tar', ['-tf', file], { encoding: 'utf8' });
    } catch {
      return; // no tar on this machine
    }
    expect(listing.trim()).toBe('a/b.txt');
  });

  it('stops after a wanted entry', async () => {
    const bytes = await tarBytes(async (t) => {
      await t.addBuffer('manifest.json', Buffer.from('{}'));
      await t.addBuffer('other', Buffer.from('x'));
    });
    const seen: string[] = [];
    await readTar(Readable.from([bytes]), { keepInMemory: () => true, stopAfter: (n) => n === 'manifest.json' }, (n) => seen.push(n));
    expect(seen).toEqual(['manifest.json']);
  });

  it('refuses paths that escape, and names too long for ustar', async () => {
    expect(safeJoin('/r', 'a/b')).toBe('/r/a/b');
    expect(safeJoin('/r', '/abs/x')).toBe('/r/abs/x');
    expect(() => safeJoin('/r', '../etc/passwd')).toThrow(/Unsafe/);
    expect(() => safeJoin('/r', 'a/../../x')).toThrow(/Unsafe/);
    const evil = await tarBytes((t) => t.addBuffer('../../evil.txt', Buffer.from('x')));
    await expect(readTar(Readable.from([evil]), { root: join(root, 'safe') }, () => undefined)).rejects.toThrow(/Unsafe/);
    await expect(tarBytes((t) => t.addBuffer('x'.repeat(101), Buffer.alloc(0)))).rejects.toThrow(/too long/);
  });
});

/** A pg Pool stand-in with two tables, enough for the dump code. */
function fakePool() {
  const data: Record<string, string[]> = { 'public.users': ['{"id":1,"name":"Asha"}', '{"id":2,"name":"ரவி"}'], 'paarvix_data.t_1': [] };
  let cursor: string[] = [];
  const client = {
    query: jest.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM pg_class')) return { rows: [{ schema: 'paarvix_data', name: 't_1' }, { schema: 'public', name: 'users' }] };
      if (sql.includes('FROM pg_attribute')) return { rows: [{ name: 'id', type: 'integer', notNull: true }], params };
      const m = /FROM "(\w+)"\."(\w+)"/.exec(sql);
      if (sql.startsWith('DECLARE') && m) cursor = [...data[`${m[1]}.${m[2]}`]];
      if (sql.startsWith('FETCH')) return { rows: cursor.splice(0).map((j) => ({ j })) };
      return { rows: [] };
    }),
    release: jest.fn(),
  };
  return { connect: async () => client, client } as any;
}

describe('backup archives', () => {
  const root = mkdtempSync(join(tmpdir(), 'pvx-bk-'));
  const uploads = join(root, 'uploads');
  beforeAll(() => {
    mkdirSync(join(uploads, 'sub'), { recursive: true });
    writeFileSync(join(uploads, 'sub', 'marks.xlsx'), 'excel bytes');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('writes a checked archive and unpacks it with every file verified', async () => {
    const pool = fakePool();
    const { path, sha256, manifest } = await backup(pool, { dir: join(root, 'out'), uploads, log: () => undefined });
    expect(path).toMatch(/paarvix-backup-\d{8}-\d{6}\.tar\.gz$/);
    expect(readFileSync(`${path}.sha256`, 'utf8')).toContain(sha256);
    expect(await verifyArchive(path)).toBe(true);
    expect(isEncrypted(path)).toBe(false);
    expect(manifest.database.tables).toEqual([{ schema: 'paarvix_data', name: 't_1', rows: 0 }, { schema: 'public', name: 'users', rows: 2 }]);
    expect(Object.keys(manifest.files).sort()).toEqual(['db/paarvix_data.t_1.ndjson', 'db/public.users.ndjson', 'db/tables.json', 'uploads/sub/marks.xlsx']);
    expect(pool.client.query.mock.calls[0][0]).toMatch(/REPEATABLE READ READ ONLY/);
    expect(pool.client.release).toHaveBeenCalled();

    expect((await readManifest(path)).app).toBe('paarvix');
    const { dir } = await unpack(path);
    expect(readFileSync(join(dir, 'db/public.users.ndjson'), 'utf8')).toBe('{"id":1,"name":"Asha"}\n{"id":2,"name":"ரவி"}\n');

    const target = join(root, 'restored-uploads');
    writeFileSync(join(root, 'placeholder'), '');
    restoreUploads(dir, target, () => undefined);
    expect(readFileSync(join(target, 'sub', 'marks.xlsx'), 'utf8')).toBe('excel bytes');
    rmSync(dir, { recursive: true, force: true });
    expect(listBackups(join(root, 'out')).map((b) => [b.encrypted, b.hasChecksum])).toEqual([[false, true]]);
  });

  it('detects a changed archive', async () => {
    const { path } = await backup(fakePool(), { dir: join(root, 'tamper'), uploads, log: () => undefined });
    const bytes = readFileSync(path);
    bytes[bytes.length - 20] ^= 0xff;
    writeFileSync(path, bytes);
    await expect(verifyArchive(path)).rejects.toThrow(/Checksum does not match/);
    rmSync(`${path}.sha256`);
    expect(await verifyArchive(path)).toBe(false);
  });

  it('encrypts with a passphrase and refuses a wrong one', async () => {
    const { path } = await backup(fakePool(), { dir: join(root, 'enc'), uploads, passphrase: 'correct horse', log: () => undefined });
    expect(path.endsWith('.tar.gz.enc')).toBe(true);
    expect(isEncrypted(path)).toBe(true);
    expect(await verifyArchive(path)).toBe(true);
    expect(readFileSync(path).includes(Buffer.from('Asha'))).toBe(false);
    await expect(readManifest(path)).rejects.toThrow(/encrypted/);
    await expect(unpack(path, 'wrong')).rejects.toThrow(/Wrong passphrase|damaged|incorrect header|unexpected end/i);
    const { dir, manifest } = await unpack(path, 'correct horse');
    expect(manifest.uploads).toEqual({ files: 1, bytes: 11 });
    expect(existsSync(join(dir, 'uploads/sub/marks.xlsx'))).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses archives that are not Paarvix backups or are damaged inside', async () => {
    const { createGzip } = await import('node:zlib');
    const make = async (name: string, entries: [string, string][]) => {
      const raw = await tarBytes(async (t) => {
        for (const [n, d] of entries) await t.addBuffer(n, Buffer.from(d));
      });
      const file = join(root, name);
      writeFileSync(file, await new Promise<Buffer>((res) => {
        const gz = createGzip();
        const parts: Buffer[] = [];
        gz.on('data', (c) => parts.push(c)).on('end', () => res(Buffer.concat(parts)));
        gz.end(raw);
      }));
      return file;
    };
    await expect(unpack(await make('a.tar.gz', [['x.txt', 'x']]))).rejects.toThrow(/not a Paarvix backup/);
    await expect(readManifest(await make('b.tar.gz', [['x.txt', 'x']]))).rejects.toThrow(/not a Paarvix backup/);
    const manifest = (files: object, format = 1) => JSON.stringify({ app: 'paarvix', format, files });
    await expect(unpack(await make('c.tar.gz', [['manifest.json', manifest({}, 99)]]))).rejects.toThrow(/newer Paarvix/);
    await expect(unpack(await make('d.tar.gz', [['manifest.json', manifest({ 'db/x': { sha256: 'abc', size: 1 } })], ['db/x', 'y']]))).rejects.toThrow(/Checksum does not match for db\/x/);
    await expect(unpack(await make('e.tar.gz', [['manifest.json', manifest({ 'db/x': { sha256: 'abc', size: 1 } })]]))).rejects.toThrow(/missing db\/x/);
  });

  it('helpers', () => {
    expect(timestamp(new Date(2026, 0, 5, 9, 7, 3))).toBe('20260105-090703');
    expect(ddmmyyyy(new Date(2026, 10, 14, 8, 5))).toBe('14-11-2026 08:05');
    expect([humanSize(500), humanSize(2048), humanSize(5 * 1024 ** 3)]).toEqual(['500 B', '2.0 KB', '5.0 GB']);
    expect(listBackups(join(root, 'none'))).toEqual([]);
  });
});
