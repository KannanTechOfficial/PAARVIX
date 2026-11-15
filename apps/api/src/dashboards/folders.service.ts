/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { type AuthUser, can } from '../access/auth-user';
import { DashboardsService } from './dashboards.service';
import { MAX_FOLDER_DEPTH, chain, folderGrants, folderMap, moveProblem, subtree } from './folder-tree';

export interface FolderInput {
  name?: string;
  parentId?: string | null;
  roleIds?: string[];
}

const MOVE_MESSAGES: Record<string, string> = {
  'no-parent': 'That parent folder does not exist',
  cycle: 'A folder cannot go inside itself or one of its own folders',
  'too-deep': `Folders can be at most ${MAX_FOLDER_DEPTH} levels deep`,
};

/**
 * Folders hold dashboards and other folders. People who can edit dashboards manage folders and see them all.
 * Everyone else sees a folder when a role grant on it (or a folder above it) applies to them, or when it
 * leads to a dashboard they may open; the names of other folders are never sent.
 */
@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboards: DashboardsService,
  ) {}

  private all() {
    return this.prisma.folder.findMany({ include: { viewers: true }, orderBy: { name: 'asc' } });
  }

  private cleanName(raw: unknown): string {
    const name = (typeof raw === 'string' ? raw : '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (name.length < 1) throw new BadRequestException('A folder needs a name');
    return name;
  }

  async list(user: AuthUser) {
    const rows = await this.all();
    const map = folderMap(rows.map((f) => ({ id: f.id, parentId: f.parentId, roleIds: f.viewers.map((v) => v.roleId) })));
    const manager = can(user, 'dashboards:write');
    const dashboards = await this.dashboards.findAll(user);
    let shown: Set<string>;
    if (manager && !user.locked) {
      shown = new Set(map.keys());
    } else if (user.locked) {
      shown = new Set();
    } else {
      shown = new Set<string>();
      for (const f of map.values()) if (folderGrants(f.id, user.roleId, map)) shown.add(f.id);
      // Folders on the way to a visible dashboard are shown too, so it can be reached in the tree.
      for (const d of dashboards) for (const f of chain(d.folderId, map)) shown.add(f.id);
      for (const id of [...shown]) for (const f of chain(id, map)) shown.add(f.id);
    }
    const counts = new Map<string, number>();
    for (const d of dashboards) if (d.folderId) counts.set(d.folderId, (counts.get(d.folderId) ?? 0) + 1);
    return rows.filter((f) => shown.has(f.id)).map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parentId && shown.has(f.parentId) ? f.parentId : null,
      dashboardCount: counts.get(f.id) ?? 0,
      roleIds: manager ? f.viewers.map((v) => v.roleId) : undefined,
    }));
  }

  private async cleanRoles(roleIds: unknown): Promise<string[]> {
    if (roleIds === undefined) return [];
    if (!Array.isArray(roleIds) || roleIds.some((r) => typeof r !== 'string')) throw new BadRequestException('roleIds must be a list');
    const ids = [...new Set(roleIds as string[])];
    if ((await this.prisma.role.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown role');
    return ids;
  }

  private async mapOf() {
    const rows = await this.all();
    return { rows, map: folderMap(rows.map((f) => ({ id: f.id, parentId: f.parentId, roleIds: f.viewers.map((v) => v.roleId) }))) };
  }

  async create(input: FolderInput, user: AuthUser) {
    const name = this.cleanName(input?.name);
    const parentId = input.parentId ?? null;
    if (parentId !== null && typeof parentId !== 'string') throw new BadRequestException('parentId must be a folder id');
    const { map } = await this.mapOf();
    const problem = moveProblem(null, parentId, map);
    if (problem) throw new BadRequestException(MOVE_MESSAGES[problem]);
    const roleIds = await this.cleanRoles(input.roleIds);
    const f = await this.prisma.folder.create({
      data: { name, parentId, createdBy: user.id, viewers: { create: roleIds.map((roleId) => ({ roleId })) } },
      include: { viewers: true },
    });
    return { id: f.id, name: f.name, parentId: f.parentId, dashboardCount: 0, roleIds: f.viewers.map((v) => v.roleId) };
  }

  /** Rename, move under another folder (null for the top level), or change who may view. */
  async update(id: string, input: FolderInput) {
    const { map } = await this.mapOf();
    if (!map.has(id)) throw new NotFoundException('Folder not found');
    const data: { name?: string; parentId?: string | null } = {};
    if (input.name !== undefined) data.name = this.cleanName(input.name);
    if (input.parentId !== undefined) {
      if (input.parentId !== null && typeof input.parentId !== 'string') throw new BadRequestException('parentId must be a folder id');
      const problem = moveProblem(id, input.parentId, map);
      if (problem) throw new BadRequestException(MOVE_MESSAGES[problem]);
      data.parentId = input.parentId;
    }
    const roleIds = input.roleIds !== undefined ? await this.cleanRoles(input.roleIds) : null;
    const f = await this.prisma.$transaction(async (tx) => {
      await tx.folder.update({ where: { id }, data });
      if (roleIds) {
        await tx.folderRole.deleteMany({ where: { folderId: id } });
        await tx.folderRole.createMany({ data: roleIds.map((roleId) => ({ folderId: id, roleId })) });
      }
      return tx.folder.findUniqueOrThrow({ where: { id }, include: { viewers: true, _count: { select: { dashboards: true } } } });
    });
    return { id: f.id, name: f.name, parentId: f.parentId, dashboardCount: f._count.dashboards, roleIds: f.viewers.map((v) => v.roleId) };
  }

  /**
   * Deletes a folder. A folder with anything in it is only deleted when moveTo says where its dashboards and
   * folders go ("root" for the top level), so nothing is ever lost with it.
   */
  async remove(id: string, moveTo?: string) {
    const { map } = await this.mapOf();
    if (!map.has(id)) throw new NotFoundException('Folder not found');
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
    await this.prisma.$transaction(async (tx) => {
      await tx.dashboard.updateMany({ where: { folderId: id }, data: { folderId: target } });
      await tx.folder.updateMany({ where: { parentId: id }, data: { parentId: target } });
      await tx.folder.delete({ where: { id } });
    });
    return { removed: id, moved: children.length + dashboards };
  }
}
