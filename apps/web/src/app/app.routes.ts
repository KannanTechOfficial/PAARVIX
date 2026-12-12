/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { OPTIONAL_ROUTES } from './optional-routes';
import { Routes } from '@angular/router';
import { authGuard, homeRedirect, loginGuard, setupGuard } from './core/guards/auth.guard';
import { ShellComponent } from './core/layout/shell/shell.component';
import { permissionGuard } from './core/guards/permission.guard';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [loginGuard],
    loadComponent: () =>
      import('./features/login/login.component').then((m) => m.LoginComponent),
  },
  {
    // Wall display: outside the app shell, full screen, still signed in and checked like any dashboard.
    path: 'tv/:id',
    canActivate: [authGuard, permissionGuard('dashboards:read')],
    loadComponent: () => import('./features/dashboards/tv/tv.component').then((m) => m.TvComponent),
  },
  {
    // A playlist, full screen with no menu. Signed in; every dashboard in it is checked by the server for this person.
    path: 'play/:id',
    canActivate: [authGuard, permissionGuard('dashboards:read')],
    loadComponent: () => import('./features/playlists/play.component').then((m) => m.PlaylistPlayComponent),
  },
  {
    // A share link: read-only, no sign-in. The server checks the token on every request.
    path: 's/:token',
    loadComponent: () => import('./features/dashboards/share/share-view.component').then((m) => m.ShareViewComponent),
  },
  {
    path: 'setup',
    canActivate: [setupGuard],
    loadComponent: () =>
      import('./features/setup/setup.component').then((m) => m.SetupComponent),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    // Child routes re-run the guard, so a locked person cannot move between pages.
    runGuardsAndResolvers: 'always',
    canActivateChild: [authGuard],
    children: [
      { path: 'home', canActivate: [homeRedirect], children: [] },
      {
        // First run: try the sample, upload Excel, or connect a database.
        path: 'welcome',
        loadComponent: () => import('./features/welcome/welcome.component').then((m) => m.WelcomeComponent),
      },
      {
        path: 'account',
        loadComponent: () => import('./features/account/account.component').then((m) => m.AccountComponent),
      },
      {
        path: 'd/:id',
        canActivate: [permissionGuard('dashboards:read')],
        loadComponent: () => import('./features/dashboards/dashboard-view.component').then((m) => m.DashboardViewComponent),
      },
      {
        // Dashboards as code: import from a JSON file.
        path: 'dashboards/import',
        canActivate: [permissionGuard('dashboards:write')],
        loadComponent: () => import('./features/dashboards/io/dashboard-import.component').then((m) => m.DashboardImportComponent),
      },
      {
        path: 'dashboards',
        loadComponent: () =>
          import('./features/dashboards/dashboards.component').then(
            (m) => m.DashboardsComponent,
          ),
      },
      {
        path: 'playlists',
        canActivate: [permissionGuard('dashboards:read')],
        loadComponent: () => import('./features/playlists/playlists.component').then((m) => m.PlaylistsComponent),
      },
      {
        path: 'snapshots',
        canActivate: [permissionGuard('dashboards:read')],
        loadComponent: () => import('./features/snapshots/snapshots.component').then((m) => m.SnapshotsComponent),
      },
      {
        // A frozen copy of a dashboard. The server checks the person may open the dashboard it came from.
        path: 'snapshots/:id',
        canActivate: [permissionGuard('dashboards:read')],
        loadComponent: () => import('./features/snapshots/snapshot-view.component').then((m) => m.SnapshotViewComponent),
      },
      {
        path: 'dashboards/student-portfolio',
        loadComponent: () =>
          import('./features/college/student-portfolio/student-portfolio.component').then(
            (m) => m.StudentPortfolioComponent,
          ),
      },
      {
        path: 'dashboards/college-analytics',
        loadComponent: () =>
          import('./features/college/college-analytics/college-analytics.component').then(
            (m) => m.CollegeAnalyticsComponent,
          ),
      },
      {
        path: 'datasources',
        canActivate: [permissionGuard('datasources:read')],
        loadComponent: () =>
          import('./features/datasources/datasources.component').then(
            (m) => m.DatasourcesComponent,
          ),
      },
      {
        path: 'queries',
        canActivate: [permissionGuard('datasources:query')],
        loadComponent: () =>
          import('./features/queries/queries.component').then(
            (m) => m.QueriesComponent,
          ),
      },
      {
        path: 'alerts',
        canActivate: [permissionGuard('alerts:write')],
        loadComponent: () => import('./features/alerts/alerts.component').then((m) => m.AlertsComponent),
      },
      {
        path: 'uptime',
        canActivate: [permissionGuard('datasources:read')],
        loadComponent: () => import('./features/uptime/uptime.component').then((m) => m.UptimeComponent),
      },
      {
        path: 'templates',
        canActivate: [permissionGuard('templates:apply')],
        loadComponent: () =>
          import('./features/templates/templates.component').then(
            (m) => m.TemplatesComponent,
          ),
      },
      { path: 'settings', redirectTo: 'admin/settings', pathMatch: 'full' },
      {
        path: 'admin/users',
        canActivate: [permissionGuard('users:read')],
        loadComponent: () => import('./features/admin/users.component').then((m) => m.UsersComponent),
      },
      {
        path: 'admin/service-accounts',
        canActivate: [permissionGuard('users:read')],
        loadComponent: () => import('./features/admin/service-accounts.component').then((m) => m.ServiceAccountsComponent),
      },
      {
        path: 'admin/roles',
        canActivate: [permissionGuard('roles:read')],
        loadComponent: () => import('./features/admin/roles.component').then((m) => m.RolesComponent),
      },
      {
        path: 'admin/teams',
        canActivate: [permissionGuard('teams:page')],
        loadComponent: () => import('./features/admin/teams.component').then((m) => m.TeamsComponent),
      },
      {
        path: 'admin/access',
        canActivate: [permissionGuard('datasources:access')],
        loadComponent: () => import('./features/admin/access.component').then((m) => m.AccessComponent),
      },
      {
        path: 'admin/plugins',
        canActivate: [permissionGuard('plugins:read')],
        loadComponent: () => import('./features/admin/plugins.component').then((m) => m.PluginsComponent),
      },
      {
        path: 'admin/settings',
        canActivate: [permissionGuard('settings:write')],
        loadComponent: () => import('./features/admin/settings.component').then((m) => m.AdminSettingsComponent),
      },
      {
        path: 'admin/license',
        canActivate: [permissionGuard('settings:write')],
        loadComponent: () => import('./features/admin/license.component').then((m) => m.AdminLicenseComponent),
      },
      ...OPTIONAL_ROUTES,
      { path: 'admin', redirectTo: 'admin/users', pathMatch: 'full' },
      { path: '', redirectTo: 'home', pathMatch: 'full' },
    ],
  },
  { path: '**', redirectTo: '' },
];
