/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/** Plain folder-tree rules, kept free of the database so they are easy to test. */

import { type FolderGrant, type FolderLevel, type GrantSubject, levelFromGrants, maxLevel } from '@paarvix/shared';

export const MAX_FOLDER_DEPTH = 5;
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 30;

export interface TreeFolder {
  id: string;
  parentId: string | null;
  /** Role ids that may view everything in this folder. */
  roleIds: string[];
  /** View, edit and admin grants for roles, teams and people (besides the role view grants above). */
  grants?: FolderGrant[];
}

export type FolderMap = Map<string, TreeFolder>;

export function folderMap(list: TreeFolder[]): FolderMap {
  return new Map(list.map((f) => [f.id, f]));
}

/** The folder itself, then its parent, up to the top. Stops on a broken or looping chain. */
export function chain(id: string | null | undefined, map: FolderMap): TreeFolder[] {
  const out: TreeFolder[] = [];
  const seen = new Set<string>();
  let cur = id ? map.get(id) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.push(cur);
    cur = cur.parentId ? map.get(cur.parentId) : undefined;
  }
  return out;
}

/** 1 for a top-level folder. */
export const depthOf = (id: string, map: FolderMap) => chain(id, map).length;

/** How many levels a folder and everything under it take up (1 for a folder with no sub-folders). */
export function heightOf(id: string, map: FolderMap): number {
  let best = 1;
  for (const f of map.values()) {
    if (f.parentId === id) best = Math.max(best, 1 + heightOf(f.id, map));
  }
  return best;
}

/** Ids of a folder and every folder inside it, at any depth. */
export function subtree(id: string, map: FolderMap): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of map.values()) {
      if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * Why a folder cannot go under newParentId, or null when it can. A folder cannot go inside itself or
 * one of its own sub-folders, and the tree may not grow deeper than MAX_FOLDER_DEPTH.
 */
export function moveProblem(id: string | null, newParentId: string | null, map: FolderMap): string | null {
  if (newParentId === null) return id && heightOf(id, map) > MAX_FOLDER_DEPTH ? 'too-deep' : null;
  if (!map.has(newParentId)) return 'no-parent';
  if (id && subtree(id, map).has(newParentId)) return 'cycle';
  const height = id ? heightOf(id, map) : 1;
  return depthOf(newParentId, map) + height > MAX_FOLDER_DEPTH ? 'too-deep' : null;
}

/** True when the role is on this folder or any folder above it. */
export function folderGrants(folderId: string | null | undefined, roleId: string, map: FolderMap): boolean {
  return chain(folderId, map).some((f) => f.roleIds.includes(roleId));
}

/** Every grant on one folder, the role view grants included. */
export function grantsOf(f: TreeFolder): FolderGrant[] {
  return [...f.roleIds.map((id): FolderGrant => ({ kind: 'role', id, level: 'view' })), ...(f.grants ?? [])];
}

/**
 * The level a person gets on a folder from grants on it or any folder above it. The highest wins,
 * so a sub-folder can add access but never take away what a folder above gives.
 */
export function folderLevel(folderId: string | null | undefined, who: GrantSubject, map: FolderMap): FolderLevel | null {
  let best: FolderLevel | null = null;
  for (const f of chain(folderId, map)) best = maxLevel(best, levelFromGrants(grantsOf(f), who));
  return best;
}

/** Tags are trimmed, lower-cased, without a leading #, unique, and limited in number and length. */
export function cleanTags(raw: unknown): string[] | 'invalid' {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((t) => typeof t !== 'string')) return 'invalid';
  const out: string[] = [];
  for (const t of raw as string[]) {
    const tag = t.trim().replace(/^#+/, '').replace(/\s+/g, ' ').toLowerCase();
    if (!tag) continue;
    if (tag.length > MAX_TAG_LENGTH || /[<>"`]/.test(tag)) return 'invalid';
    if (!out.includes(tag)) out.push(tag);
  }
  return out.length > MAX_TAGS ? 'invalid' : out;
}
