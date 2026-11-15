/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CollegeService } from './college.service';
import type { AuthUser } from '../access/auth-user';

const user = (permissions: string[]): AuthUser =>
  ({ id: 'u1', email: 'a@x.edu', name: 'A', language: 'en', department: null, roleId: 'r', role: 'viewer', roleName: 'Viewer', permissions, isSuperAdmin: false, attributes: {} }) as unknown as AuthUser;

function make(config: unknown, rows: unknown[] = [{ data: { ok: 1 } }]) {
  const prisma = { dashboard: { findUnique: jest.fn().mockResolvedValue(config === undefined ? null : { config }) } };
  const datasources = { query: jest.fn().mockResolvedValue({ rows }) };
  return { svc: new CollegeService(prisma as never, datasources as never), prisma, datasources };
}

describe('CollegeService', () => {
  it('returns the viewer own record by login email', async () => {
    const { svc, datasources } = make({ datasourceId: 'd1' });
    await expect(svc.getStudentPortfolio(user([]))).resolves.toEqual({ ok: 1 });
    expect(datasources.query.mock.calls[0][0]).toBe('d1');
    expect(datasources.query.mock.calls[0][2]).toEqual(['a@x.edu']);
    expect(datasources.query.mock.calls[0][3].userId).toBe('u1');
  });

  it('only lets college:students look up another register number', async () => {
    const { svc, datasources } = make({ datasourceId: 'd1' });
    await expect(svc.getStudentPortfolio(user([]), 'R1')).rejects.toBeInstanceOf(ForbiddenException);
    await svc.getStudentPortfolio(user(['college:students']), 'R1');
    expect(datasources.query.mock.calls[0][2]).toEqual(['R1']);
  });

  it('guards analytics and reports missing template or data', async () => {
    await expect(make({ datasourceId: 'd1' }).svc.getCollegeAnalytics(user([]))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make(undefined).svc.getCollegeAnalytics(user(['college:analytics']))).rejects.toThrow(/Apply the College template/);
    await expect(make({ datasourceId: 'd1' }, []).svc.getCollegeAnalytics(user(['college:analytics']))).rejects.toBeInstanceOf(NotFoundException);
    await expect(make({ datasourceId: 'd1' }).svc.getCollegeAnalytics(user(['college:analytics']))).resolves.toEqual({ ok: 1 });
  });
});
