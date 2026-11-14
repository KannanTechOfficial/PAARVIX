#!/usr/bin/env node
/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Command } from 'commander';
import * as argon2 from 'argon2';
import { backup, isEncrypted, listBackups, readManifest, restoreDatabase, restoreUploads, unpack, verifyArchive } from './backup';
import { ask, backupDir, confirm, ddmmyyyy, humanSize, loadEnv, pool, readStdin, repoRoot, uploadsDir } from './env';

const SUPER_ADMIN = 'super_admin';
const MIN_PASSWORD = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const log = (s: string) => console.log(s);

/** Ids in the same shape Prisma's cuid() makes: "c" and 24 lower-case letters and digits. */
const newId = () => 'c' + [...randomBytes(24)].map((b) => (b % 36).toString(36)).join('');

/** --passphrase, else PAARVIX_BACKUP_PASSPHRASE, else ask (twice when making a backup). */
async function passphrase(opts: { passphrase?: string; encrypt?: boolean }, confirmTwice: boolean): Promise<string | undefined> {
  const given = opts.passphrase ?? process.env.PAARVIX_BACKUP_PASSPHRASE;
  if (given) return given;
  if (!opts.encrypt) return undefined;
  const first = await ask('Passphrase: ', true);
  if (first.length < 8) throw new Error('Use a passphrase of at least 8 characters.');
  if (confirmTwice && (await ask('Type it again: ', true)) !== first) throw new Error('The two passphrases are different.');
  return first;
}

async function password(opts: { password?: string; passwordStdin?: boolean }): Promise<string> {
  let pw = opts.passwordStdin ? await readStdin() : opts.password;
  if (pw === undefined) {
    pw = await ask('New password: ', true);
    if ((await ask('Type it again: ', true)) !== pw) throw new Error('The two passwords are different.');
  }
  if (pw.length < MIN_PASSWORD) throw new Error(`The password must be at least ${MIN_PASSWORD} characters.`);
  return pw;
}

function run<A extends unknown[]>(fn: (...args: A) => Promise<void>) {
  return async (...args: A) => {
    try {
      await fn(...args);
    } catch (e) {
      console.error(`✗ ${(e as Error).message}`);
      process.exitCode = 1;
    }
  };
}

const program = new Command();
program
  .name('paarvix')
  .description('Paarvix command line: backups, database setup and admin accounts.\nReads DATABASE_URL from the environment or the .env file in the Paarvix folder.')
  .version('0.1.0-alpha.0')
  .hook('preAction', () => loadEnv());

program
  .command('backup')
  .description('Back up the app database and uploaded files into one timestamped .tar.gz')
  .option('-d, --dir <folder>', 'where to write the backup (default: ./backups or PAARVIX_BACKUP_DIR)')
  .option('-e, --encrypt', 'encrypt the backup; asks for a passphrase')
  .option('--passphrase <text>', 'encrypt with this passphrase (or set PAARVIX_BACKUP_PASSPHRASE)')
  .option('--uploads <folder>', 'uploads folder to include (default: ./data/uploads or PAARVIX_UPLOADS_DIR)')
  .action(run(async (opts: { dir?: string; encrypt?: boolean; passphrase?: string; uploads?: string }) => {
    const pass = await passphrase(opts, true);
    const db = pool();
    try {
      const result = await backup(db, { dir: resolve(opts.dir ?? backupDir()), uploads: resolve(opts.uploads ?? uploadsDir()), passphrase: pass, log });
      const rows = result.manifest.database.tables.reduce((n, t) => n + t.rows, 0);
      log(`✓ Backup written: ${result.path}`);
      log(`  ${result.manifest.database.tables.length} tables, ${rows} rows, ${result.manifest.uploads.files} uploaded file(s)${pass ? ', encrypted' : ''}`);
      log(`  SHA-256 ${result.sha256} (also in ${result.path}.sha256)`);
      if (pass) log('  Keep the passphrase safe: without it this backup cannot be opened.');
    } finally {
      await db.end();
    }
  }));

