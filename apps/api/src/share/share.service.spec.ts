/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { createHash } from 'node:crypto';
import type { AuthUser } from '../access/auth-user';
import { cleanOrigin, ShareService } from './share.service';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1', email: 'e@x.in', name: 'Editor', language: 'en', department: null, roleId: 'r-ed', role: 'editor', roleName: 'Editor',
  permissions: ['dashboards:read', 'dashboards:write'], isSuperAdmin: false, homeDashboardId: null, attributes: { department: 'CSE' }, locked: false,
  twoFactorEnabled: false, ...over,
});

function setup() {
  const links: any[] = [];
  const roles: Record<string, any> = {
    'r-view': { id: 'r-view', key: 'viewer', name: 'Viewer', permissions: ['dashboards:read'] },
    'r-super': { id: 'r-super', key: 'super_admin', name: 'Super Admin', permissions: [] },
  };
  const dashboard = { id: 'd1', title: 'Results', description: '', config: { schemaVersion: 1, panels: [] }, updatedAt: new Date() };
  const withRels = (l: any) => ({ ...l, creator: { id: l.createdBy, name: 'Editor' }, role: l.roleId ? { name: roles[l.roleId].name } : null });
  const prisma = {
    dashboard: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'd1' ? dashboard : where.id === 'tpl' ? { config: { template: 'x' } } : null)) },
    role: { findUnique: jest.fn(async ({ where }: any) => roles[where.id] ?? null) },
    shareLink: {
      count: jest.fn(async () => links.filter((l) => !l.revokedAt).length),
      findMany: jest.fn(async () => links.map(withRels)),
      create: jest.fn(async ({ data }: any) => {
        const l = { id: `l${links.length + 1}`, passwordVersion: 0, createdAt: new Date(), lastUsedAt: null, revokedAt: null, ...data };
        links.push(l);
        return withRels(l);
      }),
      findFirst: jest.fn(async ({ where }: any) => links.find((l) => l.id === where.id && l.dashboardId === where.dashboardId) ?? null),
      findUnique: jest.fn(async ({ where }: any) => {
        const l = links.find((x) => x.tokenHash === where.tokenHash);
        return l ? { ...l, dashboard } : null;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const l = links.find((x) => x.id === where.id);
        for (const [k, v] of Object.entries(data)) l[k] = k === 'passwordVersion' ? l.passwordVersion + (v as any).increment : v;
        return withRels(l);
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const l = links.find((x) => x.id === where.id && x.dashboardId === where.dashboardId && !x.revokedAt);
        if (l) Object.assign(l, data);
        return { count: l ? 1 : 0 };
      }),
    },
  };
  let creator: AuthUser | null = user();
  const rolesService = { resolve: jest.fn(async () => creator) };
  const dashboards = { runPanel: jest.fn(async (_c: unknown, _p: string, as: AuthUser) => as), runFilterOptions: jest.fn(async () => ['a']) };
  const config = { get: () => 'x'.repeat(48) };
  const service = new ShareService(prisma as any, rolesService as any, dashboards as any, config as any);
  return { service, prisma, links, dashboards, setCreator: (u: AuthUser | null) => (creator = u) };
}

describe('cleanOrigin', () => {
  it('keeps scheme, host and port only', () => {
    expect(cleanOrigin(' https://College.example.edu/path?q=1 ')).toBe('https://college.example.edu');
    expect(cleanOrigin('http://a.in:8080/x')).toBe('http://a.in:8080');
    expect(cleanOrigin('javascript:alert(1)')).toBeNull();
    expect(cleanOrigin('nope')).toBeNull();
  });
});

