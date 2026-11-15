/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { DashboardItem, FolderItem } from '../../core/services/dashboards-api.service';

export interface FolderRow extends FolderItem {
  depth: number;
  /** Spaces for a <select> option, which cannot be styled with padding. */
  indent: string;
}

/** Folders in tree order (each followed by its sub-folders), sorted by name at every level. */
export function folderRows(folders: FolderItem[]): FolderRow[] {
  const out: FolderRow[] = [];
  const ids = new Set(folders.map((f) => f.id));
  const walk = (parent: string | null, depth: number) => {
    const kids = folders
      .filter((f) => (f.parentId && ids.has(f.parentId) ? f.parentId : null) === parent)
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const f of kids) {
      if (out.some((x) => x.id === f.id)) continue;
      out.push({ ...f, depth, indent: '  '.repeat(depth) });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** "Exams / 2026 / Semester 1" */
export function folderPath(id: string, folders: FolderItem[]): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let cur = folders.find((f) => f.id === id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    names.unshift(cur.name);
    const parent = cur.parentId;
    cur = parent ? folders.find((f) => f.id === parent) : undefined;
  }
  return names.join(' / ');
}

/** Every tag in use, most used first. */
export function tagCounts(items: Pick<DashboardItem, 'tags'>[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const d of items) for (const t of d.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** "exams, #fees, Fee dues" → ["exams", "fees", "fee dues"]. The server checks them again. */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(',')) {
    const t = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').toLowerCase();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
