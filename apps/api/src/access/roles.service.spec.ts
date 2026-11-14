/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BUILT_IN_ROLES } from '@paarvix/shared';
import type { AuthUser } from './auth-user';
import { FeaturesService } from './features.service';
import { RolesService } from './roles.service';

const admin = { id: 'a', isSuperAdmin: false, permissions: ['roles:write', 'dashboards:read'] } as unknown as AuthUser;

function setup() {
  const roles: any[] = [
    { id: 'r-super', key: 'super_admin', name: 'Super Admin', isSystem: true, permissions: [], lockToHome: false, homeDashboardId: null },
    { id: 'r-custom', key: 'hod', name: 'HOD', isSystem: false, permissions: [], lockToHome: true, homeDashboardId: 'd1' },
  ];
  const users: any[] = [
    { id: 'u1', role: 'ADMIN', roleId: null }, { id: 'u2', role: 'ADMIN', roleId: null }, { id: 'u3', role: 'VIEWER', roleId: null },
  ];
  const prisma: any = {
    role: {
      upsert: jest.fn(),
      findMany: jest.fn(async () => [...roles, { id: 'r-admin', key: 'admin' }, { id: 'r-viewer', key: 'viewer' }]),
      findUnique: jest.fn(async ({ where }: any) => roles.find((r) => r.id === where.id || r.key === where.key) ?? null),
      create: jest.fn(async ({ data }: any) => data),
      update: jest.fn(async ({ data }: any) => data),
      delete: jest.fn(),
    },
    user: {
      findMany: jest.fn(async () => users.filter((u) => !u.roleId)),
      count: jest.fn(async () => 0),
      update: jest.fn(async ({ where, data }: any) => Object.assign(users.find((u) => u.id === where.id), data)),
      findUnique: jest.fn(),
    },
    dashboard: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'd1' ? { id: 'd1' } : null)) },
    dashboardRole: { upsert: jest.fn() },
  };
  const license = { allows: jest.fn(() => true) };
  const features = new FeaturesService(license as any);
  return { service: new RolesService(prisma, features), prisma, users, license, features };
}

describe('RolesService', () => {
  it('seeds built-in roles and moves legacy users; only the oldest admin becomes Super Admin', async () => {
    const s = setup();
    await s.service.onModuleInit();
    expect(s.prisma.role.upsert).toHaveBeenCalledTimes(BUILT_IN_ROLES.length);
    expect(s.users.map((u) => u.roleId)).toEqual(['r-super', 'r-admin', 'r-viewer']);
  });

  it('resolve builds the user; email and department cannot be spoofed by custom attributes', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u1', email: 'h@x.in', name: 'H', language: 'ta', department: 'CSE', isActive: true, homeDashboardId: null, totpEnabled: true,
      attributes: { email: 'boss@x.in', department: 'ALL', reg_no: 42 }, assignedRole: { id: 'r-custom', key: 'hod', name: 'HOD', permissions: ['dashboards:read'], homeDashboardId: 'd1', lockToHome: true },
    });
    expect(await s.service.resolve('u1')).toMatchObject({ attributes: { email: 'h@x.in', department: 'CSE', reg_no: '42' }, locked: true, homeDashboardId: 'd1', isSuperAdmin: false, twoFactorEnabled: true });
    s.prisma.user.findUnique.mockResolvedValueOnce({ isActive: false, assignedRole: {} });
    expect(await s.service.resolve('u1')).toBeNull();
    s.prisma.user.findUnique.mockResolvedValueOnce({ isActive: true, assignedRole: { key: 'super_admin', lockToHome: true, homeDashboardId: 'd1', permissions: [] }, attributes: null });
    expect((await s.service.resolve('u1'))!.locked).toBe(false);
  });

  it('nobody grants what they lack; unknown permissions are refused', async () => {
    const s = setup();
    await expect(s.service.create({ name: 'Clerk', permissions: ['users:write'] }, admin)).rejects.toThrow(/cannot grant users:write/);
    await expect(s.service.create({ name: 'Clerk', permissions: ['root'] }, admin)).rejects.toThrow(/Unknown permission/);
    await expect(s.service.create({ name: 'C', permissions: [] }, admin)).rejects.toThrow(/2 to 60/);
    expect(await s.service.create({ name: 'Clerk!', permissions: ['dashboards:read'] }, admin)).toMatchObject({ key: 'clerk', isSystem: false });
    expect(await s.service.create({ name: 'HOD', permissions: [] }, admin)).toMatchObject({ key: 'hod_2' });
    expect(await s.service.create({ name: '99', permissions: ['users:write'] }, { ...admin, isSuperAdmin: true } as AuthUser)).toMatchObject({ key: 'role_99' });
  });

  it('built-in roles are read-only; roles in use cannot be removed', async () => {
    const s = setup();
    await expect(s.service.update('r-super', { name: 'X1', permissions: [] }, admin)).rejects.toThrow(/Built-in/);
    await expect(s.service.update('nope', { name: 'X1', permissions: [] }, admin)).rejects.toThrow(/not found/);
    await expect(s.service.update('r-custom', { name: 'Head', permissions: [] }, admin)).resolves.toMatchObject({ name: 'Head' });
    s.prisma.user.count.mockResolvedValueOnce(3);
    await expect(s.service.remove('r-custom')).rejects.toThrow(/Move the 3/);
    await expect(s.service.remove('r-custom')).resolves.toEqual({ removed: 'r-custom' });
  });

  it('home dashboards: grants view access, never locks Super Admin, lock needs a home', async () => {
    const s = setup();
    await expect(s.service.setHome('r-super', { homeDashboardId: 'd1', lockToHome: true })).rejects.toThrow(/never be limited/);
    await expect(s.service.setHome('r-custom', { homeDashboardId: 'nope' })).rejects.toThrow(/Dashboard not found/);
    expect(await s.service.setHome('r-custom', { homeDashboardId: 'd1', lockToHome: true })).toEqual({ homeDashboardId: 'd1', lockToHome: true });
    expect(s.prisma.dashboardRole.upsert).toHaveBeenCalled();
    expect(await s.service.setHome('r-custom', { lockToHome: true })).toEqual({ homeDashboardId: null, lockToHome: false });
    expect(await s.service.idFor('hod')).toBe('r-custom');
    await expect(s.service.idFor('none')).rejects.toThrow(/not found/);
  });

  it('features follow the licence', () => {
    const s = setup();
    s.license.allows.mockReturnValue(false);
    expect(() => s.features.assertEnabled('audit.log')).toThrow(/Paarvix Pro/);
    expect(() => s.features.assertEnabled('auth.saml')).toThrow(/Paarvix Enterprise/);
    expect(s.features.list().every((f) => f.enabled === false)).toBe(true);
  });
});
