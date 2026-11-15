/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeCsv, detectDelimiter, hasHeader, inspectCsv, parseCsv, readCsv } from './csv';
import { kind, normalise } from './infer';

const rows = (text: string, d = ',') => [...parseCsv(text, d)];

describe('decodeCsv', () => {
  it('honours byte-order marks and falls back to Windows-1252', () => {
    expect(decodeCsv(Buffer.from([0xef, 0xbb, 0xbf, 0x61]))).toEqual({ text: 'a', encoding: 'utf-8' });
    expect(decodeCsv(Buffer.from([0xff, 0xfe, 0x61, 0x00]))).toEqual({ text: 'a', encoding: 'utf-16le' });
    expect(decodeCsv(Buffer.from([0xfe, 0xff, 0x00, 0x61]))).toEqual({ text: 'a', encoding: 'utf-16be' });
    expect(decodeCsv(Buffer.from('₹ நன்றி'))).toEqual({ text: '₹ நன்றி', encoding: 'utf-8' });
    expect(decodeCsv(Buffer.from([0x80, 0x41]))).toEqual({ text: '€A', encoding: 'windows-1252' });
  });
});

describe('detectDelimiter', () => {
  it.each([
    ['a,b,c\n1,2,3\n', ','],
    ['a;b;c\n1,5;2;3\n', ';'],
    ['a\tb\n1\t2\n', '\t'],
    ['a|b\n1|2\n', '|'],
    ['"x;y",b\n"1;2",3\n', ','],
    ['single\ncolumn\n', ','],
  ])('%j -> %j', (text, d) => expect(detectDelimiter(text)).toBe(d));
});

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, embedded newlines and CRLF', () => {
    expect(rows('a,"b,c","say ""hi"""\r\n"multi\nline",2,3\r\n')).toEqual([['a', 'b,c', 'say "hi"'], ['multi\nline', '2', '3']]);
  });
  it('skips blank lines and keeps empty cells', () => {
    expect(rows('a,b\n\n1,\n,2')).toEqual([['a', 'b'], ['1', ''], ['', '2']]);
  });
  it('refuses unclosed quotes and too many rows or columns', () => {
    expect(() => rows('"open')).toThrow(/never closed/);
    expect(() => [...parseCsv('a,b,c', ',', { columns: 2, rows: 10 })]).toThrow(/columns/);
    expect(() => [...parseCsv('h\n1\n2\n3', ',', { columns: 5, rows: 2 })]).toThrow(/rows/);
  });
});

describe('hasHeader', () => {
  it('detects headers', () => {
    expect(hasHeader([['name', 'marks'], ['A', '90']])).toBe(true);
    expect(hasHeader([['1', '90'], ['2', '80']])).toBe(false);
    expect(hasHeader([['a', 'b'], ['c', 'd']])).toBe(true);
    expect(hasHeader([['only']])).toBe(true);
    expect(hasHeader([])).toBe(true);
  });
});

describe('Indian formats', () => {
  it('reads DD-MM-YYYY dates day first', () => {
    expect(kind('15-03-2026')).toBe('date');
    expect(normalise('05-01-2026', 'date')).toEqual(new Date(Date.UTC(2026, 0, 5)));
  });
  it('reads lakh grouping and rupee amounts as numbers', () => {
    expect(kind('12,50,000')).toBe('number');
    expect(normalise('12,50,000', 'number')).toBe(1250000);
    expect(normalise('₹ 2,87,00,000.50', 'number')).toBe(28700000.5);
  });
});

describe('readCsv', () => {
  let dir: string;
  beforeAll(async () => (dir = await mkdtemp(join(tmpdir(), 'pvx-csv-'))));
  afterAll(() => rm(dir, { recursive: true, force: true }));
  const file = async (name: string, data: string | Buffer) => {
    const p = join(dir, name);
    await writeFile(p, data);
    return p;
  };
  const collect = async (p: string) => {
    const out: unknown[][] = [];
    for await (const sheet of readCsv(p)) for await (const r of sheet.rows) out.push(r);
    return out;
  };

  it('reads a semicolon file with a header', async () => {
    const p = await file('a.csv', 'name;fee\nAsha;12,50,000\nRavi;5,000\n');
    expect(await collect(p)).toEqual([['name', 'fee'], ['Asha', '12,50,000'], ['Ravi', '5,000']]);
    expect(inspectCsv('name;fee\nAsha;1\n', 'utf-8')).toEqual({ delimiter: ';', encoding: 'utf-8', header: true });
  });

  it('names columns when there is no header', async () => {
    const p = await file('b.csv', '1,15-03-2026\n2,16-03-2026\n');
    expect(await collect(p)).toEqual([['column_1', 'column_2'], ['1', '15-03-2026'], ['2', '16-03-2026']]);
  });

  it('refuses empty and binary files', async () => {
    await expect(collect(await file('c.csv', ''))).rejects.toThrow(/no data/);
    await expect(collect(await file('d.csv', Buffer.from([0x50, 0x4b, 0x00, 0x01])))).rejects.toThrow(/does not look like/);
  });
});
