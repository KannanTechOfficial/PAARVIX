/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import type {
  DashboardConfig, DashboardDocument, FolderGrant, FolderLevel, FilterValues, ImportPreview, PanelInspectResult, ImportRequest, ImportResult, QueryResult, ShareLinkInput, ShareLinkView,
} from '@paarvix/shared';

export interface DashboardItem {
  id: string;
  title: string;
  description: string | null;
  slug: string;
  /** Set on the built-in college screens, which have their own pages. */
  template: string | null;
  config: DashboardConfig | null;
  version: number;
  updatedAt: string;
  creator: { id: string; name: string };
  roleIds?: string[];
  /** Teams that may view; only sent to people who may change it. */
  teamIds?: string[];
  canEdit: boolean;
  /** May change who can view. */
  canManage?: boolean;
  canDelete?: boolean;
  folderId: string | null;
  tags: string[];
  starred: boolean;
}

export interface FolderItem {
  id: string;
  name: string;
  parentId: string | null;
  dashboardCount: number;
  /** Only sent to people who may change it. */
  roleIds?: string[];
  /** The caller's level here; null when shown only because it leads to a dashboard they may open. */
  access?: FolderLevel | null;
  canDelete?: boolean;
  /** The full access list, only for folder admins. */
  permissions?: NamedGrant[];
}

/** A folder grant with a name to show. */
export interface NamedGrant extends FolderGrant { name: string; detail?: string }

/** Where stars were kept in the browser before they moved to the server. */
const LOCAL_STARS_KEY = 'pvx.favouriteDashboards';

export interface PanelResult extends QueryResult {
  durationMs: number;
  ranAt: string;
  /** Set when the panel's own query options (relative time, time shift) changed the window it looked at. */
  time?: { from: number; to: number };
}

/** Where a dashboard opens: template screens keep their own routes. */
export function dashboardRoute(d: Pick<DashboardItem, 'id' | 'slug' | 'template'>): string {
  if (d.slug === 'student-portfolio') return '/dashboards/student-portfolio';
  if (d.slug === 'college-analytics') return '/dashboards/college-analytics';
  return `/d/${d.id}`;
}

@Injectable({ providedIn: 'root' })
export class DashboardsApiService {
  private readonly http = inject(HttpClient);

  /** Preview: a role id, or "user:<id>" for one person (their row rules included). */
  private params(as?: string | null) {
    if (!as) return undefined;
    return as.startsWith('user:') ? new HttpParams().set('asUser', as.slice(5)) : new HttpParams().set('asRole', as);
  }

  list(asRole?: string | null) { return this.http.get<DashboardItem[]>('/api/dashboards', { params: this.params(asRole) }); }
  get(id: string, asRole?: string | null) {
    return this.http.get<DashboardItem>(`/api/dashboards/${encodeURIComponent(id)}`, { params: this.params(asRole) });
  }
  create(body: { title: string; description?: string; roleIds?: string[]; teamIds?: string[]; folderId?: string | null; tags?: string[] }) { return this.http.post<DashboardItem>('/api/dashboards', body); }
  save(id: string, body: { title?: string; description?: string; config?: DashboardConfig; roleIds?: string[]; teamIds?: string[]; version: number }) {
    return this.http.put<DashboardItem>(`/api/dashboards/${encodeURIComponent(id)}`, body);
  }
  remove(id: string) { return this.http.delete(`/api/dashboards/${encodeURIComponent(id)}`); }
  panelData(id: string, panelId: string, asRole?: string | null, filters?: FilterValues) {
    return this.http.post<PanelResult>(`/api/dashboards/${encodeURIComponent(id)}/panels/${encodeURIComponent(panelId)}/data`, { filters: filters ?? {} }, { params: this.params(asRole) });
  }
  /** The query inspector (people who may run queries only). */
  inspectPanel(id: string, panelId: string, filters?: FilterValues) {
    return this.http.post<PanelInspectResult>(`/api/dashboards/${encodeURIComponent(id)}/panels/${encodeURIComponent(panelId)}/inspect`, { filters: filters ?? {} });
  }
  filterOptions(id: string, filterId: string, asRole?: string | null, filters?: FilterValues) {
    return this.http.post<{ options: string[]; labels?: Record<string, string> }>(`/api/dashboards/${encodeURIComponent(id)}/filters/${encodeURIComponent(filterId)}/options`, { filters: filters ?? {} }, { params: this.params(asRole) });
  }
  folders() { return this.http.get<FolderItem[]>('/api/folders'); }
  createFolder(body: { name: string; parentId?: string | null; roleIds?: string[]; permissions?: FolderGrant[] }) { return this.http.post<FolderItem>('/api/folders', body); }
  updateFolder(id: string, body: { name?: string; parentId?: string | null; roleIds?: string[]; permissions?: FolderGrant[] }) {
    return this.http.patch<FolderItem>(`/api/folders/${encodeURIComponent(id)}`, body);
  }
  /** moveTo: where the contents go ("root" for the top level); leave it out for an empty folder. */
  removeFolder(id: string, moveTo?: string) {
    return this.http.delete(`/api/folders/${encodeURIComponent(id)}`, { params: moveTo ? new HttpParams().set('moveTo', moveTo) : undefined });
  }
  organize(id: string, body: { folderId?: string | null; tags?: string[] }) {
    return this.http.patch<DashboardItem>(`/api/dashboards/${encodeURIComponent(id)}/organize`, body);
  }
  star(id: string, on: boolean) {
    const url = `/api/dashboards/${encodeURIComponent(id)}/star`;
    return on ? this.http.put<{ starred: boolean }>(url, {}) : this.http.delete<{ starred: boolean }>(url);
  }

