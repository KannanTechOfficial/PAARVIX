/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TemplatesService } from './templates.service';

function make(datasource: unknown) {
  const prisma = {
    datasource: { findUnique: jest.fn().mockResolvedValue(datasource) },
    dashboard: { upsert: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
  };
  return { svc: new TemplatesService(prisma as never), prisma };
}

describe('TemplatesService', () => {
  it('upserts each college dashboard against the chosen source', async () => {
    const { svc, prisma } = make({ id: 'd1' });
    await expect(svc.apply('college', 'd1', { id: 'u1' })).resolves.toEqual({ applied: 'college' });
    expect(prisma.dashboard.upsert).toHaveBeenCalledTimes(2);
    const arg = prisma.dashboard.upsert.mock.calls[0][0];
    expect(arg.create).toMatchObject({ slug: 'student-portfolio', createdBy: 'u1', isPublic: false });
    expect(arg.update.config.datasourceId).toBe('d1');
  });

  it('needs a real source and a known template', async () => {
    await expect(make(null).svc.apply('college', 'd1', { id: 'u' })).rejects.toBeInstanceOf(BadRequestException);
    const none = make(null);
    await expect(none.svc.apply('college', '', { id: 'u' })).rejects.toBeInstanceOf(BadRequestException);
    expect(none.prisma.datasource.findUnique).not.toHaveBeenCalled();
    await expect(make({ id: 'd1' }).svc.apply('nope', 'd1', { id: 'u' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('removes only the template dashboards', async () => {
    const { svc, prisma } = make(null);
    await expect(svc.remove('college', { id: 'u' })).resolves.toEqual({ removed: 'college' });
    expect(prisma.dashboard.deleteMany).toHaveBeenCalledWith({ where: { slug: { in: ['student-portfolio', 'college-analytics'] } } });
  });
});
