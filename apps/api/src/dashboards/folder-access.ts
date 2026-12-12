/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * What one person may do in a folder. Kept free of the database so the rules are easy to test.
 *
 * - People whose role has dashboards:write manage every folder and dashboard, as before (admin everywhere).
 * - Everyone else gets what folder grants give them: view, edit or admin, inherited by everything inside.
 * - Deleting needs dashboards:delete, or edit (a dashboard) / admin (a folder) on the folder itself.
 * - A role locked to its home dashboard changes nothing.
 * - The top level has no grants: only people with dashboards:write add things there.
 */
import { type FolderLevel, type GrantSubject, levelAtLeast } from '@paarvix/shared';
import { type AuthUser, can } from '../access/auth-user';
import { type FolderMap, folderLevel } from './folder-tree';

export function subjectOf(user: AuthUser): GrantSubject {
  return { userId: user.id, roleId: user.roleId, teamIds: user.teamIds ?? [] };
}

/** A role on its own, for "preview as role". */
export const roleSubject = (roleId: string): GrantSubject => ({ userId: '', roleId, teamIds: [] });

/** The level folder grants give the person, ignoring their role's global permissions. */
export function grantLevel(user: AuthUser, folderId: string | null | undefined, map: FolderMap): FolderLevel | null {
  if (user.locked || !folderId) return null;
  return folderLevel(folderId, subjectOf(user), map);
}

/** The person's level on a folder (null for the top level), global permissions included. */
export function levelIn(user: AuthUser, folderId: string | null | undefined, map: FolderMap): FolderLevel | null {
  if (user.locked) return null;
  if (can(user, 'dashboards:write')) return 'admin';
  return grantLevel(user, folderId, map);
}

/** May create, save and move dashboards in this folder (null: the top level). */
export const canEditIn = (user: AuthUser, folderId: string | null | undefined, map: FolderMap) => levelAtLeast(levelIn(user, folderId, map), 'edit');

/** May rename, move or delete the folder and change who has access. */
export const canAdminIn = (user: AuthUser, folderId: string | null | undefined, map: FolderMap) => levelAtLeast(levelIn(user, folderId, map), 'admin');

export function canDeleteDashboardIn(user: AuthUser, folderId: string | null | undefined, map: FolderMap): boolean {
  if (user.locked) return false;
  return can(user, 'dashboards:delete') || levelAtLeast(grantLevel(user, folderId, map), 'edit');
}

export function canDeleteFolder(user: AuthUser, folderId: string, map: FolderMap): boolean {
  if (user.locked) return false;
  return can(user, 'dashboards:delete') || levelAtLeast(grantLevel(user, folderId, map), 'admin');
}

/** True when the person can edit somewhere: on some folder, or everywhere. Used to show the "new" buttons. */
export function editsAnywhere(user: AuthUser, map: FolderMap): boolean {
  if (user.locked) return false;
  if (can(user, 'dashboards:write')) return true;
  for (const id of map.keys()) if (levelAtLeast(grantLevel(user, id, map), 'edit')) return true;
  return false;
}
