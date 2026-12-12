/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser, can } from '../access/auth-user';
import { DashboardsService } from '../dashboards/dashboards.service';
import { FoldersService } from '../dashboards/folders.service';
import { QueriesService, type QueryKind, type RunInput } from '../queries/queries.service';

const MAX_RESULTS = 50;

/** Search across what the caller may see. Each list is filtered by the same rules as its own page. */
@Controller('search')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SearchController {
  constructor(
    private readonly dashboards: DashboardsService,
    private readonly folders: FoldersService,
    private readonly queries: QueriesService,
  ) {}

  @Get()
  @RequirePermissions('dashboards:read')
  async search(@CurrentUser() user: AuthUser, @Query('q') q?: string, @Query('tag') tag?: string) {
    const text = String(q ?? '').trim().slice(0, 100);
    const needle = text.toLowerCase();
    const [dashboards, folders, queries] = await Promise.all([
      this.dashboards.findAll(user, undefined, { q: text || undefined, tag: tag?.slice(0, 50) || undefined }),
      this.folders.list(user),
      can(user, 'datasources:query') ? this.queries.list(user) : Promise.resolve([]),
    ]);
    return {
      dashboards: dashboards.slice(0, MAX_RESULTS).map((d) => ({ id: d.id, title: d.title, slug: d.slug, folderId: d.folderId, tags: d.tags, updatedAt: d.updatedAt })),
      folders: tag ? [] : folders.filter((f) => !needle || f.name.toLowerCase().includes(needle)).slice(0, MAX_RESULTS).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
      queries: tag ? [] : queries.filter((x) => !needle || x.name.toLowerCase().includes(needle)).slice(0, MAX_RESULTS)
        .map((x) => ({ id: x.id, name: x.name, kind: x.kind, datasourceId: x.datasourceId })),
    };
  }
}

/** Runs a saved query by its id, as the caller, with their data-source access and row rules. */
@Controller('saved-queries')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SavedQueriesController {
  constructor(private readonly queries: QueriesService) {}

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('datasources:query')
  async run(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() body?: { time?: string }) {
    // Only queries the caller may see: their own, or shared ones on a source they may use.
    const q = (await this.queries.list(user)).find((x) => x.id === id);
    if (!q) throw new NotFoundException('Query not found');
    const kind = q.kind as QueryKind;
    const input: RunInput = {
      datasourceId: q.datasourceId,
      kind,
      sql: q.sql ?? undefined,
      spec: kind === 'builder' ? (q.querySpec as unknown as RunInput['spec']) : undefined,
      prom: kind === 'promql' ? (q.querySpec as unknown as RunInput['prom']) : undefined,
      time: typeof body?.time === 'string' ? body.time.slice(0, 40) : undefined,
    };
    return this.queries.run(input, user);
  }
}
