/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { AuthUser } from '../access/auth-user';
import { UsersService } from './users.service';

jest.setTimeout(20_000);

const admin = { id: 'a1', isSuperAdmin: false, permissions: ['users:write'], sessionId: 's-a' } as unknown as AuthUser;
const superAdmin = { ...admin, id: 'sa', isSuperAdmin: true, sessionId: 's-sa' } as AuthUser;

function setup() {
  const roles: Record<string, any> = { 'r-super': { id: 'r-super', key: 'super_admin' }, 'r-view': { id: 'r-view', key: 'viewer' }, 'r-ed': { id: 'r-ed', key: 'editor' } };
  const users: Record<string, any> = {
    sa: { id: 'sa', roleId: 'r-super', assignedRole: roles['r-super'] },
    u1: { id: 'u1', roleId: 'r-view', assignedRole: roles['r-view'] },
    a1: { id: 'a1', roleId: 'r-ed', assignedRole: roles['r-ed'] },
  };
  const prisma: any = {
    role: { findUnique: jest.fn(async ({ where }: any) => roles[where.id] ?? null) },
    user: {
      findMany: jest.fn(async () => Object.values(users)),
      findUnique: jest.fn(async ({ where }: any) => (where.email ? (where.email === 'taken@x.in' ? {} : null) : users[where.id] ?? null)),
      create: jest.fn(async ({ data }: any) => data),
      update: jest.fn(async ({ data }: any) => data),
      count: jest.fn(async () => 0),
    },
    dashboard: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'd1' ? { viewers: [{ roleId: 'r-view' }] } : null)) },
  };
  const sessions = { revokeAll: jest.fn(async () => 2), listActive: jest.fn(async () => []) };
  return { service: new UsersService(prisma, sessions as any), prisma, sessions };
}

describe('UsersService', () => {
  it('creates users with a hashed password and clean fields', async () => {
    const s = setup();
    const u: any = await s.service.create({ name: ' Asha ', email: ' Asha@X.in ', password: 'longenough', roleId: 'r-view', department: '' }, admin);
    expect(u).toMatchObject({ email: 'asha@x.in', name: 'Asha', language: 'en', department: null, roleId: 'r-view' });
    expect(u.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it.each([
    [{ roleId: 'nope' }, /Choose a role/],
    [{ roleId: 'r-super' }, /Only a Super Admin/],
    [{ email: 'bad' }, /valid email/],
    [{ password: 'short' }, /at least 8/],
    [{ email: 'taken@x.in' }, /already exists/],
    [{ language: 'fr' }, /en or ta/],
    [{ name: 'A' }, /Name must be/],
  ])('refuses %p', async (over, msg) => {
    await expect(setup().service.create({ name: 'Asha', email: 'a@x.in', password: 'longenough', roleId: 'r-view', ...over }, admin)).rejects.toThrow(msg);
  });

  it('only a Super Admin touches a Super Admin, and the last one cannot leave', async () => {
    const s = setup();
    await expect(s.service.update('sa', { name: 'X1' }, admin)).rejects.toThrow(/Only a Super Admin/);
    await expect(s.service.update('u1', { roleId: 'r-super' }, admin)).rejects.toThrow(/Only a Super Admin/);
    await expect(s.service.update('sa', { roleId: 'r-view' }, superAdmin)).rejects.toThrow(/last active Super Admin/);
    s.prisma.user.count.mockResolvedValueOnce(1);
    await expect(s.service.update('sa', { roleId: 'r-view' }, superAdmin)).resolves.toMatchObject({ roleId: 'r-view' });
    await expect(s.service.setPassword('sa', 'longenough', admin)).rejects.toThrow(/Only a Super Admin/);
    await expect(s.service.revokeSessions('sa', admin)).rejects.toThrow(/Only a Super Admin/);
  });

  it('deactivating signs the person out everywhere; nobody deactivates themselves', async () => {
    const s = setup();
    await expect(s.service.update('a1', { isActive: false }, admin)).rejects.toThrow(/yourself/);
    expect(await s.service.update('u1', { isActive: false }, admin)).toMatchObject({ isActive: false, sessionVersion: { increment: 1 } });
    expect(s.sessions.revokeAll).toHaveBeenCalledWith('u1', 'deactivated');
  });

  it('attributes: names checked, profile fields refused, blanks dropped', async () => {
    const s = setup();
    expect(await s.service.update('u1', { attributes: { reg_no: ' 42 ', empty: ' ' } }, admin)).toEqual({ attributes: { reg_no: '42' } });
    await expect(s.service.update('u1', { attributes: { email: 'x' } }, admin)).rejects.toThrow(/comes from the profile/);
    await expect(s.service.update('u1', { attributes: { 'Bad-Key': 'x' } }, admin)).rejects.toThrow(/not a valid attribute/);
    await expect(s.service.update('u1', { attributes: [] as never }, admin)).rejects.toThrow(/pairs/);
    await expect(s.service.update('u1', { attributes: { a: 'x'.repeat(201) } }, admin)).rejects.toThrow(/too long/);
    await expect(s.service.update('nope', {}, admin)).rejects.toThrow(/not found/);
  });

  it('home dashboard must be visible to the role', async () => {
    const s = setup();
    expect(await s.service.update('u1', { homeDashboardId: 'd1' }, admin)).toEqual({ homeDashboardId: 'd1' });
    await expect(s.service.update('a1', { homeDashboardId: 'd1' }, admin)).rejects.toThrow(/cannot view/);
    await expect(s.service.update('u1', { homeDashboardId: 'gone' }, admin)).rejects.toThrow(/not found/);
    expect(await s.service.update('u1', { homeDashboardId: null, department: 'CSE', language: 'ta' }, admin)).toEqual({ homeDashboardId: null, department: 'CSE', language: 'ta' });
  });

  it('a new password ends sessions, keeping the current device for oneself', async () => {
    const s = setup();
    await expect(s.service.setPassword('u1', 'short', admin)).rejects.toThrow(/at least 8/);
    await s.service.setPassword('u1', 'longenough', admin);
    expect(s.sessions.revokeAll).toHaveBeenLastCalledWith('u1', 'password_reset', undefined);
    await s.service.setPassword('a1', 'longenough', admin);
    expect(s.sessions.revokeAll).toHaveBeenLastCalledWith('a1', 'password_reset', 's-a');
    expect(await s.service.revokeSessions('a1', admin)).toEqual({ ended: 2 });
    expect(s.sessions.revokeAll).toHaveBeenLastCalledWith('a1', 'admin', 's-a');
    await s.service.listSessions('u1', admin);
    await expect(s.service.findById('nope')).rejects.toThrow(/not found/);
    await s.service.findAll();
  });
});
