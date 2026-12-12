/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type FolderGrant, type FolderLevel, folderGrantsSchema } from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../access/auth-user';
import { parseBody } from '../access/validate';
import { DashboardsService, toGrant } from './dashboards.service';
import { type FolderMap, MAX_FOLDER_DEPTH, chain, folderMap, grantsOf, moveProblem, subtree } from './folder-tree';
import { canAdminIn, canDeleteFolder, canEditIn, levelIn } from './folder-access';

export interface FolderInput {
  name?: string;
  parentId?: string | null;
  /** Older clients: the roles that may view. Replaces only the role view grants. */
  roleIds?: string[];
  /** The full access list: view, edit or admin for roles, teams and people. Replaces every grant. */
  permissions?: FolderGrant[];
}

const MOVE_MESSAGES: Record<string, string> = {
  'no-parent': 'That parent folder does not exist',
  cycle: 'A folder cannot go inside itself or one of its own folders',
  'too-deep': `Folders can be at most ${MAX_FOLDER_DEPTH} levels deep`,
};

/** A grant with a name to show, for the access list. */
export interface NamedGrant extends FolderGrant {
  name: string;
  /** The person's email, for user grants. */
  detail?: string;
}

/**
 * Folders hold dashboards and other folders. People with dashboards:write manage every folder.
 * Everyone else sees a folder when a grant on it (or a folder above it) applies to them, or when it
 * leads to a dashboard they may open; the names of other folders are never sent.
 * Edit lets someone add dashboards and sub-folders; admin lets them rename, move, delete and share the folder.
 */
