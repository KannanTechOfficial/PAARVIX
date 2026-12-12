/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { ShareLinkInput } from '@paarvix/shared';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { SnapshotsService } from './snapshots.service';

/**
 * Taking, listing, opening and deleting snapshots. The body of a new snapshot carries only a name, an expiry
 * and filter values; the data is fetched on the server as the caller. Outside links reuse share links.
 */
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SnapshotsController {
  constructor(private readonly snapshots: SnapshotsService) {}

  @Post('dashboards/:id/snapshots')
  @RequirePermissions('dashboards:read')
  create(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.snapshots.create(id, body, user);
  }

  @Get('snapshots')
  @RequirePermissions('dashboards:read')
  list(@CurrentUser() user: AuthUser, @Query('dashboard') dashboard?: string) {
    return this.snapshots.list(user, typeof dashboard === 'string' && dashboard ? dashboard : undefined);
  }

  @Get('snapshots/:sid')
  @RequirePermissions('dashboards:read')
  get(@Param('sid') sid: string, @CurrentUser() user: AuthUser) {
    return this.snapshots.get(sid, user);
  }

  @Delete('snapshots/:sid')
  @RequirePermissions('dashboards:read')
  remove(@Param('sid') sid: string, @CurrentUser() user: AuthUser) {
    return this.snapshots.remove(sid, user);
  }

  /** Share links to a snapshot: the same power as sharing the live dashboard. */
  @Get('snapshots/:sid/links')
  @RequirePermissions('dashboards:write')
  links(@Param('sid') sid: string, @CurrentUser() user: AuthUser) {
    return this.snapshots.links(sid, user);
  }

  @Post('snapshots/:sid/links')
  @RequirePermissions('dashboards:write')
  createLink(@Param('sid') sid: string, @Body() body: ShareLinkInput, @CurrentUser() user: AuthUser) {
    return this.snapshots.createLink(sid, body ?? {}, user);
  }

  @Delete('snapshots/:sid/links/:linkId')
  @RequirePermissions('dashboards:write')
  revokeLink(@Param('sid') sid: string, @Param('linkId') linkId: string, @CurrentUser() user: AuthUser) {
    return this.snapshots.revokeLink(sid, linkId, user);
  }
}
