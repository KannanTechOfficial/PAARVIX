/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Teams and folder permission levels.
 *
 * A team is a named group of people. Teams can be given access wherever roles can: a dashboard,
 * a folder, a data source. A team admin adds and removes the team's members.
 *
 * A folder grant gives a role, a team or one person a level on the folder and everything inside it:
 * - view: open the dashboards in it.
 * - edit: also create, save, move and delete dashboards in it, and add sub-folders.
 * - admin: also rename, move and delete the folder, and change who has access.
 * When several grants apply, the highest level wins. Sub-folders inherit, and may add more.
 */
import { z } from 'zod';

export const FOLDER_LEVELS = ['view', 'edit', 'admin'] as const;
export type FolderLevel = (typeof FOLDER_LEVELS)[number];
export const FOLDER_LEVEL_RANK: Record<FolderLevel, number> = { view: 1, edit: 2, admin: 3 };

export const GRANT_KINDS = ['role', 'team', 'user'] as const;
export type GrantKind = (typeof GRANT_KINDS)[number];

/** One line of a folder's access list. */
export interface FolderGrant {
  kind: GrantKind;
  /** The role, team or user id. */
  id: string;
  level: FolderLevel;
}

export const MAX_TEAM_NAME = 60;
export const MAX_FOLDER_GRANTS = 200;

/** The higher of two levels; null means no access. */
export function maxLevel(a: FolderLevel | null, b: FolderLevel | null): FolderLevel | null {
  if (!a) return b;
  if (!b) return a;
  return FOLDER_LEVEL_RANK[a] >= FOLDER_LEVEL_RANK[b] ? a : b;
}

/** True when `have` is at least `need`. */
export function levelAtLeast(have: FolderLevel | null, need: FolderLevel): boolean {
  return !!have && FOLDER_LEVEL_RANK[have] >= FOLDER_LEVEL_RANK[need];
}

/** Who a person is, for matching grants. */
export interface GrantSubject {
  userId: string;
  roleId: string;
  teamIds: readonly string[];
}

/** The highest level any of the grants gives this person, or null. */
export function levelFromGrants(grants: readonly FolderGrant[], who: GrantSubject): FolderLevel | null {
  let best: FolderLevel | null = null;
  for (const g of grants) {
    const match = (g.kind === 'role' && g.id === who.roleId) || (g.kind === 'user' && g.id === who.userId) || (g.kind === 'team' && who.teamIds.includes(g.id));
    if (match) best = maxLevel(best, g.level);
  }
  return best;
}

const id = z.string().min(1).max(64);

export const teamInputSchema = z.object({
  name: z.string().trim().min(2, 'A team name needs at least 2 characters').max(MAX_TEAM_NAME, `A team name can have at most ${MAX_TEAM_NAME} characters`),
  email: z.union([z.literal(''), z.email('That email address is not valid').max(200)]).nullish(),
});
export type TeamInput = z.infer<typeof teamInputSchema>;
export const teamUpdateSchema = teamInputSchema.partial();

export const teamMemberInputSchema = z.object({
  userId: id,
  isAdmin: z.boolean().optional(),
});
export type TeamMemberInput = z.infer<typeof teamMemberInputSchema>;

export const teamMemberUpdateSchema = z.object({ isAdmin: z.boolean() });

export const folderGrantSchema = z.object({
  kind: z.enum(GRANT_KINDS),
  id,
  level: z.enum(FOLDER_LEVELS),
});

/** A folder's full access list. Duplicates (same kind and id) are refused. */
export const folderGrantsSchema = z
  .array(folderGrantSchema)
  .max(MAX_FOLDER_GRANTS)
  .refine((list) => new Set(list.map((g) => `${g.kind}:${g.id}`)).size === list.length, 'Each role, team or person can be listed only once');

/** Team ids for dashboard viewers and data source access. */
export const teamIdsSchema = z.array(id).max(MAX_FOLDER_GRANTS);

/** A team as the API sends it. */
export interface TeamView {
  id: string;
  name: string;
  /** Only sent to people who may see the team's details. */
  email: string | null;
  memberCount: number;
  /** The caller's place in the team. */
  membership: 'admin' | 'member' | null;
  /** The caller may change the team's name, email and members. */
  canManage: boolean;
  /** The caller may delete the team. */
  canDelete: boolean;
}

export interface TeamMemberView {
  userId: string;
  name: string;
  email: string;
  isAdmin: boolean;
  isActive: boolean;
  addedAt: string;
}
