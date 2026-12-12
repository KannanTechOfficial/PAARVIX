/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/** The menu: one list, used by the sidebar and the command palette. */
export interface NavItem { path: string; label: string; icon: string; permission: string }

export const WORKSPACE: NavItem[] = [
  { path: '/dashboards', label: 'nav.dashboards', icon: 'dashboards', permission: 'dashboards:read' },
  { path: '/playlists', label: 'nav.playlists', icon: 'playlist', permission: 'dashboards:read' },
  { path: '/snapshots', label: 'nav.snapshots', icon: 'lock', permission: 'dashboards:read' },
  { path: '/queries', label: 'nav.queries', icon: 'queries', permission: 'datasources:query' },
  { path: '/alerts', label: 'nav.alerts', icon: 'chart', permission: 'alerts:write' },
  { path: '/uptime', label: 'nav.uptime', icon: 'refresh', permission: 'datasources:read' },
  { path: '/templates', label: 'nav.templates', icon: 'templates', permission: 'templates:apply' },
];

export const ADMIN: NavItem[] = [
  { path: '/datasources', label: 'nav.datasources', icon: 'datasources', permission: 'datasources:read' },
  { path: '/admin/users', label: 'nav.users', icon: 'users', permission: 'users:read' },
  { path: '/admin/service-accounts', label: 'nav.serviceAccounts', icon: 'plugins', permission: 'users:read' },
  { path: '/admin/roles', label: 'nav.roles', icon: 'roles', permission: 'roles:read' },
  // teams:page: people who manage teams, and team admins (see AuthService.can).
  { path: '/admin/teams', label: 'nav.teams', icon: 'users', permission: 'teams:page' },
  { path: '/admin/access', label: 'nav.access', icon: 'access', permission: 'datasources:access' },
  { path: '/admin/plugins', label: 'nav.plugins', icon: 'plugins', permission: 'plugins:read' },
  { path: '/admin/settings', label: 'nav.settings', icon: 'settings', permission: 'settings:write' },
  { path: '/admin/license', label: 'nav.license', icon: 'lock', permission: 'settings:write' },
];

