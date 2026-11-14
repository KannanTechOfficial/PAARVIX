/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Pool } from 'pg';

/** The Paarvix folder: the nearest parent with apps/api/prisma/schema.prisma, else the current folder. */
export function repoRoot(): string {
  for (const start of [process.cwd(), __dirname]) {
    let dir = resolve(start);
    for (;;) {
      if (existsSync(join(dir, 'apps/api/prisma/schema.prisma'))) return dir;
      const up = dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return process.cwd();
}

/** Reads KEY=value lines from .env without overriding what the shell already set. Never prints values. */
export function loadEnv(file = join(repoRoot(), '.env')) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    let value = m[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set. Run this from the Paarvix folder (with its .env), or set DATABASE_URL.');
  return url;
}

export function pool(): Pool {
  return new Pool({ connectionString: databaseUrl(), max: 2 });
}

/** Where uploaded files live. Imported rows are in the database; this folder holds any kept files. */
export function uploadsDir(): string {
  return resolve(process.env.PAARVIX_UPLOADS_DIR || join(repoRoot(), 'data', 'uploads'));
}

export function backupDir(): string {
  return resolve(process.env.PAARVIX_BACKUP_DIR || join(repoRoot(), 'backups'));
}

/** Asks a question on the terminal. hidden=true does not echo what is typed (for passwords). */
export function ask(question: string, hidden = false): Promise<string> {
  if (!process.stdin.isTTY) throw new Error(`${question.trim()} — no terminal to ask on. Pass it as an option instead.`);
  return new Promise((resolvePrompt) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const write = (rl as unknown as { _writeToOutput: (s: string) => void });
      write._writeToOutput = (s: string) => {
        if (s.includes(question)) process.stdout.write(s);
        else if (s === '\r\n' || s === '\n') process.stdout.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolvePrompt(answer);
    });
  });
}

/** Reads a whole value from standard input, for scripts: echo "$PW" | paarvix reset-password … --password-stdin */
export async function readStdin(): Promise<string> {
  const parts: Buffer[] = [];
  for await (const chunk of process.stdin) parts.push(chunk as Buffer);
  return Buffer.concat(parts).toString('utf8').replace(/\r?\n$/, '');
}

export async function confirm(question: string): Promise<boolean> {
  const a = (await ask(`${question} Type yes to continue: `)).trim().toLowerCase();
  return a === 'yes' || a === 'y';
}

/** DD-MM-YYYY HH:mm, the Paarvix date style. */
export function ddmmyyyy(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}
