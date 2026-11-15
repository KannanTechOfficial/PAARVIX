/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { type PlaylistItem, type PlaylistPlay, cleanPlaylistInput, resolvePlaylist } from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import { type AuthUser, can } from '../access/auth-user';
import { DashboardsService } from '../dashboards/dashboards.service';
import { subtree } from '../dashboards/folder-tree';

interface Row { id: string; name: string; intervalSeconds: number; items: unknown; createdBy: string; updatedAt: Date }

/**
 * Playlists rotate dashboards full screen. Anyone who can read dashboards may list and play them; the
 * dashboards are resolved for the person playing, so anything they may not open is skipped. Only people
 * who edit dashboards create and change playlists, and only they see the raw items (tags, folder and
 * dashboard ids), so a viewer learns nothing about dashboards they cannot open.
 */
@Injectable()
export class PlaylistsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboards: DashboardsService,
  ) {}

  private itemsOf(row: Row): PlaylistItem[] {
    const c = cleanPlaylistInput({ name: row.name, items: row.items });
    return c.ok ? (c.value.items ?? []) : [];
  }

  private view(row: Row, user: AuthUser) {
    const manager = can(user, 'dashboards:write') && !user.locked;
    const items = this.itemsOf(row);
    return {
      id: row.id,
      name: row.name,
      intervalSeconds: row.intervalSeconds,
      itemCount: items.length,
      items: manager ? items : undefined,
      updatedAt: row.updatedAt,
      canEdit: manager,
    };
  }

  private clean(raw: unknown, partial: boolean) {
    const c = cleanPlaylistInput(raw, partial);
    if (!c.ok) throw new BadRequestException(c.error);
    return c.value;
  }

  async list(user: AuthUser) {
    if (user.locked) return []; // a locked role sees its home dashboard and nothing else
    const rows = await this.prisma.playlist.findMany({ orderBy: { name: 'asc' } });
    return rows.map((r) => this.view(r, user));
  }

  private async load(id: string, user: AuthUser) {
    const row = user.locked ? null : await this.prisma.playlist.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Playlist not found');
    return row;
  }

  async get(id: string, user: AuthUser) {
    return this.view(await this.load(id, user), user);
  }

  async create(raw: unknown, user: AuthUser) {
    const v = this.clean(raw, false);
    const row = await this.prisma.playlist.create({
      data: { name: v.name!, intervalSeconds: v.intervalSeconds!, items: (v.items ?? []) as unknown as Prisma.InputJsonValue, createdBy: user.id },
    });
    return this.view(row, user);
  }

  async update(id: string, raw: unknown, user: AuthUser) {
    await this.load(id, user);
    const v = this.clean(raw, true);
    const row = await this.prisma.playlist.update({
      where: { id },
      data: {
        ...(v.name !== undefined ? { name: v.name } : {}),
        ...(v.intervalSeconds !== undefined ? { intervalSeconds: v.intervalSeconds } : {}),
        ...(v.items !== undefined ? { items: v.items as unknown as Prisma.InputJsonValue } : {}),
      },
    });
    return this.view(row, user);
  }

  async remove(id: string, user: AuthUser) {
    await this.load(id, user);
    await this.prisma.playlist.delete({ where: { id } });
    return { removed: id };
  }

  /** The dashboards to show, in order, from those this person may open. Built-in template screens are left out. */
  async play(id: string, user: AuthUser): Promise<PlaylistPlay> {
    const row = await this.load(id, user);
    const [visible, folders] = await Promise.all([this.dashboards.findAll(user), this.dashboards.folderMap()]);
    const playable = visible.filter((d) => !d.template).map((d) => ({ id: d.id, title: d.title, folderId: d.folderId, tags: d.tags }));
    const slides = resolvePlaylist(this.itemsOf(row), row.intervalSeconds, playable, (f) => (folders.has(f) ? subtree(f, folders) : new Set()));
    return { id: row.id, name: row.name, intervalSeconds: row.intervalSeconds, slides };
  }
}
