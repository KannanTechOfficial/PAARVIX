/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { ask, backupDir, databaseUrl, humanSize, loadEnv, pool, readStdin, repoRoot, uploadsDir } from '../src/env';

describe('env', () => {
  const saved = { ...process.env };
  const dir = mkdtempSync(join(tmpdir(), 'pvx-env-'));
  afterEach(() => {
    process.env = { ...saved };
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('finds the repo root from inside the checkout', () => {
    expect(repoRoot()).toBe(resolve(__dirname, '../../..'));
  });

  it('loads .env without overriding the shell and skips comments', () => {
    const f = join(dir, '.env');
    writeFileSync(f, '# NOPE_X=1\nPVX_A="quoted"\nPVX_B=plain\r\nPVX_C=\'single\'\nbad line\nPVX_KEEP=file\n');
    process.env.PVX_KEEP = 'shell';
    loadEnv(f);
    expect(process.env.PVX_A).toBe('quoted');
    expect(process.env.PVX_B).toBe('plain');
    expect(process.env.PVX_C).toBe('single');
    expect(process.env.PVX_KEEP).toBe('shell');
    expect(process.env.NOPE_X).toBeUndefined();
    loadEnv(join(dir, 'missing.env'));
  });

  it('requires DATABASE_URL and builds a pool from it', async () => {
    delete process.env.DATABASE_URL;
    expect(() => databaseUrl()).toThrow(/DATABASE_URL is not set/);
    process.env.DATABASE_URL = 'postgres://u:p@127.0.0.1:1/x';
    expect(databaseUrl()).toBe('postgres://u:p@127.0.0.1:1/x');
    const p = pool();
    await p.end();
  });

  it('resolves uploads and backup folders from env or defaults', () => {
    process.env.PAARVIX_UPLOADS_DIR = join(dir, 'u');
    process.env.PAARVIX_BACKUP_DIR = join(dir, 'b');
    expect(uploadsDir()).toBe(join(dir, 'u'));
    expect(backupDir()).toBe(join(dir, 'b'));
    delete process.env.PAARVIX_UPLOADS_DIR;
    delete process.env.PAARVIX_BACKUP_DIR;
    expect(uploadsDir()).toBe(join(repoRoot(), 'data', 'uploads'));
    expect(backupDir()).toBe(join(repoRoot(), 'backups'));
  });

  it('formats sizes across units', () => {
    expect(humanSize(10)).toBe('10 B');
    expect(humanSize(2048)).toBe('2.0 KB');
    expect(humanSize(5 * 1024 ** 3)).toBe('5.0 GB');
    expect(humanSize(3 * 1024 ** 5)).toBe('3072.0 TB');
  });

  it('refuses to prompt without a terminal', () => {
    const tty = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    expect(() => ask('Password? ')).toThrow(/no terminal/);
    Object.defineProperty(process.stdin, 'isTTY', { value: tty, configurable: true });
  });

  it('reads stdin and drops one trailing newline', async () => {
    const fake = Readable.from([Buffer.from('sec'), Buffer.from('ret\n')]);
    const spy = jest.spyOn(process, 'stdin', 'get').mockReturnValue(fake as unknown as typeof process.stdin);
    await expect(readStdin()).resolves.toBe('secret');
    spy.mockRestore();
  });

});
