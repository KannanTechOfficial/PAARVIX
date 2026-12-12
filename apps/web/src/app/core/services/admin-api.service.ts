/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { QueryCacheStats } from '@paarvix/shared';
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import type { TeamMemberView, TeamView } from '@paarvix/shared';

/** One feature, its edition, and whether this install may use it. */
export interface FeatureRow { id: string; label: string; edition: 'community' | 'pro' | 'enterprise'; built: boolean; enabled: boolean }

export interface LicenseStatusView {
  state: 'community' | 'active' | 'grace' | 'expired' | 'invalid';
  edition: 'community' | 'pro' | 'enterprise';
  customer?: string; licenseId?: string; licensedEdition?: 'pro' | 'enterprise';
  expiresAt?: string; graceEndsAt?: string; daysLeft?: number;
  limits?: { users?: number; tenants?: number; aiCredits?: number };
  problem?: string; instanceId: string; fromEnvironment: boolean;
  features: FeatureRow[];
}

export interface RoleRef { id: string; key: string; name: string }

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  language: string;
  department: string | null;
  homeDashboardId: string | null;
  attributes: Record<string, string>;
  createdAt: string;
  /** Two-step sign-in is on. */
  totpEnabled: boolean;
  assignedRole: RoleRef | null;
}

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  userCount: number;
  homeDashboardId: string | null;
  lockToHome: boolean;
}

export interface PermissionCatalog {
  groups: { id: string; label: string; permissions: { id: string; label: string }[] }[];
  features: FeatureRow[];
}

export interface AccessMatrix {
  roles: { id: string; key: string; name: string; isSystem: boolean; alwaysAllowed: boolean; canQuery: boolean }[];
  teams?: { id: string; name: string }[];
  sources: { id: string; name: string; type: string; roleIds: string[]; teamIds?: string[] }[];
}

export interface TeamDetail extends TeamView { members: TeamMemberView[] }
export interface PersonRef { id: string; name: string; email: string }

export interface RowRule {
  id: string;
  datasourceId: string;
  roleId: string;
  column: string;
  attribute: string;
  datasource: { name: string };
  role: { name: string; key: string };
}

export interface ConnectorInfo { type: string; supportsRawSql: boolean; secretFields: string[] }

export interface ThemeTokens { primary: string; accent: string; warn: string; radius: number; density: 'comfortable' | 'compact' }
export interface OrgSettings { name: string; defaultLanguage: 'en' | 'ta' }
export interface SecuritySettings { requireAdminTwoFactor: boolean }
export interface EmbedSettings { allowedDomains: string[] }
export interface AppSettings { org: OrgSettings; theme: ThemeTokens; security: SecuritySettings; embeds?: EmbedSettings }

/** Turns an API error into the message the server wrote for people. */
export function errorText(err: unknown, fallback = 'Something went wrong'): string {
  if (err instanceof HttpErrorResponse) {
    const m = err.error?.message;
    if (Array.isArray(m)) return m.join('. ');
    if (typeof m === 'string') return m;
    if (err.status === 0) return 'Cannot reach the server';
  }
  return fallback;
}

