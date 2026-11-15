/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { FoldersService, type FolderInput } from './folders.service';

@Controller('folders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Get()
  @RequirePermissions('dashboards:read')
  list(@CurrentUser() user: AuthUser) {
    return this.folders.list(user);
  }

  @Post()
  @RequirePermissions('dashboards:write')
  create(@Body() body: FolderInput, @CurrentUser() user: AuthUser) {
    return this.folders.create(body ?? {}, user);
  }

  @Patch(':id')
  @RequirePermissions('dashboards:write')
  update(@Param('id') id: string, @Body() body: FolderInput) {
    return this.folders.update(id, body ?? {});
  }

  /** ?moveTo=<folder id>|root moves the contents first; without it only an empty folder is deleted. */
  @Delete(':id')
  @RequirePermissions('dashboards:delete')
  remove(@Param('id') id: string, @Query('moveTo') moveTo?: string) {
    return this.folders.remove(id, moveTo || undefined);
  }
}
