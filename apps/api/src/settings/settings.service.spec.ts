/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { AuthUser } from '../access/auth-user';
import { securityPolicy } from '../auth/security-policy';
import { DEFAULT_THEME, SettingsService } from './settings.service';

const admin = { id: 'a', isSuperAdmin: false, permissions: ['settings:write', 'theme:write'], twoFactorEnabled: false } as unknown as AuthUser;
const viewer = { ...admin, permissions: [] } as AuthUser;
const superAdmin = { ...admin, isSuperAdmin: true } as AuthUser;

function setup(stored: Record<string, unknown> = {}) {
  const rows = new Map(Object.entries(stored));
  const prisma = {
    setting: {
      findUnique: jest.fn(async ({ where }: any) => (rows.has(where.key) ? { value: rows.get(where.key) } : null)),
      upsert: jest.fn(async ({ where, create }: any) => rows.set(where.key, create.value)),
    },
  };
  const features = { assertEnabled: jest.fn() };
  return { service: new SettingsService(prisma as any, features as any), rows, prisma };
}

describe('SettingsService', () => {
  afterEach(() => securityPolicy.set({ requireAdminTwoFactor: false }));

  it('reads defaults and drops stored domains that are not valid', async () => {
    const s = setup({ embeds: { allowedDomains: ['ok.in', 'javascript:x', 5] } });
    const all = await s.service.getAll();
    expect(all.theme).toEqual(DEFAULT_THEME);
    expect(all.embeds.allowedDomains).toEqual(['ok.in']);
  });

  it('cleans and saves org, theme and embeds', async () => {
    const s = setup();
    const all = await s.service.update({ org: { name: ' KTech College ', defaultLanguage: 'ta' }, theme: { primary: '#abcdef', radius: 4, density: 'compact' }, embeds: { allowedDomains: [' Example.com ', '*.college.edu', '', 'example.com'] } }, admin);
    expect(all.org).toEqual({ name: 'KTech College', defaultLanguage: 'ta' });
    expect(all.theme).toMatchObject({ primary: '#ABCDEF', radius: 4, density: 'compact' });
    expect(all.embeds.allowedDomains).toEqual(['example.com', '*.college.edu']);
    expect(await s.service.resetTheme(admin)).toMatchObject({ theme: DEFAULT_THEME });
  });

  it.each([
    [{ secrets: {} }, /Unknown setting/],
    [{ org: { name: 'x' } }, /2 to 80/],
    [{ org: { defaultLanguage: 'fr' } }, /en or ta/],
    [{ theme: { primary: 'red' } }, /colour/],
    [{ theme: { primary: '#fff;background:url(x)' } }, /colour/],
    [{ theme: { radius: 99 } }, /0 to 16/],
    [{ theme: { density: 'tight' } }, /comfortable or compact/],
    [{ embeds: { allowedDomains: 'x' } }, /list/],
    [{ embeds: { allowedDomains: ['https://x.in'] } }, /Not a domain/],
    [{ embeds: { allowedDomains: Array.from({ length: 51 }, (_, i) => `d${i}.in`) } }, /At most/],
    [{ security: { requireAdminTwoFactor: true } }, /Only a Super Admin/],
  ])('refuses %p', async (body, msg) => {
    await expect(setup().service.update(body as never, admin)).rejects.toThrow(msg);
  });

  it('needs the right permission for each part', async () => {
    const s = setup();
    await expect(s.service.update({ org: { name: 'Org' } }, viewer)).rejects.toThrow(/organisation/);
    await expect(s.service.update({ embeds: { allowedDomains: [] } }, viewer)).rejects.toThrow(/embedded/);
    await expect(s.service.update({ theme: {} }, viewer)).rejects.toThrow(/theme/);
    await expect(s.service.resetTheme(viewer)).rejects.toThrow(/theme/);
  });

  it('a Super Admin can require two-step sign-in only with it on for themselves; it applies at once', async () => {
    const s = setup();
    await expect(s.service.update({ security: { requireAdminTwoFactor: true } }, superAdmin)).rejects.toThrow(/your own account first/);
    await expect(s.service.update({ security: { requireAdminTwoFactor: 'yes' as never } }, superAdmin)).rejects.toThrow(/true or false/);
    await s.service.update({ security: { requireAdminTwoFactor: true } }, { ...superAdmin, twoFactorEnabled: true } as AuthUser);
    expect(securityPolicy.get().requireAdminTwoFactor).toBe(true);
    const fresh = setup({ security: { requireAdminTwoFactor: true } });
    securityPolicy.set({ requireAdminTwoFactor: false });
    await fresh.service.onModuleInit();
    expect(securityPolicy.get().requireAdminTwoFactor).toBe(true);
    fresh.prisma.setting.findUnique.mockRejectedValueOnce(new Error('no table'));
    await expect(fresh.service.onModuleInit()).resolves.toBeUndefined();
  });
});