@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboards: DashboardsService,
  ) {}

  private all() {
    return this.prisma.folder.findMany({ include: { viewers: true, grants: true }, orderBy: { name: 'asc' } });
  }

  private cleanName(raw: unknown): string {
    const name = (typeof raw === 'string' ? raw : '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (name.length < 1) throw new BadRequestException('A folder needs a name');
    return name;
  }

  private async mapOf() {
    const rows = await this.all();
    const map = folderMap(rows.map((f) => ({
      id: f.id, parentId: f.parentId, roleIds: f.viewers.map((v) => v.roleId), grants: f.grants.map(toGrant).filter((g): g is FolderGrant => !!g),
    })));
    return { rows, map };
  }

  /** Names for the grants on the folders the caller administers, looked up in three small queries. */
  private async named(grants: FolderGrant[]): Promise<NamedGrant[]> {
    const ids = (k: FolderGrant['kind']) => [...new Set(grants.filter((g) => g.kind === k).map((g) => g.id))];
    const [roles, teams, users] = await Promise.all([
      this.prisma.role.findMany({ where: { id: { in: ids('role') } }, select: { id: true, name: true } }),
      this.prisma.team.findMany({ where: { id: { in: ids('team') } }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: ids('user') } }, select: { id: true, name: true, email: true } }),
    ]);
    const names = new Map<string, { name: string; detail?: string }>([
      ...roles.map((r) => [`role:${r.id}`, { name: r.name }] as const),
      ...teams.map((t) => [`team:${t.id}`, { name: t.name }] as const),
      ...users.map((u) => [`user:${u.id}`, { name: u.name, detail: u.email }] as const),
    ]);
    return grants.map((g) => ({ ...g, ...(names.get(`${g.kind}:${g.id}`) ?? { name: '?' }) }));
  }

  async list(user: AuthUser) {
    const { rows, map } = await this.mapOf();
    const dashboards = await this.dashboards.findAll(user);
    const shown = new Set<string>();
    const levels = new Map<string, FolderLevel | null>();
    if (!user.locked) {
      for (const f of map.values()) {
        const level = levelIn(user, f.id, map);
        levels.set(f.id, level);
        if (level) shown.add(f.id);
      }
      // Folders on the way to a visible dashboard are shown too, so it can be reached in the tree.
      for (const d of dashboards) for (const f of chain(d.folderId, map)) shown.add(f.id);
      for (const id of [...shown]) for (const f of chain(id, map)) shown.add(f.id);
    }
    const counts = new Map<string, number>();
    for (const d of dashboards) if (d.folderId) counts.set(d.folderId, (counts.get(d.folderId) ?? 0) + 1);
    const out = [];
    for (const f of rows) {
      if (!shown.has(f.id)) continue;
      const level = levels.get(f.id) ?? null;
      const admin = level === 'admin';
      out.push({
        id: f.id,
        name: f.name,
        parentId: f.parentId && shown.has(f.parentId) ? f.parentId : null,
        dashboardCount: counts.get(f.id) ?? 0,
        /** The caller's level here; null when shown only because it leads to a dashboard they may open. */
        access: level,
        canDelete: canDeleteFolder(user, f.id, map),
        // Who has access is shown only to people who can change it.
        roleIds: admin ? f.viewers.map((v) => v.roleId) : undefined,
        permissions: admin ? await this.named(grantsOf(map.get(f.id)!)) : undefined,
      });
    }
    return out;
  }

  private async cleanRoles(roleIds: unknown): Promise<string[]> {
    if (roleIds === undefined) return [];
    if (!Array.isArray(roleIds) || roleIds.some((r) => typeof r !== 'string')) throw new BadRequestException('roleIds must be a list');
    const ids = [...new Set(roleIds as string[])];
    if ((await this.prisma.role.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown role');
    return ids;
  }

  /** Checks the access list and that every role, team and person in it exists. */
  private async cleanGrants(raw: unknown): Promise<FolderGrant[]> {
    const grants = parseBody(folderGrantsSchema, raw);
    const ids = (k: FolderGrant['kind']) => grants.filter((g) => g.kind === k).map((g) => g.id);
    const [roles, teams, users] = await Promise.all([
      this.prisma.role.count({ where: { id: { in: ids('role') } } }),
      this.prisma.team.count({ where: { id: { in: ids('team') } } }),
      this.prisma.user.count({ where: { id: { in: ids('user') }, isActive: true } }),
    ]);
    if (roles !== ids('role').length) throw new BadRequestException('Unknown role');
    if (teams !== ids('team').length) throw new BadRequestException('Unknown team');
    if (users !== ids('user').length) throw new BadRequestException('Unknown or inactive person');
    return grants;
  }

  /** Role view grants stay in folder_roles (as before this feature); every other grant goes to folder_permissions. */
  private split(folderId: string, grants: FolderGrant[]) {
    const roleViews = grants.filter((g) => g.kind === 'role' && g.level === 'view').map((g) => ({ folderId, roleId: g.id }));
    const others = grants
      .filter((g) => !(g.kind === 'role' && g.level === 'view'))
      .map((g) => ({ folderId, level: g.level, roleId: g.kind === 'role' ? g.id : null, teamId: g.kind === 'team' ? g.id : null, userId: g.kind === 'user' ? g.id : null }));
    return { roleViews, others };
  }

  private async row(id: string, user: AuthUser) {
    const out = (await this.list(user)).find((f) => f.id === id);
    if (!out) throw new NotFoundException('Folder not found');
    return out;
  }

  private assertAdmin(user: AuthUser, id: string, map: FolderMap) {
    if (!canAdminIn(user, id, map)) throw new ForbiddenException('Only folder admins can change this folder');
  }

  /** Where a new folder, or a moved one, may go: the top level needs dashboards:write; a folder needs edit on it. */
  private assertParent(user: AuthUser, parentId: string | null, map: FolderMap) {
    if (canEditIn(user, parentId, map)) return;
    throw new ForbiddenException(parentId ? 'You cannot add folders inside that folder' : 'Only people who manage dashboards can add folders at the top level');
  }

  async create(input: FolderInput, user: AuthUser) {
    const name = this.cleanName(input?.name);
    const parentId = input.parentId ?? null;
    if (parentId !== null && typeof parentId !== 'string') throw new BadRequestException('parentId must be a folder id');
    const { map } = await this.mapOf();
    const problem = moveProblem(null, parentId, map);
    if (problem) throw new BadRequestException(MOVE_MESSAGES[problem]);
    this.assertParent(user, parentId, map);
    const roleIds = await this.cleanRoles(input.roleIds);
    const grants = input.permissions !== undefined ? await this.cleanGrants(input.permissions) : roleIds.map((id): FolderGrant => ({ kind: 'role', id, level: 'view' }));
    // A new folder inherits its parent's access. Setting its own needs admin where it is created.
    if (grants.length && !canAdminIn(user, parentId, map)) throw new ForbiddenException('Only folder admins can choose who has access');
    const f = await this.prisma.$transaction(async (tx) => {
      const created = await tx.folder.create({ data: { name, parentId, createdBy: user.id } });
      const { roleViews, others } = this.split(created.id, grants);
      await tx.folderRole.createMany({ data: roleViews });
      await tx.folderPermission.createMany({ data: others });
      return created;
    });
    return this.row(f.id, user);
  }

  /** Rename, move under another folder (null for the top level), or change who has access. Needs admin on the folder. */
  async update(id: string, input: FolderInput, user: AuthUser) {
    const { map } = await this.mapOf();
    if (!map.has(id)) throw new NotFoundException('Folder not found');
    if (!levelIn(user, id, map)) throw new NotFoundException('Folder not found');
    this.assertAdmin(user, id, map);
    const data: { name?: string; parentId?: string | null } = {};
    if (input.name !== undefined) data.name = this.cleanName(input.name);
    if (input.parentId !== undefined && input.parentId !== map.get(id)!.parentId) {
      if (input.parentId !== null && typeof input.parentId !== 'string') throw new BadRequestException('parentId must be a folder id');
      const problem = moveProblem(id, input.parentId, map);
      if (problem) throw new BadRequestException(MOVE_MESSAGES[problem]);
      this.assertParent(user, input.parentId, map);
      data.parentId = input.parentId;
    }
    const grants = input.permissions !== undefined ? await this.cleanGrants(input.permissions) : null;
    const roleIds = grants === null && input.roleIds !== undefined ? await this.cleanRoles(input.roleIds) : null;
    await this.prisma.$transaction(async (tx) => {
      await tx.folder.update({ where: { id }, data });
      if (grants) {
        const { roleViews, others } = this.split(id, grants);
        await tx.folderRole.deleteMany({ where: { folderId: id } });
        await tx.folderPermission.deleteMany({ where: { folderId: id } });
        await tx.folderRole.createMany({ data: roleViews });
        await tx.folderPermission.createMany({ data: others });
      } else if (roleIds) {
        await tx.folderRole.deleteMany({ where: { folderId: id } });
        await tx.folderRole.createMany({ data: roleIds.map((roleId) => ({ folderId: id, roleId })) });
      }
    });
    return this.row(id, user);
  }

  /**
   * Deletes a folder. A folder with anything in it is only deleted when moveTo says where its dashboards and
   * folders go ("root" for the top level), so nothing is ever lost with it.
   */
  async remove(id: string, moveTo: string | undefined, user: AuthUser) {
    const { map } = await this.mapOf();
    if (!map.has(id) || !levelIn(user, id, map)) throw new NotFoundException('Folder not found');
    if (!canDeleteFolder(user, id, map)) throw new ForbiddenException('You cannot delete this folder');
    const children = [...map.values()].filter((f) => f.parentId === id).map((f) => f.id);
    const dashboards = await this.prisma.dashboard.count({ where: { folderId: id } });
    if (!moveTo) {
      if (children.length || dashboards) throw new ConflictException('This folder is not empty. Choose where its contents go first.');
      await this.prisma.folder.delete({ where: { id } });
      return { removed: id, moved: 0 };
    }
    const target = moveTo === 'root' ? null : moveTo;
    if (target !== null) {
      if (!map.has(target)) throw new BadRequestException('That folder does not exist');
      if (subtree(id, map).has(target)) throw new BadRequestException('Contents cannot move into the folder being deleted');
      // The sub-folders move up under the target, so check each one still fits the depth limit.
      const without = new Map(map);
      without.delete(id); // heights are measured without the deleted folder
      for (const c of children) {
        const problem = moveProblem(c, target, without);
        if (problem) throw new BadRequestException(MOVE_MESSAGES[problem]);
      }
    }
    // The contents must land somewhere the caller may put them.
    if (!canEditIn(user, target, map)) throw new ForbiddenException('Choose a folder you can edit for the contents');
    await this.prisma.$transaction(async (tx) => {
      await tx.dashboard.updateMany({ where: { folderId: id }, data: { folderId: target } });
      await tx.folder.updateMany({ where: { parentId: id }, data: { parentId: target } });
      await tx.folder.delete({ where: { id } });
    });
    return { removed: id, moved: children.length + dashboards };
  }
}
