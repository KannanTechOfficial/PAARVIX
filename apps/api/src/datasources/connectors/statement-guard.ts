/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';

/**
 * A first check for query languages that node-sql-parser cannot read (ClickHouse SQL, InfluxQL, InfluxDB 3 SQL).
 * It finds the code outside strings, quoted names and comments, and accepts one statement that starts with an
 * allowed word. It fails closed: an unfinished string or comment is refused. The server's own read-only mode
 * (ClickHouse readonly=1, InfluxDB's read-only query endpoints) stays the real barrier.
 */

export interface GuardOptions {
  /** First words accepted, lower case, e.g. ['select', 'with']. */
  starts: string[];
  /** Words refused anywhere in the code, lower case, e.g. ['into'] for InfluxQL. */
  forbidden?: string[];
  /** True when a backslash escapes the next character inside quotes (ClickHouse, InfluxQL). */
  backslash: boolean;
  maxLength?: number;
}

/** The text with every string, quoted name and comment blanked out, so only code is left. */
export function codeOnly(sql: string, backslash: boolean): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) throw new BadRequestException('A comment is not closed');
      out += ' '.repeat(end + 2 - i);
      i = end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      for (;;) {
        if (j >= sql.length) throw new BadRequestException('A quote is not closed');
        if (backslash && sql[j] === '\\') j += 2;
        else if (sql[j] === c && sql[j + 1] === c) j += 2; // a doubled quote stays inside
        else if (sql[j] === c) break;
        else j++;
      }
      // A quoted name keeps a placeholder, so "x"INTO is still seen as two words.
      out += ' '.repeat(j + 1 - i);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Returns the statement without a final semicolon, or refuses it. */
export function assertSingleReadStatement(sql: unknown, opts: GuardOptions): string {
  const text = typeof sql === 'string' ? sql.trim().replace(/;\s*$/, '').trim() : '';
  if (!text) throw new BadRequestException('Write a query first');
  if (text.length > (opts.maxLength ?? 100_000)) throw new BadRequestException('This query is too long');
  if (text.includes('\0')) throw new BadRequestException('This query is not valid');
  const code = codeOnly(text, opts.backslash);
  if (code.includes(';')) throw new BadRequestException('Only one statement is allowed');
  const first = /^\s*\(*\s*([a-zA-Z]+)/.exec(code)?.[1]?.toLowerCase() ?? '';
  if (!opts.starts.includes(first)) {
    throw new BadRequestException(`Only ${opts.starts.map((s) => s.toUpperCase()).join(' or ')} queries are allowed`);
  }
  const words = new Set(code.toLowerCase().match(/[a-z_]+/g) ?? []);
  const bad = opts.forbidden?.find((w) => words.has(w));
  if (bad) throw new BadRequestException(`${bad.toUpperCase()} would change data, so it is not allowed`);
  return text;
}
