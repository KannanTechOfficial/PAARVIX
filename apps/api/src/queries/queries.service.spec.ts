/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../access/auth-user';
import { QueriesService } from './queries.service';

const analyst = { id: 'u1', isSuperAdmin: false, permissions: ['datasources:query', 'queries:write'], attributes: {}, role: 'analyst' } as unknown as AuthUser;
const builderOnly = { ...analyst, id: 'u2', permissions: ['queries:write'] } as AuthUser;

function setup(type = 'postgres') {
  const saved: Record<string, any> = { q1: { id: 'q1', createdBy: 'u2', kind: 'builder' } };
  const prisma: any = {
    datasource: { findUnique: jest.fn(async () => ({ type })) },
    queryRun: { create: jest.fn(), findMany: jest.fn(async () => [{ id: 'old' }]), deleteMany: jest.fn() },
    query: {
      findMany: jest.fn(async () => [{ id: 'a', createdBy: 'u1', datasourceId: 'd1' }, { id: 'b', createdBy: 'u9', datasourceId: 'ok' }, { id: 'c', createdBy: 'u9', datasourceId: 'no' }]),
      findUnique: jest.fn(async ({ where }: any) => saved[where.id] ?? null),
      create: jest.fn(async ({ data }: any) => data),
      update: jest.fn(async ({ data }: any) => data),
      delete: jest.fn(),
    },
  };
  const datasources = {
    assertCanUse: jest.fn(async (id: string) => {
      if (id === 'no') throw new NotFoundException();
    }),
    query: jest.fn(async (_id: string, sql: string, values: unknown[]) => ({ fields: [], rows: [{}], sql, values })),
    data: jest.fn(async () => ({ fields: [], rows: [] })),
  };
  return { service: new QueriesService(prisma, datasources as any), prisma, datasources };
}

describe('QueriesService', () => {
  it('runs SQL with placeholders bound as "nothing chosen", in the source style, and records history', async () => {
    const s = setup('sqlite');
    const r: any = await s.service.run({ datasourceId: 'd1', kind: 'sql', sql: 'select * from t where ({{dept_set}} = 0 or d in ({{dept}}))' }, analyst);
    expect(r.sql).toBe('select * from t where (? = 0 or d in (?))');
    expect(r.values).toEqual([false, null]);
    expect(s.prisma.queryRun.create.mock.calls[0][0].data).toMatchObject({ userId: 'u1', kind: 'sql', rowCount: 1, error: null });
    expect(s.prisma.queryRun.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['old'] } } });
  });

  it('records failures without hiding them, and a history failure never fails the query', async () => {
    const s = setup();
    s.datasources.data.mockRejectedValueOnce(new BadRequestException('bad column') as never);
    await expect(s.service.run({ datasourceId: 'd1', kind: 'builder', spec: { table: 't' } }, analyst)).rejects.toThrow('bad column');
    expect(s.prisma.queryRun.create.mock.calls[0][0].data.error).toBe('bad column');
    s.prisma.queryRun.create.mockRejectedValueOnce(new Error('db'));
    await expect(s.service.run({ datasourceId: 'd1', kind: 'builder', spec: { table: 't' } }, analyst)).resolves.toBeDefined();
  });

  it.each([
    [{ kind: 'sql', sql: 'x' }, /data source/],
    [{ datasourceId: 'd1', kind: 'sql', sql: '  ' }, /SELECT/],
    [{ datasourceId: 'd1', kind: 'sql', sql: 'x'.repeat(100_001) }, /too long/],
    [{ datasourceId: 'd1', kind: 'python' }, /Unknown query type/],
    [{ datasourceId: 'd1', kind: 'builder', spec: { table: 1 } }, /not valid/],
  ])('refuses %p', async (input, msg) => {
    await expect(setup().service.run(input as never, analyst)).rejects.toThrow(msg);
  });

  it('lists own queries and shared ones on usable sources only', async () => {
    expect((await setup().service.list(analyst)).map((q) => q.id)).toEqual(['a', 'b']);
  });

  it('saving SQL needs datasources:query, on create and on update', async () => {
    const s = setup();
    const sql = { name: 'Query', datasourceId: 'd1', kind: 'sql' as const, sql: 'select 1' };
    await expect(s.service.create(sql, builderOnly)).rejects.toThrow(/cannot save SQL/);
    await expect(s.service.update('q1', sql, builderOnly)).rejects.toThrow(/cannot save SQL/);
    await expect(s.service.create({ ...sql, visibility: 'shared' }, analyst)).resolves.toMatchObject({ visibility: 'shared', kind: 'sql' });
    await expect(s.service.update('q1', { ...sql, kind: 'builder', spec: { table: 't' }, name: 'Q2' }, builderOnly)).resolves.toMatchObject({ name: 'Q2' });
  });

  it('only the owner (or Super Admin) changes or removes a query', async () => {
    const s = setup();
    await expect(s.service.remove('q1', analyst)).rejects.toThrow(/Only the person/);
    await expect(s.service.remove('nope', analyst)).rejects.toThrow(/not found/);
    await expect(s.service.remove('q1', { ...analyst, isSuperAdmin: true } as AuthUser)).resolves.toEqual({ removed: 'q1' });
    await expect(s.service.create({ name: 'x', datasourceId: 'd1', kind: 'builder', spec: { table: 't' } }, analyst)).rejects.toThrow(/Name/);
    await s.service.history(analyst);
    expect(await s.service.clearHistory(analyst)).toEqual({ cleared: true });
  });
});