program
  .command('restore <file>')
  .description('Restore a backup. Replaces everything in the database and the uploads folder.')
  .option('-y, --yes', 'do not ask for confirmation')
  .option('--passphrase <text>', 'passphrase of an encrypted backup (or set PAARVIX_BACKUP_PASSPHRASE)')
  .option('--uploads <folder>', 'uploads folder to restore into (default: ./data/uploads or PAARVIX_UPLOADS_DIR)')
  .option('--no-uploads', 'restore only the database')
  .action(run(async (file: string, opts: { yes?: boolean; passphrase?: string; uploads?: string | boolean }) => {
    const path = resolve(file);
    if (!existsSync(path)) throw new Error(`No such file: ${path}`);
    log('Checking the backup…');
    if (await verifyArchive(path)) log('  ✓ archive checksum matches');
    else log(`  ! no ${file}.sha256 next to it; checking each file inside instead`);
    const pass = await passphrase({ passphrase: opts.passphrase, encrypt: isEncrypted(path) }, false);
    const { dir, manifest } = await unpack(path, pass);
    try {
      log(`  ✓ every file inside matches its checksum`);
      const rows = manifest.database.tables.reduce((n, t) => n + t.rows, 0);
      log(`Backup from ${ddmmyyyy(new Date(manifest.createdAt))}: ${manifest.database.tables.length} tables, ${rows} rows, ${manifest.uploads.files} uploaded file(s).`);
      if (!opts.yes && !(await confirm('This replaces ALL current Paarvix data with the backup. Stop Paarvix first.'))) {
        log('Nothing was changed.');
        return;
      }
      const db = pool();
      try {
        log('Restoring the database…');
        await restoreDatabase(db, dir, log);
      } finally {
        await db.end();
      }
      if (opts.uploads !== false) restoreUploads(dir, resolve(typeof opts.uploads === 'string' ? opts.uploads : uploadsDir()), log);
      log('✓ Restore complete. Start Paarvix again. Everyone will need to sign in again if sessions changed.');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }));

program
  .command('list')
  .alias('list-backups')
  .description('List backups in the backup folder, newest first')
  .option('-d, --dir <folder>', 'backup folder (default: ./backups or PAARVIX_BACKUP_DIR)')
  .action(run(async (opts: { dir?: string }) => {
    const dir = resolve(opts.dir ?? backupDir());
    const items = listBackups(dir);
    if (!items.length) {
      log(`No backups in ${dir}. Make one with: paarvix backup`);
      return;
    }
    log(`Backups in ${dir}:`);
    for (const b of items) {
      let summary = '';
      if (!b.encrypted) {
        const m = await readManifest(b.path).catch(() => null);
        summary = m ? `${m.database.tables.reduce((n, t) => n + t.rows, 0)} rows, ${m.uploads.files} file(s)` : 'cannot read: damaged?';
      } else summary = 'encrypted';
      log(`  ${b.name}  ${ddmmyyyy(b.modified)}  ${humanSize(b.size).padStart(9)}  ${summary}${b.hasChecksum ? '' : '  (no .sha256)'}`);
    }
  }));

program
  .command('migrate')
  .description('Create or update the database tables to match this version of Paarvix')
  .action(run(async () => {
    const root = repoRoot();
    const prisma = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'prisma.cmd' : 'prisma');
    if (!existsSync(prisma)) throw new Error('Prisma is not installed here. Run npm install in the Paarvix folder first.');
    const schema = join(root, 'apps/api/prisma/schema.prisma');
    // Paarvix keeps its schema in schema.prisma and applies it with db push; a migrations folder, if one is added later, wins.
    const args = existsSync(join(root, 'apps/api/prisma/migrations'))
      ? ['migrate', 'deploy', `--schema=${schema}`]
      : ['db', 'push', `--schema=${schema}`];
    log(`Running prisma ${args.slice(0, 2).join(' ')}…`);
    const r = spawnSync(prisma, args, { cwd: root, stdio: 'inherit', env: process.env });
    if (r.status !== 0) throw new Error('The database update failed; see the messages above.');
    log('✓ Database is up to date.');
  }));

program
  .command('create-admin')
  .description('Create a Super Admin account (for example when nobody can sign in)')
  .requiredOption('--email <email>', 'email to sign in with')
  .requiredOption('--name <name>', 'full name')
  .option('--password <password>', 'password (asks when left out; prefer --password-stdin in scripts)')
  .option('--password-stdin', 'read the password from standard input')
  .action(run(async (opts: { email: string; name: string; password?: string; passwordStdin?: boolean }) => {
    const email = opts.email.trim().toLowerCase();
    if (!EMAIL.test(email)) throw new Error('Enter a valid email.');
    const name = opts.name.trim();
    if (name.length < 2 || name.length > 100) throw new Error('The name must be 2 to 100 characters.');
    const pw = await password(opts);
    const db = pool();
    try {
      const role = await db.query<{ id: string }>('SELECT id FROM roles WHERE key = $1', [SUPER_ADMIN]);
      if (!role.rowCount) throw new Error('Roles are not set up yet. Start Paarvix once (it creates them), then try again.');
      const exists = await db.query('SELECT 1 FROM users WHERE lower(email) = $1', [email]);
      if (exists.rowCount) throw new Error('A user with this email already exists. Use reset-password instead.');
      const hash = await argon2.hash(pw, { type: argon2.argon2id });
      await db.query(
        `INSERT INTO users (id, email, name, password_hash, role_id, updated_at) VALUES ($1, $2, $3, $4, $5, now())`,
        [newId(), email, name, hash, role.rows[0].id],
      );
      log(`✓ Super Admin ${email} created. They can sign in now.`);
    } finally {
      await db.end();
    }
  }));

program
  .command('reset-password <email>')
  .description('Set a new password for an account and sign it out on every device')
  .option('--password <password>', 'new password (asks when left out; prefer --password-stdin in scripts)')
  .option('--password-stdin', 'read the new password from standard input')
  .option('--reset-two-step', 'also turn off two-step sign-in, for someone who lost their phone and recovery codes')
  .option('--activate', 'also re-activate the account if it was deactivated')
  .action(run(async (emailArg: string, opts: { password?: string; passwordStdin?: boolean; resetTwoStep?: boolean; activate?: boolean }) => {
    const email = emailArg.trim().toLowerCase();
    const db = pool();
    try {
      const user = await db.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = $1', [email]);
      if (!user.rowCount) throw new Error(`No account with the email ${email}.`);
      const id = user.rows[0].id;
      const hash = await argon2.hash(await password(opts), { type: argon2.argon2id });
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE users SET password_hash = $2, session_version = session_version + 1, updated_at = now()${opts.activate ? ', is_active = true' : ''} WHERE id = $1`,
          [id, hash],
        );
        await client.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'password_reset' WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
        if (opts.resetTwoStep) {
          await client.query(
            'UPDATE users SET totp_enabled = false, totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1',
            [id],
          );
          await client.query('DELETE FROM recovery_codes WHERE user_id = $1', [id]);
        }
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
      log(`✓ Password changed for ${email}. They are signed out everywhere${opts.resetTwoStep ? ', and two-step sign-in is off' : ''}.`);
    } finally {
      await db.end();
    }
  }));

program.parseAsync(process.argv);
