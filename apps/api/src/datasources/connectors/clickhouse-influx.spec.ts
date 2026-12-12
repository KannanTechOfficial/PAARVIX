/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import type { SecurityContext, TableSchema } from '@paarvix/shared';
import { bindSqlFilters } from '../../dashboards/filters';
import { compileQuery } from '../query-compiler';
import { chColumnType, chParamValue, clickhouseConnector } from './clickhouse.connector';
import { assertInfluxStatement, influxdbConnector, seriesToResult } from './influxdb.connector';
import { assertSingleReadStatement } from './statement-guard';

const ctx: SecurityContext = { userId: 'u', role: 'viewer', permissions: [], tenantId: null, rowFilters: [] };
const ch = { starts: ['select', 'with'], backslash: true };

describe('assertSingleReadStatement', () => {
  it('accepts one SELECT, with a semicolon inside a string or comment', () => {
    expect(assertSingleReadStatement("SELECT ';' AS x -- ; here\n", ch)).toBe("SELECT ';' AS x -- ; here");
    expect(assertSingleReadStatement('WITH a AS (SELECT 1) SELECT * FROM a;', ch)).toBe('WITH a AS (SELECT 1) SELECT * FROM a');
    expect(assertSingleReadStatement("SELECT 'it\\'s; fine'", ch)).toContain('fine');
  });

  it('refuses stacked statements, writes and unclosed quotes', () => {
    expect(() => assertSingleReadStatement('SELECT 1; DROP TABLE t', ch)).toThrow(BadRequestException);
    expect(() => assertSingleReadStatement('INSERT INTO t VALUES (1)', ch)).toThrow(BadRequestException);
    expect(() => assertSingleReadStatement("SELECT 'a\\'; DROP TABLE t", ch)).toThrow(BadRequestException);
    expect(() => assertSingleReadStatement('SELECT 1 /* open', ch)).toThrow(BadRequestException);
    expect(() => assertSingleReadStatement('', ch)).toThrow(BadRequestException);
  });

  it('reads backslashes the way the language does', () => {
    // In standard SQL a backslash is plain text, so the string ends at the second quote and the ; is code.
    expect(() => assertSingleReadStatement("SELECT 'a\\'; DROP TABLE t; '", { starts: ['select'], backslash: false })).toThrow(BadRequestException);
  });
});

describe('InfluxQL statements', () => {
  const v1 = { version: '1' as const, language: 'influxql' as const };
  it('allows SELECT and SHOW, refuses INTO and other statements', () => {
    expect(assertInfluxStatement(v1, 'SELECT mean("usage") FROM "cpu" WHERE time > now() - 1h GROUP BY time(1m)')).toContain('mean');
    expect(assertInfluxStatement(v1, 'SHOW MEASUREMENTS')).toBe('SHOW MEASUREMENTS');
    expect(() => assertInfluxStatement(v1, 'SELECT * INTO "copy" FROM "cpu"')).toThrow(BadRequestException);
    expect(() => assertInfluxStatement(v1, 'DROP MEASUREMENT "cpu"')).toThrow(BadRequestException);
    expect(() => assertInfluxStatement(v1, 'SELECT 1; DROP DATABASE x')).toThrow(BadRequestException);
    // "into" inside a quoted name is only a name.
    expect(assertInfluxStatement(v1, 'SELECT "into" FROM "cpu"')).toContain('"into"');
  });

  it('allows SELECT and WITH on InfluxDB 3 SQL', () => {
    const v3 = { version: '3' as const, language: 'sql' as const };
    expect(assertInfluxStatement(v3, 'SELECT * FROM cpu')).toBe('SELECT * FROM cpu');
    expect(() => assertInfluxStatement(v3, 'SHOW TABLES')).toThrow(BadRequestException);
  });
});

