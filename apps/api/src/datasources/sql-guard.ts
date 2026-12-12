/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import { Parser } from 'node-sql-parser';

export type SqlDialect = 'postgres' | 'mysql' | 'sqlite' | 'mssql';

const parser = new Parser();
const MAX_SQL_LENGTH = 100_000;

/** Statement keywords that can change data or the server, wherever they appear in the tree. */
const WRITE_TYPES = new Set(['insert', 'update', 'delete', 'replace', 'create', 'drop', 'alter', 'truncate', 'grant', 'revoke', 'merge', 'call', 'exec', 'set', 'lock', 'unlock', 'use', 'load', 'copy']);

/** Walks the whole tree, so a write hidden inside a WITH or a subquery is found too. */
function containsWrite(node: unknown, depth = 0): boolean {
  if (depth > 200 || node === null || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some((n) => containsWrite(n, depth + 1));
  const n = node as Record<string, unknown>;
  if (typeof n.type === 'string' && WRITE_TYPES.has(n.type.toLowerCase())) return true;
  // SELECT ... INTO creates a table.
  if (n.type === 'select' && n.into && (n.into as { expr?: unknown }).expr) return true;
  return Object.values(n).some((v) => containsWrite(v, depth + 1));
}

/**
 * T-SQL needs no semicolon between statements, so "SELECT 1 SHUTDOWN" is two statements to SQL Server
 * while a parser may read SHUTDOWN as a column alias. These words are refused anywhere outside strings,
 * comments and quoted names, whatever the parser thinks. The OPEN* functions reach other servers.
 */
const TSQL_DENY = new Set([
  'insert', 'update', 'delete', 'merge', 'truncate', 'drop', 'alter', 'create', 'grant', 'revoke', 'deny', 'exec', 'execute',
  'shutdown', 'kill', 'backup', 'restore', 'dbcc', 'waitfor', 'use', 'set', 'declare', 'begin', 'commit', 'rollback', 'save',
  'reconfigure', 'bulk', 'into', 'go', 'print', 'raiserror', 'throw', 'checkpoint', 'readtext', 'writetext', 'updatetext',
  'enable', 'disable', 'revert', 'setuser', 'openrowset', 'openquery', 'opendatasource', 'openxml', 'goto', 'return', 'if', 'while',
]);

/** Bare words of T-SQL text: string literals, [names], "names" and comments (which nest in T-SQL) are skipped. Null when unclosed. */
export function tsqlWords(text: string): string[] | null {
  const words: string[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "'") {
      // '' inside a string is an escaped quote.
      i++;
      for (;;) {
        if (i >= text.length) return null;
        if (text[i] === "'" && text[i + 1] === "'") i += 2;
        else if (text[i] === "'") break;
        else i++;
      }
      i++;
    } else if (c === '[' || c === '"') {
      const close = c === '[' ? ']' : '"';
      i++;
      for (;;) {
        if (i >= text.length) return null;
        if (text[i] === close && text[i + 1] === close) i += 2;
        else if (text[i] === close) break;
        else i++;
      }
      i++;
    } else if (c === '-' && text[i + 1] === '-') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      let depth = 0;
      do {
        if (i >= text.length) return null;
        if (text[i] === '/' && text[i + 1] === '*') { depth++; i += 2; }
        else if (text[i] === '*' && text[i + 1] === '/') { depth--; i += 2; }
        else i++;
      } while (depth > 0);
    } else if (/[A-Za-z_@#]/.test(c)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9_@#$]/.test(text[j])) j++;
      words.push(text.slice(i, j).toLowerCase());
      i = j;
    } else i++;
  }
  return words;
}

/**
 * Accepts exactly one read-only SELECT (including WITH). Fails closed: text the parser
 * cannot read is refused, never waved through. The read-only transaction stays the final barrier.
 */
export function assertReadOnlySql(sql: string, dialect: SqlDialect = 'postgres'): string {
  const text = typeof sql === 'string' ? sql.trim().replace(/;\s*$/, '') : '';
  if (!text) throw new BadRequestException('Write a SELECT query first');
  if (text.length > MAX_SQL_LENGTH) throw new BadRequestException('This query is too long');
  if (!/^(select|with)\b/i.test(text) || text.includes(';')) {
    throw new BadRequestException('Only a single SELECT or WITH statement is allowed');
  }

  // The MySQL connector also serves MariaDB, so MariaDB's grammar is tried when MySQL's cannot read the text.
  // Each attempt is a full parse; text neither grammar can read is still refused.
  if (dialect === 'mssql') {
    const words = tsqlWords(text);
    if (!words) throw new BadRequestException('A quote, bracket or comment in this query is not closed');
    const bad = words.find((w) => TSQL_DENY.has(w));
    if (bad) throw new BadRequestException(`"${bad.toUpperCase()}" is not allowed: only a single read-only SELECT can run`);
  }

  const grammars = dialect === 'mysql' ? ['MySQL', 'MariaDB'] : dialect === 'sqlite' ? ['Sqlite'] : dialect === 'mssql' ? ['TransactSQL'] : ['PostgresQL'];
  let ast: unknown;
  let lastError: unknown;
  for (const database of grammars) {
    try {
      ast = parser.astify(text, { database });
      break;
    } catch (e) {
      lastError = e;
    }
  }
  if (ast === undefined) {
    const e = lastError;
    const where = (e as { location?: { start?: { line?: number; column?: number } } }).location?.start;
    const at = where?.line ? ` (line ${where.line}, column ${where.column})` : '';
    throw new BadRequestException(`Paarvix could not read this query${at}. Check the SQL, or use the builder.`);
  }

  const statements = Array.isArray(ast) ? ast : [ast];
  if (statements.length !== 1 || (statements[0] as { type?: string })?.type !== 'select') {
    throw new BadRequestException('Only a single SELECT or WITH statement is allowed');
  }
  if (containsWrite(statements[0])) throw new BadRequestException('This query would change data, so it is not allowed');
  return text;
}
