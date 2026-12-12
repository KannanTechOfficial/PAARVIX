/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { DashboardsService, type DashboardInput } from './dashboards.service';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';

@Controller('dashboards')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class DashboardsController {
  constructor(private readonly dashboardsService: DashboardsService) {}

  /** ?asRole=<roleId> previews the list another role sees (managers only). */
  @Get()
  @RequirePermissions('dashboards:read')
  findAll(
    @CurrentUser() user: AuthUser, @Query('asRole') asRole?: string,
    @Query('folder') folder?: string, @Query('tag') tag?: string, @Query('q') q?: string, @Query('starred') starred?: string,
  ) {
    return this.dashboardsService.findAll(user, asRole || undefined, {
      folder: folder || undefined, tag: tag || undefined, q: q?.slice(0, 100) || undefined, starred: starred === '1' || starred === 'true',
    });
  }

  /** Moves stars a browser kept locally onto the server, once. */
  @Post('stars')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:read')
  importStars(@Body() body: { ids?: unknown }, @CurrentUser() user: AuthUser) {
    return this.dashboardsService.importStars(body?.ids, user);
  }

  @Put(':id/star')
  @RequirePermissions('dashboards:read')
  star(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.dashboardsService.setStar(id, user, true);
  }

  @Delete(':id/star')
  @RequirePermissions('dashboards:read')
  unstar(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.dashboardsService.setStar(id, user, false);
  }

  /**
   * Folder and tags only; does not touch the layout or its version.
   * Create, save, organise and delete are open to dashboards:read so folder grants (edit, admin) can apply;
   * the service checks the folder level, or dashboards:write / dashboards:delete, on every call.
   */
  @Patch(':id/organize')
  @RequirePermissions('dashboards:read')
  organize(@Param('id') id: string, @Body() body: { folderId?: string | null; tags?: string[] }, @CurrentUser() user: AuthUser) {
    return this.dashboardsService.organize(id, body ?? {}, user);
  }

  @Get(':id')
  @RequirePermissions('dashboards:read')
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser, @Query('asRole') asRole?: string, @Query('asUser') asUser?: string) {
    return this.dashboardsService.findById(id, user, asRole || undefined, asUser || undefined);
  }

  @Post(':id/panels/:panelId/data')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:read')
  panelData(
    @Param('id') id: string, @Param('panelId') panelId: string, @CurrentUser() user: AuthUser,
    @Query('asRole') asRole?: string, @Query('asUser') asUser?: string, @Body() body?: { filters?: unknown },
  ) {
    return this.dashboardsService.panelData(id, panelId, user, asRole || undefined, asUser || undefined, body?.filters);
  }

  /** The query inspector. Needs the right to run queries as well as to view; never available through share links. */
  @Post(':id/panels/:panelId/inspect')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:read', 'datasources:query')
  inspectPanel(@Param('id') id: string, @Param('panelId') panelId: string, @CurrentUser() user: AuthUser, @Body() body?: { filters?: unknown }) {
    return this.dashboardsService.inspectPanel(id, panelId, user, body?.filters);
  }

  @Post(':id/filters/:filterId/options')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:read')
  filterOptions(
    @Param('id') id: string, @Param('filterId') filterId: string, @CurrentUser() user: AuthUser,
    @Query('asRole') asRole?: string, @Query('asUser') asUser?: string, @Body() body?: { filters?: unknown },
  ) {
    return this.dashboardsService.filterOptions(id, filterId, user, asRole || undefined, asUser || undefined, body?.filters);
  }

  @Post()
  @RequirePermissions('dashboards:read')
  create(@Body() body: DashboardInput, @CurrentUser() user: AuthUser) {
    return this.dashboardsService.create(body, user);
  }

  @Put(':id')
  @RequirePermissions('dashboards:read')
  update(@Param('id') id: string, @Body() body: DashboardInput, @CurrentUser() user: AuthUser) {
    return this.dashboardsService.update(id, body, user);
  }

  @Delete(':id')
  @RequirePermissions('dashboards:read')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.dashboardsService.remove(id, user);
  }
}
