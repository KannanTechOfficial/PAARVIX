/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import type { SecurityContext, TableSchema } from '@paarvix/shared';
import { MssqlConnector } from './connectors/mssql.connector';
import { compileQuery } from './query-compiler';
import { assertReadOnlySql } from './sql-guard';

const ctx: SecurityContext = { userId: 'u1', role: 'hod', permissions: [], tenantId: null, rowFilters: [{ column: 'Dept', op: 'eq', value: 'CSE' }] };
const table: TableSchema = { name: 'marks', storageName: 'dbo.marks', columns: [{ name: 'Dept', type: 'text' }, { name: 'Score', type: 'number' }] };

describe('SQL Server read-only guard', () => {
  it('accepts single SELECT and WITH statements in T-SQL', () => {
    expect(assertReadOnlySql('SELECT TOP 10 [Dept], Score FROM dbo.[marks] WITH (NOLOCK) ORDER BY Score DESC', 'mssql')).toContain('TOP 10');
    expect(assertReadOnlySql('WITH c AS (SELECT 1 AS a) SELECT * FROM c', 'mssql')).toContain('WITH c');
    expect(assertReadOnlySql("SELECT [update], N'it''s' AS t FROM t -- delete in a comment", 'mssql')).toContain('[update]');
  });

  it.each([
    'SELECT 1 SHUTDOWN',
    'SELECT 1 DELETE FROM marks',
    "SELECT 1 EXEC('DROP TABLE marks')",
    'SELECT * INTO copy FROM marks',
    "SELECT * FROM OPENROWSET('SQLNCLI', 'Server=x', 'SELECT 1') AS r",
    "SELECT * FROM OPENQUERY(other, 'SELECT 1')",
    "SELECT a FROM t WAITFOR DELAY '00:00:05'",
    'SELECT 1; DROP TABLE marks',
    'SELECT 1 /* unclosed',
    'SELECT 1 /* nested /* */ DROP TABLE marks',
    "SELECT 'unclosed",
    'EXEC sp_who',
    'DECLARE @a int',
  ])('refuses %s', (sql) => {
    expect(() => assertReadOnlySql(sql, 'mssql')).toThrow(BadRequestException);
  });

  it('accepts a nested comment that is closed', () => {
    expect(assertReadOnlySql('SELECT 1 /* outer /* inner */ still a comment */ AS a', 'mssql')).toContain('AS a');
  });
});

describe('SQL Server query builder', () => {
  it('uses TOP, brackets, @p parameters and applies row rules', () => {
    const c = compileQuery({ table: 'marks', filters: [{ column: 'Score', op: 'gte', value: 40 }], limit: 50 }, table, 'mssql', ctx);
    expect(c.text).toMatch(/^SELECT TOP \(51\) \[Dept\] AS \[f0\], \[Score\] AS \[f1\] FROM \[dbo\]\.\[marks\]/);
    expect(c.text).toContain('[Score] >= @p1 AND [Dept] = @p2');
    expect(c.text).not.toContain('LIMIT');
    expect(c.values).toEqual([40, 'CSE']);
  });

  it('escapes LIKE wildcards including [', () => {
    const c = compileQuery({ table: 'marks', filters: [{ column: 'Dept', op: 'contains', value: 'a[b%' }] }, table, 'mssql', { ...ctx, rowFilters: [] });
    expect(c.text).toContain("LIKE @p1 ESCAPE '\\'");
    expect(c.values[0]).toBe('%a\\[b\\%%');
  });

  it('quotes a ] inside a name', () => {
    const odd: TableSchema = { name: 'x]y', columns: [{ name: 'a]b', type: 'text' }] };
    expect(compileQuery({ table: 'x]y' }, odd, 'mssql', { ...ctx, rowFilters: [] }).text).toContain('[a]]b] AS [f0] FROM [x]]y]');
  });
});

describe('SQL Server config', () => {
  const c = new MssqlConnector();
  it('defaults to port 1433 with TLS on and certificates checked', () => {
    expect(c.validateConfig({ host: 'db.local', database: 'college', user: 'reader', password: 'p' }))
      .toEqual({ host: 'db.local', port: 1433, database: 'college', user: 'reader', password: 'p', encrypt: true, trustServerCertificate: false });
  });
  it('drops the port for a named instance and refuses missing fields', () => {
    expect(c.validateConfig({ host: 'db', instance: 'SQLEXPRESS', database: 'd', user: 'u' })).not.toHaveProperty('port');
    expect(() => c.validateConfig({ host: 'db', database: '', user: 'u' })).toThrow(BadRequestException);
    expect(() => c.validateConfig({ host: 'db', database: 'd', user: 'u', port: 70000 })).toThrow(BadRequestException);
  });
});