describe('ClickHouse parameters', () => {
  it('binds dashboard values as typed parameters, never as SQL text', () => {
    const range = { from: Date.UTC(2026, 0, 1), to: Date.UTC(2026, 0, 2) };
    const out = bindSqlFilters("SELECT * FROM t WHERE ts >= {{range.from}} AND dept IN ({{dept}})", [{ id: 'dept', label: 'Dept', type: 'select' }], { dept: ["CSE'; DROP", 'ECE'] }, 'clickhouse', false, range);
    expect(out.sql).toBe("SELECT * FROM t WHERE ts >= {p1:DateTime64(3, 'UTC')} AND dept IN ({p2:String}, {p3:String})");
    expect(out.values[1]).toBe("CSE'; DROP");
  });

  it('writes values in the escaped text form', () => {
    expect(chParamValue(null)).toBe('\\N');
    expect(chParamValue('a\tb\\c\n')).toBe('a\\tb\\\\c\\n');
    expect(chParamValue(new Date(Date.UTC(2026, 0, 1, 5, 6, 7, 8)))).toBe('2026-01-01 05:06:07.008');
    expect(chParamValue(true)).toBe('true');
    expect(() => chParamValue({})).toThrow(BadRequestException);
  });

  it('compiles builder queries with quoted names and parameters, and row rules', () => {
    const table: TableSchema = { name: 'visits', storageName: 'web.visits', columns: [{ name: 'dept', type: 'text' }, { name: 'n"x', type: 'number' }] };
    const c = compileQuery({ table: 'visits', filters: [{ column: 'n"x', op: 'gt', value: 2.5 }] }, table, 'clickhouse', { ...ctx, rowFilters: [{ column: 'dept', op: 'eq', value: 'CSE' }] });
    expect(c.text).toBe('SELECT "dept" AS "f0", "n\\"x" AS "f1" FROM "web"."visits" WHERE "n\\"x" > {p1:Float64} AND "dept" = {p2:String} LIMIT 10001');
    expect(c.values).toEqual([2.5, 'CSE']);
  });

  it('maps column types', () => {
    expect(chColumnType('Nullable(UInt64)')).toBe('number');
    expect(chColumnType("LowCardinality(Nullable(DateTime64(3, 'UTC')))")).toBe('date');
    expect(chColumnType('Bool')).toBe('boolean');
    expect(chColumnType('Array(String)')).toBe('text');
  });
});

describe('connector config', () => {
  it('refuses addresses with sign-in details and keeps secrets apart', () => {
    expect(() => clickhouseConnector.validateConfig({ url: 'http://u:p@ch:8123' })).toThrow(BadRequestException);
    expect(clickhouseConnector.validateConfig({ url: 'http://ch:8123/', password: 's' })).toEqual({ url: 'http://ch:8123', user: 'default', password: 's' });
    expect(() => influxdbConnector.validateConfig({ url: 'http://influx:8086', version: '2', database: 'b' })).toThrow(BadRequestException);
    expect(influxdbConnector.validateConfig({ url: 'http://influx:8086', version: '3', database: 'db', language: 'sql', auth: { type: 'token' }, authSecret: 't' }))
      .toEqual({ url: 'http://influx:8086', version: '3', database: 'db', language: 'sql', auth: { type: 'token' }, authSecret: 't' });
  });
});

describe('InfluxQL results', () => {
  it('turns grouped series over time into one column per series', () => {
    const r = seriesToResult([
      { name: 'cpu', tags: { host: 'a' }, columns: ['time', 'mean'], values: [[0, 1], [60_000, 2]] },
      { name: 'cpu', tags: { host: 'b' }, columns: ['time', 'mean'], values: [[0, 3], [60_000, 4]] },
    ]);
    expect(r.fields).toEqual(['time', 'a', 'b']);
    expect(r.rows[1]).toEqual({ time: '1970-01-01T00:01:00.000Z', a: 2, b: 4 });
    expect(r.timeSeries).toBe(true);
  });

  it('keeps one row per point with tags as columns otherwise', () => {
    const r = seriesToResult([
      { name: 'cpu', tags: { host: 'a' }, columns: ['time', 'last'], values: [[0, 1]] },
      { name: 'cpu', tags: { host: 'b' }, columns: ['time', 'last'], values: [[0, 3]] },
    ]);
    expect(r.fields).toEqual(['host', 'time', 'last']);
    expect(r.rows).toEqual([{ host: 'a', time: '1970-01-01T00:00:00.000Z', last: 1 }, { host: 'b', time: '1970-01-01T00:00:00.000Z', last: 3 }]);
  });
});