@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly http = inject(HttpClient);

  users() { return this.http.get<AdminUser[]>('/api/users'); }
  createUser(body: { name: string; email: string; password: string; roleId: string; language: string; department: string | null }) {
    return this.http.post<AdminUser>('/api/users', body);
  }
  updateUser(id: string, body: Partial<{ name: string; roleId: string; isActive: boolean; language: string; department: string | null; homeDashboardId: string | null; attributes: Record<string, string> }>) {
    return this.http.patch<AdminUser>(`/api/users/${encodeURIComponent(id)}`, body);
  }
  license() {
    return this.http.get<LicenseStatusView>('/api/license');
  }

  activateLicense(key: string) {
    return this.http.post<LicenseStatusView>('/api/license', { key });
  }

  removeLicense() {
    return this.http.delete<LicenseStatusView>('/api/license');
  }

  /** Signs a person out on every device they are signed in on. */
  revokeSessions(id: string) {
    return this.http.post<{ ended: number }>(`/api/users/${encodeURIComponent(id)}/sessions/revoke`, {});
  }

  /** Turns off two-step sign-in for someone who lost their phone and recovery codes. */
  resetTwoFactor(id: string) {
    return this.http.post<{ reset: string }>(`/api/users/${encodeURIComponent(id)}/two-factor/reset`, {});
  }

  setPassword(id: string, password: string) {
    return this.http.post(`/api/users/${encodeURIComponent(id)}/password`, { password });
  }

  roles() { return this.http.get<Role[]>('/api/roles'); }
  permissions() { return this.http.get<PermissionCatalog>('/api/roles/permissions'); }
  createRole(body: { name: string; description: string; permissions: string[] }) { return this.http.post<Role>('/api/roles', body); }
  updateRole(id: string, body: { name: string; description: string; permissions: string[] }) {
    return this.http.patch<Role>(`/api/roles/${encodeURIComponent(id)}`, body);
  }
  deleteRole(id: string) { return this.http.delete(`/api/roles/${encodeURIComponent(id)}`); }

  access() { return this.http.get<AccessMatrix>('/api/datasources/access'); }
  setAccess(id: string, roleIds: string[], teamIds?: string[]) {
    return this.http.put(`/api/datasources/${encodeURIComponent(id)}/access`, { roleIds, ...(teamIds ? { teamIds } : {}) });
  }

  teams() { return this.http.get<TeamView[]>('/api/teams'); }
  team(id: string) { return this.http.get<TeamDetail>(`/api/teams/${encodeURIComponent(id)}`); }
  createTeam(body: { name: string; email?: string | null }) { return this.http.post<TeamView>('/api/teams', body); }
  updateTeam(id: string, body: { name?: string; email?: string | null }) { return this.http.patch<TeamView>(`/api/teams/${encodeURIComponent(id)}`, body); }
  deleteTeam(id: string) { return this.http.delete(`/api/teams/${encodeURIComponent(id)}`); }
  addMember(id: string, userId: string, isAdmin = false) { return this.http.post<TeamDetail>(`/api/teams/${encodeURIComponent(id)}/members`, { userId, isAdmin }); }
  setMemberAdmin(id: string, userId: string, isAdmin: boolean) {
    return this.http.patch<TeamDetail>(`/api/teams/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { isAdmin });
  }
  removeMember(id: string, userId: string) { return this.http.delete<TeamDetail>(`/api/teams/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`); }
  /** Active people matching the search, for pickers. */
  people(q: string) { return this.http.get<PersonRef[]>('/api/teams/people', { params: new HttpParams().set('q', q) }); }

  rules() { return this.http.get<RowRule[]>('/api/datasources/rules'); }
  addRule(datasourceId: string, body: { roleId: string; column: string; attribute: string }) {
    return this.http.post(`/api/datasources/${encodeURIComponent(datasourceId)}/rules`, body);
  }
  removeRule(id: string) { return this.http.delete(`/api/datasources/rules/${encodeURIComponent(id)}`); }
  sourceColumns(id: string) { return this.http.get<{ name: string; columns: { name: string }[] }[]>(`/api/datasources/${encodeURIComponent(id)}/schema`); }

  connectors() { return this.http.get<ConnectorInfo[]>('/api/datasources/connectors'); }

  settings() { return this.http.get<AppSettings>('/api/settings'); }
  saveSettings(body: { org?: Partial<OrgSettings>; theme?: Partial<ThemeTokens>; security?: Partial<SecuritySettings>; embeds?: EmbedSettings }) { return this.http.patch<AppSettings>('/api/settings', body); }
  resetTheme() { return this.http.post<AppSettings>('/api/settings/theme/reset', {}); }
  cacheStats() { return this.http.get<QueryCacheStats>('/api/cache'); }
  clearCache() { return this.http.delete<{ cleared: number }>('/api/cache'); }
}
