/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import type { PlaylistInput } from '@paarvix/shared';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { PlaylistsService } from './playlists.service';

@Controller('playlists')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PlaylistsController {
  constructor(private readonly playlists: PlaylistsService) {}

  @Get()
  @RequirePermissions('dashboards:read')
  list(@CurrentUser() user: AuthUser) {
    return this.playlists.list(user);
  }

  @Get(':id')
  @RequirePermissions('dashboards:read')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.playlists.get(id, user);
  }

  /** The dashboards to rotate through, resolved for the caller: ones they cannot open are skipped. */
  @Get(':id/play')
  @RequirePermissions('dashboards:read')
  play(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.playlists.play(id, user);
  }

  @Post()
  @RequirePermissions('dashboards:write')
  create(@Body() body: PlaylistInput, @CurrentUser() user: AuthUser) {
    return this.playlists.create(body, user);
  }

  @Patch(':id')
  @RequirePermissions('dashboards:write')
  update(@Param('id') id: string, @Body() body: PlaylistInput, @CurrentUser() user: AuthUser) {
    return this.playlists.update(id, body, user);
  }

  @Delete(':id')
  @RequirePermissions('dashboards:write')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.playlists.remove(id, user);
  }
}
