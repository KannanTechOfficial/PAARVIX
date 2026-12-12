/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import type { DashboardConfig, FilterValues, SnapshotPanelData } from '@paarvix/shared';
import type { PanelResult } from './dashboards-api.service';

/** How a share page reaches the server: the token, the password key once given, and the framing site if any. */
export interface ShareAccess {
  token: string;
  key: string | null;
  /** Set when the page is inside a frame: the embedding site's address, or '' when the browser hid it. */
  parent: string | null;
}

export type SharedDashboard =
  | { needsPassword: true }
  | {
      needsPassword: false; title: string; description: string | null; config: DashboardConfig; updatedAt: string; expiresAt: string | null;
      /** Set when the link opens a snapshot: frozen rows, nothing is queried. */
      snapshot?: SharedSnapshot;
    };

export interface SharedSnapshot {
  name: string;
  createdAt: string;
  expiresAt: string | null;
  filters: FilterValues;
  panels: Record<string, SnapshotPanelData>;
}

/** The site showing this page in a frame. Null when not framed. The server checks it against the link's list. */
export function framingParent(): string | null {
  if (window.top === window.self) return null;
  const ancestors = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
  if (ancestors?.length) return ancestors[0];
  try {
    return document.referrer ? new URL(document.referrer).origin : '';
  } catch {
    return '';
  }
}

@Injectable({ providedIn: 'root' })
export class ShareApiService {
  private readonly http = inject(HttpClient);

  private base(token: string) {
    return `/api/public/share/${encodeURIComponent(token)}`;
  }

  private headers(a: ShareAccess) {
    let h = new HttpHeaders();
    if (a.key) h = h.set('X-Paarvix-Share-Key', a.key);
    if (a.parent !== null) h = h.set('X-Paarvix-Parent', a.parent);
    return h;
  }

  describe(a: ShareAccess) {
    return this.http.get<SharedDashboard>(this.base(a.token), { headers: this.headers(a) });
  }

  unlock(a: ShareAccess, password: string) {
    return this.http.post<{ key: string | null; until?: number }>(`${this.base(a.token)}/unlock`, { password }, { headers: this.headers(a) });
  }

  panelData(a: ShareAccess, panelId: string, filters: FilterValues) {
    return this.http.post<PanelResult>(`${this.base(a.token)}/panels/${encodeURIComponent(panelId)}/data`, { filters }, { headers: this.headers(a) });
  }

  filterOptions(a: ShareAccess, filterId: string, filters: FilterValues) {
    return this.http.post<{ options: string[]; labels?: Record<string, string> }>(`${this.base(a.token)}/filters/${encodeURIComponent(filterId)}/options`, { filters }, { headers: this.headers(a) });
  }
}
