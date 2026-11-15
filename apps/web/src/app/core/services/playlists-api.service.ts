/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { PlaylistInput, PlaylistItem, PlaylistPlay } from '@paarvix/shared';

export interface PlaylistView {
  id: string;
  name: string;
  intervalSeconds: number;
  itemCount: number;
  /** Only sent to people who may change it. */
  items?: PlaylistItem[];
  updatedAt: string;
  canEdit: boolean;
}

@Injectable({ providedIn: 'root' })
export class PlaylistsApiService {
  private readonly http = inject(HttpClient);
  private url(id: string) { return `/api/playlists/${encodeURIComponent(id)}`; }

  list() { return this.http.get<PlaylistView[]>('/api/playlists'); }
  get(id: string) { return this.http.get<PlaylistView>(this.url(id)); }
  play(id: string) { return this.http.get<PlaylistPlay>(`${this.url(id)}/play`); }
  create(body: PlaylistInput) { return this.http.post<PlaylistView>('/api/playlists', body); }
  update(id: string, body: PlaylistInput) { return this.http.patch<PlaylistView>(this.url(id), body); }
  remove(id: string) { return this.http.delete(this.url(id)); }
}
