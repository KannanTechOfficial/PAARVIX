/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ForbiddenException } from '@nestjs/common';
import type { SecurityContext } from '@paarvix/shared';
import { DatasourcesService } from './datasources.service';
import { compileQuery } from './query-compiler';

const ctx = (attributes: Record<string, string> = { department: 'CSE' }): SecurityContext => ({
  userId: 'u1', role: 'hod', permissions: [], attributes, tenantId: null, rowFilters: [],
});

function make(rules: { column: string; attribute: string }[], columns = ['department', 'marks']) {
  const connector = {
    discoverSchema: jest.fn(async () => [{ name: 'results', columns: columns.map((name) => ({ name, type: 'text' })) }]),
    query: jest.fn(async (_ds: unknown, _spec: unknown, c: SecurityContext) => c),
    runSql: jest.fn(),
  };
  const prisma = {
    datasource: { findUnique: jest.fn(async () => ({ id: 'd1', type: 'postgres', config: {} })) },
    rowRule: { findMany: jest.fn(async () => rules) },
  };
  const service = new DatasourcesService(prisma as any, { get: () => connector } as any, {} as any, {} as any, {} as any);
  return { service, connector, prisma };
}

describe('row rules', () => {
  it('adds one filter per rule from the person attributes', async () => {
    const { service, connector, prisma } = make([{ column: 'department', attribute: 'department' }]);
    const used = (await service.data('d1', { table: 'results' }, ctx())) as unknown as SecurityContext;
    expect(used.rowFilters).toEqual([{ column: 'department', op: 'eq', value: 'CSE' }]);
    expect(prisma.rowRule.findMany).toHaveBeenCalledWith({ where: { datasourceId: 'd1', role: { key: 'hod' } } });
    expect(connector.query).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the attribute is missing or blank', async () => {
    const { service, connector } = make([{ column: 'department', attribute: 'department' }]);
    await expect(service.data('d1', { table: 'results' }, ctx({}))).rejects.toThrow(ForbiddenException);
    await expect(service.data('d1', { table: 'results' }, ctx({ department: '  ' }))).rejects.toThrow(ForbiddenException);
    expect(connector.query).not.toHaveBeenCalled();
  });

  it('refuses tables that lack the rule column', async () => {
    const { service, connector } = make([{ column: 'department', attribute: 'department' }], ['marks']);
    await expect(service.data('d1', { table: 'results' }, ctx())).rejects.toThrow(/not available/);
    expect(connector.query).not.toHaveBeenCalled();
  });

  it('refuses raw SQL when the role has rules, runs it otherwise', async () => {
    const withRules = make([{ column: 'department', attribute: 'department' }]);
    await expect(withRules.service.query('d1', 'select 1', [], ctx())).rejects.toThrow(/Raw SQL/);
    expect(withRules.connector.runSql).not.toHaveBeenCalled();
    const without = make([]);
    await without.service.query('d1', 'select 1', [], ctx());
    expect(without.connector.runSql).toHaveBeenCalled();
  });

  it('refuses malformed specs', async () => {
    const { service } = make([]);
    await expect(service.data('d1', { table: 1 } as never, ctx())).rejects.toThrow(/not valid/);
    await expect(service.data('d1', { table: 't', filters: 'x' } as never, ctx())).rejects.toThrow(/not valid/);
  });

  it('the compiler binds row filters as parameters after the viewer filters', () => {
    const table = { name: 'results', columns: [{ name: 'department', type: 'text' as const }, { name: 'marks', type: 'number' as const }] };
    const c = compileQuery(
      { table: 'results', filters: [{ column: 'marks', op: 'gte', value: 40 }] }, table, 'postgres',
      { ...ctx(), rowFilters: [{ column: 'department', op: 'eq', value: "CSE' OR '1'='1" }] },
    );
    expect(c.text).toMatch(/"marks" >= \$1 AND "department" = \$2/);
    expect(c.values.slice(0, 2)).toEqual([40, "CSE' OR '1'='1"]);
    expect(c.text).not.toContain("OR '1'");
  });
});