  /**
   * Stars used to be kept only in this browser. Sends any found to the server once, then forgets them here.
   * Calls done() when there was nothing to send or the server took them.
   */
  migrateLocalStars(done: () => void) {
    let ids: string[] = [];
    try {
      const v = JSON.parse(localStorage.getItem(LOCAL_STARS_KEY) ?? '[]');
      if (Array.isArray(v)) ids = v.filter((x): x is string => typeof x === 'string').slice(0, 50);
    } catch {
      /* no storage: nothing to move */
    }
    if (!ids.length) return done();
    this.http.post<{ imported: number }>('/api/dashboards/stars', { ids }).subscribe({
      next: () => {
        try { localStorage.removeItem(LOCAL_STARS_KEY); } catch { /* ignore */ }
        done();
      },
      error: () => done(),
    });
  }

  shares(id: string) { return this.http.get<ShareLinkView[]>(`/api/dashboards/${encodeURIComponent(id)}/shares`); }
  createShare(id: string, body: ShareLinkInput) { return this.http.post<ShareLinkView>(`/api/dashboards/${encodeURIComponent(id)}/shares`, body); }
  updateShare(id: string, linkId: string, body: ShareLinkInput & { removePassword?: boolean }) {
    return this.http.patch<ShareLinkView>(`/api/dashboards/${encodeURIComponent(id)}/shares/${encodeURIComponent(linkId)}`, body);
  }
  revokeShare(id: string, linkId: string) { return this.http.delete(`/api/dashboards/${encodeURIComponent(id)}/shares/${encodeURIComponent(linkId)}`); }
  setRoleHome(roleId: string, body: { homeDashboardId: string | null; lockToHome: boolean }) {
    return this.http.patch(`/api/roles/${encodeURIComponent(roleId)}/home`, body);
  }
  /** Dashboards as code: one or more dashboards (or all) as a portable JSON file. */
  exportFile(body: { ids?: string[]; all?: boolean; includeQueries?: boolean }) {
    return this.http.post<DashboardDocument & { warnings: string[] }>('/api/dashboards/io/export', body);
  }
  /** The same file as YAML text. */
  exportYaml(body: { ids?: string[]; all?: boolean; includeQueries?: boolean }) {
    return this.http.post<{ text: string; warnings: string[] }>('/api/dashboards/io/export/yaml', body);
  }
  previewImport(text: string) { return this.http.post<ImportPreview>('/api/dashboards/io/preview', { text }); }
  runImport(body: ImportRequest) {
    return this.http.post<ImportResult & { failed: { uid: string; title: string; error: string }[] }>('/api/dashboards/io/import', body);
  }
}