describe('ShareService', () => {
  it('stores only a hash of the token and shows the token once', async () => {
    const { service, links } = setup();
    const v = await service.create('d1', { label: ' Board ' }, user());
    expect(v.token).toMatch(/^[\w-]{32}$/);
    expect(links[0].tokenHash).toBe(sha(v.token!));
    expect(JSON.stringify(links[0])).not.toContain(v.token);
    expect(v.tokenStart).toBe(v.token!.slice(0, 6));
    expect(v.label).toBe('Board');
    const listed = await service.list('d1');
    expect(listed[0].token).toBeUndefined();
  });

  it('validates input', async () => {
    const { service } = setup();
    await expect(service.create('nope', {}, user())).rejects.toThrow(/not found/);
    await expect(service.create('tpl', {}, user())).rejects.toThrow(/Template/);
    await expect(service.create('d1', { expiresAt: '2000-01-01' }, user())).rejects.toThrow(/future/);
    await expect(service.create('d1', { expiresAt: 'soon' }, user())).rejects.toThrow(/future/);
    await expect(service.create('d1', { password: '123' }, user())).rejects.toThrow(/6 to 200/);
    await expect(service.create('d1', { allowedDomains: ['ftp://x'] }, user())).rejects.toThrow(/site address/);
    await expect(service.create('d1', { allowedDomains: Array(11).fill('https://a.in') }, user())).rejects.toThrow(/At most/);
    await expect(service.create('d1', { scope: 'role', roleId: 'nope' }, user())).rejects.toThrow(/Choose the role/);
    await expect(service.create('d1', { scope: 'role', roleId: 'r-super' }, user())).rejects.toThrow(/Only a Super Admin/);
    await expect(service.create('d1', { scope: 'role', roleId: 'r-super' }, user({ isSuperAdmin: true }))).resolves.toMatchObject({ scope: 'role' });
  });

  it('caps active links per dashboard', async () => {
    const { service, links } = setup();
    for (let i = 0; i < 20; i++) links.push({ revokedAt: null });
    await expect(service.create('d1', {}, user())).rejects.toThrow(/at most 20/);
  });

  it('opens a link, refuses bad, revoked and expired tokens alike', async () => {
    const { service, links } = setup();
    const { token, id } = await service.create('d1', {}, user());
    await expect(service.describe(token!, '1.1.1.1', null, undefined)).resolves.toMatchObject({ needsPassword: false, title: 'Results' });
    await expect(service.describe('short', '1.1.1.1', null, undefined)).rejects.toThrow(/does not exist/);
    await expect(service.describe('x'.repeat(32), '1.1.1.1', null, undefined)).rejects.toThrow(/does not exist/);
    links[0].expiresAt = new Date(Date.now() - 1000);
    await expect(service.describe(token!, '1.1.1.1', null, undefined)).rejects.toThrow(/does not exist/);
    links[0].expiresAt = null;
    await service.revoke('d1', id);
    await expect(service.describe(token!, '1.1.1.1', null, undefined)).rejects.toThrow(/does not exist/);
    await expect(service.revoke('d1', id)).rejects.toThrow(/not found/);
    await expect(service.update('d1', id, {}, user())).rejects.toThrow(/revoked/);
  });

  it('checks the embedding site', async () => {
    const { service } = setup();
    const { token } = await service.create('d1', { allowedDomains: ['https://college.edu/x', 'https://college.edu'] }, user());
    await expect(service.describe(token!, 'ip', 'https://college.edu/page', undefined)).resolves.toMatchObject({ needsPassword: false });
    await expect(service.describe(token!, 'ip', 'https://evil.io', undefined)).rejects.toThrow(/cannot be shown/);
    await expect(service.describe(token!, 'ip', '', undefined)).rejects.toThrow(/cannot be shown/);
    await expect(service.describe(token!, 'ip', undefined, undefined)).resolves.toBeDefined();
  });

  it('password: unlock key, wrong password, key reset on password change, lockout', async () => {
    const { service } = setup();
    const { token, id } = await service.create('d1', { password: 'secret123' }, user());
    await expect(service.describe(token!, 'ip', null, undefined)).resolves.toEqual({ needsPassword: true });
    await expect(service.panelData(token!, 'p', {}, 'ip', null, undefined)).rejects.toThrow(/needs its password/);
    await expect(service.unlock(token!, 'wrong-pass', 'ip', null)).rejects.toThrow(/not right/);
    await expect(service.unlock(token!, { $ne: 1 }, 'ip', null)).rejects.toThrow(/not right/);
    const { key } = (await service.unlock(token!, 'secret123', 'ip', null)) as { key: string };
    await expect(service.describe(token!, 'ip', null, key)).resolves.toMatchObject({ needsPassword: false });
    await expect(service.panelData(token!, 'p', {}, 'ip', null, `${key}x`)).rejects.toThrow(/needs its password/);
    await expect(service.panelData(token!, 'p', {}, 'ip', null, `1.${key.split('.')[1]}`)).rejects.toThrow(/needs its password/);

    await service.update('d1', id, { password: 'another1' }, user());
    await expect(service.panelData(token!, 'p', {}, 'ip', null, key)).rejects.toThrow(/needs its password/);

    for (let i = 0; i < 10; i++) await service.unlock(token!, 'nope-nope', 'ip2', null).catch(() => undefined);
    await expect(service.unlock(token!, 'another1', 'ip2', null)).rejects.toThrow(/Too many wrong passwords/);
    await expect(service.unlock(token!, 'another1', 'ip3', null)).resolves.toHaveProperty('key');
  }, 30_000);

  it('removePassword clears it; a link without a password unlocks to null', async () => {
    const { service, links } = setup();
    const { token, id } = await service.create('d1', { password: 'secret123' }, user());
    await service.update('d1', id, { removePassword: true }, user());
    expect(links[0].passwordHash).toBeNull();
    await expect(service.unlock(token!, 'x', 'ip', null)).resolves.toEqual({ key: null });
  });

  it('runs panels as the creator or as the chosen role without attributes', async () => {
    const { service, dashboards, setCreator } = setup();
    const own = await service.create('d1', {}, user());
    const asCreator = (await service.panelData(own.token!, 'p', {}, 'ip', null, undefined)) as unknown as AuthUser;
    expect(asCreator).toMatchObject({ id: 'u1', attributes: { department: 'CSE' }, locked: false });

    const byRole = await service.create('d1', { scope: 'role', roleId: 'r-view' }, user());
    const asRole = (await service.panelData(byRole.token!, 'p', {}, 'ip', null, undefined)) as unknown as AuthUser;
    expect(asRole).toMatchObject({ role: 'viewer', permissions: ['dashboards:read'], attributes: {}, isSuperAdmin: false });
    await expect(service.filterOptions(byRole.token!, 'f', {}, 'ip', null, undefined)).resolves.toEqual(['a']);
    expect(dashboards.runFilterOptions).toHaveBeenCalled();

    setCreator(user({ permissions: ['dashboards:read'] }));
    await expect(service.panelData(own.token!, 'p', {}, 'ip', null, undefined)).rejects.toThrow(/does not exist/);
    setCreator(null);
    await expect(service.panelData(own.token!, 'p', {}, 'ip', null, undefined)).rejects.toThrow(/does not exist/);
  });

  it('rate-limits requests per link and address', async () => {
    const { service } = setup();
    const { token } = await service.create('d1', {}, user());
    for (let i = 0; i < 240; i++) await service.describe(token!, 'flood', null, undefined);
    await expect(service.describe(token!, 'flood', null, undefined)).rejects.toThrow(/Too many requests/);
    await expect(service.describe(token!, 'other', null, undefined)).resolves.toBeDefined();
  });
});
