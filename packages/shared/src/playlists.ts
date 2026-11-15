/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Playlists: dashboards shown one after another on a wall screen or a phone.
 * An item is one dashboard, every dashboard with a tag, or every dashboard in a folder (and its sub-folders).
 */

export type PlaylistItemKind = 'dashboard' | 'tag' | 'folder';

export interface PlaylistItem {
  kind: PlaylistItemKind;
  /** A dashboard id, a tag (lower-case, no #) or a folder id. */
  value: string;
  /** Seconds this item stays on screen; the playlist's interval when absent. */
  seconds?: number;
}

export interface PlaylistInput {
  name?: string;
  intervalSeconds?: number;
  items?: PlaylistItem[];
}

export const PLAYLIST_MIN_SECONDS = 10;
export const PLAYLIST_MAX_SECONDS = 3600;
export const PLAYLIST_MAX_ITEMS = 100;
/** Interval choices offered in the editor; the API accepts any whole number in range. */
export const PLAYLIST_INTERVALS = [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600] as const;

/** One dashboard in the order it will be shown, as the server resolves it for the person playing. */
export interface PlaylistSlide {
  dashboardId: string;
  title: string;
  seconds: number;
}

export interface PlaylistPlay {
  id: string;
  name: string;
  intervalSeconds: number;
  slides: PlaylistSlide[];
}

function seconds(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return null;
  return raw >= PLAYLIST_MIN_SECONDS && raw <= PLAYLIST_MAX_SECONDS ? raw : null;
}

export interface CleanPlaylist { name?: string; intervalSeconds?: number; items?: PlaylistItem[] }

/**
 * Checks a playlist sent by a client. Returns the cleaned values, or a message saying what is wrong.
 * `partial` allows any field to be missing (for an update).
 */
export function cleanPlaylistInput(raw: unknown, partial = false): { ok: true; value: CleanPlaylist } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'A playlist is required' };
  const r = raw as Record<string, unknown>;
  const out: CleanPlaylist = {};
  if (r['name'] !== undefined || !partial) {
    const name = (typeof r['name'] === 'string' ? r['name'] : '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name) return { ok: false, error: 'A playlist needs a name' };
    out.name = name;
  }
  if (r['intervalSeconds'] !== undefined) {
    const s = seconds(r['intervalSeconds']);
    if (s === null) return { ok: false, error: `The interval must be ${PLAYLIST_MIN_SECONDS} to ${PLAYLIST_MAX_SECONDS} seconds` };
    out.intervalSeconds = s;
  } else if (!partial) out.intervalSeconds = 60;
  if (r['items'] !== undefined || !partial) {
    const list = r['items'] ?? [];
    if (!Array.isArray(list)) return { ok: false, error: 'items must be a list' };
    if (list.length > PLAYLIST_MAX_ITEMS) return { ok: false, error: `A playlist can hold at most ${PLAYLIST_MAX_ITEMS} items` };
    const items: PlaylistItem[] = [];
    for (const it of list as unknown[]) {
      const i = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
      const kind = i['kind'];
      if (kind !== 'dashboard' && kind !== 'tag' && kind !== 'folder') return { ok: false, error: 'Each item must be a dashboard, a tag or a folder' };
      let value = typeof i['value'] === 'string' ? i['value'].trim() : '';
      if (kind === 'tag') value = value.replace(/^#/, '').toLowerCase();
      if (!value || value.length > 100) return { ok: false, error: 'Each item needs a dashboard, tag or folder' };
      const item: PlaylistItem = { kind, value };
      if (i['seconds'] !== undefined && i['seconds'] !== null) {
        const s = seconds(i['seconds']);
        if (s === null) return { ok: false, error: `An item's time must be ${PLAYLIST_MIN_SECONDS} to ${PLAYLIST_MAX_SECONDS} seconds` };
        item.seconds = s;
      }
      items.push(item);
    }
    out.items = items;
  }
  return { ok: true, value: out };
}

/** The dashboards a viewer can see, as much as the resolver needs to know about them. */
export interface PlayableDashboard { id: string; title: string; folderId: string | null; tags: string[] }

/** A playlist never expands to more slides than this, however many dashboards a tag or folder holds. */
export const PLAYLIST_MAX_SLIDES = 500;

/**
 * Turns items into slides from the dashboards this person may open; anything else is skipped silently.
 * folderSubtree gives a folder id and all folders inside it. Tag and folder items list dashboards by title.
 */
export function resolvePlaylist(
  items: PlaylistItem[],
  intervalSeconds: number,
  visible: PlayableDashboard[],
  folderSubtree: (id: string) => Set<string>,
): PlaylistSlide[] {
  const byId = new Map(visible.map((d) => [d.id, d]));
  const byTitle = [...visible].sort((a, b) => a.title.localeCompare(b.title));
  const slides: PlaylistSlide[] = [];
  for (const item of items) {
    const secs = item.seconds ?? intervalSeconds;
    let found: PlayableDashboard[];
    if (item.kind === 'dashboard') {
      const d = byId.get(item.value);
      found = d ? [d] : [];
    } else if (item.kind === 'tag') {
      found = byTitle.filter((d) => d.tags.includes(item.value));
    } else {
      const ids = folderSubtree(item.value);
      found = byTitle.filter((d) => d.folderId !== null && ids.has(d.folderId));
    }
    for (const d of found) slides.push({ dashboardId: d.id, title: d.title, seconds: secs });
  }
  return slides.slice(0, PLAYLIST_MAX_SLIDES);
}
