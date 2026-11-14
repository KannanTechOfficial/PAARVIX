/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import { readFile, stat } from 'node:fs/promises';
import { kind } from './infer';
import { LIMITS, MAX_CELL_CHARS, type Limits, type SheetRows } from './workbook';

/** The largest CSV read. The upload limit is the same, so this only guards server-side callers. */
export const MAX_CSV_BYTES = 50 * 1024 * 1024;
const DELIMITERS = [',', ';', '\t', '|'];
const SAMPLE_LINES = 30;

/**
 * Turns the bytes into text. A byte-order mark wins; then UTF-8 if the bytes are valid UTF-8;
 * else Windows-1252, which is what Excel on Windows writes when it saves "CSV".
 */
export function decodeCsv(buf: Buffer): { text: string; encoding: string } {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: buf.subarray(3).toString('utf8'), encoding: 'utf-8' };
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.subarray(2).toString('utf16le'), encoding: 'utf-16le' };
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2));
    body.swap16();
    return { text: body.toString('utf16le'), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    try {
      return { text: new TextDecoder('windows-1252').decode(buf), encoding: 'windows-1252' };
    } catch {
      return { text: buf.toString('latin1'), encoding: 'latin1' };
    }
  }
}

/** Field counts per line for one delimiter, honouring quotes. Only the first lines are looked at. */
function fieldCounts(text: string, delimiter: string): number[] {
  const counts: number[] = [];
  let fields = 1;
  let quoted = false;
  for (let i = 0; i < text.length && counts.length < SAMPLE_LINES; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === delimiter) fields++;
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      counts.push(fields);
      fields = 1;
    }
  }
  if (counts.length < SAMPLE_LINES) counts.push(fields);
  return counts.filter((c, i, all) => !(i === all.length - 1 && c === 1)); // a trailing newline is not a line
}

/** The delimiter that splits the most sample lines into the same number of fields (more than one). Comma if none does. */
export function detectDelimiter(text: string): string {
  let best = ',';
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const counts = fieldCounts(text, d);
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    let mode = 1;
    let modeFreq = 0;
    for (const [c, f] of freq) if (f > modeFreq || (f === modeFreq && c > mode)) [mode, modeFreq] = [c, f];
    const score = mode > 1 ? modeFreq * 1000 + mode : 0;
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return best;
}

/** RFC 4180 rows. Quoted fields may hold the delimiter, newlines and doubled quotes. Blank lines are skipped. */
export function* parseCsv(text: string, delimiter: string, lim: Pick<Limits, 'columns' | 'rows'> = LIMITS): Generator<string[]> {
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let rows = 0;
  const cell = (v: string) => {
    if (v.length > MAX_CELL_CHARS) throw new BadRequestException(`A cell is longer than ${MAX_CELL_CHARS} characters`);
    row.push(v);
    if (row.length > lim.columns) throw new BadRequestException(`This file has more than ${lim.columns} columns`);
  };
  const end = function* () {
    cell(field);
    field = '';
    const blank = row.length === 1 && row[0] === '';
    const out = row;
    row = [];
    if (!blank) {
      if (++rows > lim.rows + 1) throw new BadRequestException(`This file has more than ${lim.rows} rows`);
      yield out;
    }
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) {
      cell(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      yield* end();
    } else field += ch;
  }
  if (quoted) throw new BadRequestException('A quoted value is never closed. Please check the file');
  if (field !== '' || row.length) yield* end();
}

/**
 * True when the first row names the columns. It does not when one of its cells is a number, date or
 * true/false like the rows under it; it does when it is all text above typed data, and when everything is text.
 */
export function hasHeader(rows: string[][]): boolean {
  const [first, ...body] = rows;
  if (!first || !body.length) return true;
  return !first.some((c, i) => {
    const k = kind(c);
    return k !== 'text' && body.some((r) => r[i] !== undefined && kind(r[i]) === k);
  });
}

export interface CsvInfo {
  delimiter: string;
  encoding: string;
  header: boolean;
}

/** What was detected, for messages and tests. */
export function inspectCsv(text: string, encoding: string): CsvInfo {
  const delimiter = detectDelimiter(text);
  const sample: string[][] = [];
  for (const r of parseCsv(text.slice(0, 256 * 1024), delimiter, { columns: LIMITS.columns, rows: Infinity })) {
    sample.push(r);
    if (sample.length >= 20) break;
  }
  return { delimiter, encoding, header: hasHeader(sample) };
}

/**
 * Reads a .csv as one sheet, header row first, in the shape `readWorkbook` gives, so the import
 * pipeline (type inference, tables, swap) is shared with Excel. A file without a header gets column_N names.
 */
export async function* readCsv(path: string, overrides: Partial<Limits> = {}): AsyncGenerator<SheetRows> {
  const lim: Limits = { ...LIMITS, ...overrides };
  if ((await stat(path)).size > MAX_CSV_BYTES) throw new BadRequestException('File is larger than 50 MB');
  const buf = await readFile(path);
  if (buf.includes(0) && !(buf[0] === 0xff || buf[0] === 0xfe)) throw new BadRequestException('This does not look like a CSV text file');
  const { text, encoding } = decodeCsv(buf);
  const info = inspectCsv(text, encoding);
  const iter = parseCsv(text, info.delimiter, lim);
  const first = iter.next();
  if (first.done) throw new BadRequestException('This file has no data');
  yield {
    name: 'data',
    rows: (async function* () {
      if (!info.header) yield first.value.map((_, i) => `column_${i + 1}`);
      yield first.value;
      yield* iter;
    })(),
  };
}
