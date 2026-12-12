/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { ShareLinkInput, ShareLinkView, SnapshotDocument, SnapshotInput, SnapshotSummary } from '@paarvix/shared';

/** Snapshots: frozen copies of a dashboard. The server takes them as the signed-in person and lists only what they may open. */
@Injectable({ providedIn: 'root' })
export class SnapshotsApiService {
  private readonly http = inject(HttpClient);

  private url(id: string) { return `/api/snapshots/${encodeURIComponent(id)}`; }

  list(dashboardId?: string) {
    return this.http.get<SnapshotSummary[]>('/api/snapshots', { params: dashboardId ? { dashboard: dashboardId } : undefined });
  }
  get(id: string) { return this.http.get<SnapshotDocument & { summary: SnapshotSummary }>(this.url(id)); }
  create(dashboardId: string, body: SnapshotInput) {
    return this.http.post<SnapshotSummary>(`/api/dashboards/${encodeURIComponent(dashboardId)}/snapshots`, body);
  }
  remove(id: string) { return this.http.delete(this.url(id)); }

  links(id: string) { return this.http.get<ShareLinkView[]>(`${this.url(id)}/links`); }
  createLink(id: string, body: ShareLinkInput) { return this.http.post<ShareLinkView>(`${this.url(id)}/links`, body); }
  revokeLink(id: string, linkId: string) { return this.http.delete(`${this.url(id)}/links/${encodeURIComponent(linkId)}`); }
}
