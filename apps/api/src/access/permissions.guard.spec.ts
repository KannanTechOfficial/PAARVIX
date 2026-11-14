/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AnyUser, PermissionsGuard, RequirePermissions } from './permissions.guard';
import { type AuthUser, can, toSecurityContext } from './auth-user';
import { isAdmin, securityPolicy } from '../auth/security-policy';

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1', email: 'a@x.in', name: 'A', language: 'en', department: 'CSE', roleId: 'r1', role: 'editor', roleName: 'Editor',
  permissions: ['dashboards:read'], isSuperAdmin: false, homeDashboardId: null, attributes: { department: 'CSE' }, locked: false, twoFactorEnabled: false,
  ...over,
});

class Routes {
  @RequirePermissions('dashboards:read') read() {}
  @RequirePermissions('dashboards:read', 'users:write') both() {}
  @AnyUser() any() {}
  none() {}
}

const ctx = (handler: keyof Routes, u?: AuthUser) =>
  ({ getHandler: () => Routes.prototype[handler], getClass: () => Routes, switchToHttp: () => ({ getRequest: () => ({ user: u }) }) }) as never;

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());
  afterEach(() => securityPolicy.set({ requireAdminTwoFactor: false }));

  it('allows when every permission is held', () => {
    expect(guard.canActivate(ctx('read', user()))).toBe(true);
    expect(() => guard.canActivate(ctx('both', user()))).toThrow(ForbiddenException);
    expect(guard.canActivate(ctx('both', user({ permissions: ['dashboards:read', 'users:write'] })))).toBe(true);
  });
  it('super admin passes every permission check', () => {
    expect(guard.canActivate(ctx('both', user({ isSuperAdmin: true, permissions: [] })))).toBe(true);
  });
  it('AnyUser routes need only a signed-in user; undecorated routes are closed', () => {
    expect(guard.canActivate(ctx('any', user()))).toBe(true);
    expect(() => guard.canActivate(ctx('none', user({ isSuperAdmin: true })))).toThrow(/not available/);
    expect(() => guard.canActivate(ctx('any', undefined))).toThrow(ForbiddenException);
  });
  it('requires admins to enrol in two-step sign-in when the policy says so', () => {
    securityPolicy.set({ requireAdminTwoFactor: true });
    const admin = user({ permissions: ['dashboards:read', 'users:write'] });
    expect(() => guard.canActivate(ctx('read', admin))).toThrow(/two-step/);
    expect(guard.canActivate(ctx('read', { ...admin, twoFactorEnabled: true }))).toBe(true);
    expect(guard.canActivate(ctx('read', user()))).toBe(true);
  });
  it('helpers', () => {
    expect(can(user(), 'users:write')).toBe(false);
    expect(isAdmin(user({ permissions: ['settings:write'] }))).toBe(true);
    expect(toSecurityContext(user())).toEqual({ userId: 'u1', role: 'editor', permissions: ['dashboards:read'], attributes: { department: 'CSE' }, tenantId: null, rowFilters: [] });
  });
});
