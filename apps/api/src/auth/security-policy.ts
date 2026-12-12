/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { AuthUser } from '../access/auth-user';

/** Organisation-wide sign-in rules, stored in the settings table under "security". */
export interface SecurityPolicy {
  /** People who can manage users, roles or settings must turn on two-step sign-in before using those pages. */
  requireAdminTwoFactor: boolean;
}

export const DEFAULT_SECURITY: SecurityPolicy = { requireAdminTwoFactor: false };

/**
 * The current policy, kept in memory because the permissions guard reads it on every request.
 * SettingsService loads it at start and replaces it whenever an admin saves it. Lite mode runs one
 * API process; scale mode will read it from Redis.
 */
let current: SecurityPolicy = { ...DEFAULT_SECURITY };

export const securityPolicy = {
  get: (): SecurityPolicy => current,
  set: (next: SecurityPolicy) => {
    current = { ...next };
  },
};

/** Permissions that make someone an administrator for the two-step sign-in rule. */
const ADMIN_PERMISSIONS = ['users:write', 'roles:write', 'settings:write'];

export function isAdmin(user: Pick<AuthUser, 'isSuperAdmin' | 'permissions'>): boolean {
  return user.isSuperAdmin || ADMIN_PERMISSIONS.some((p) => user.permissions.includes(p));
}

/** True when this person must set up two-step sign-in before the admin pages open. */
export function mustEnrolTwoFactor(user: Pick<AuthUser, 'isSuperAdmin' | 'permissions' | 'twoFactorEnabled' | 'isServiceAccount'>): boolean {
  // A service account has no phone to enrol; it is made and controlled by an administrator who does.
  return current.requireAdminTwoFactor && !user.isServiceAccount && !user.twoFactorEnabled && isAdmin(user);
}
