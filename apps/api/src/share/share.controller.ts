/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { ShareLinkInput } from '@paarvix/shared';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { ShareService } from './share.service';

/** Making and revoking links: for people who edit dashboards. */
@Controller('dashboards/:id/shares')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ShareAdminController {
  constructor(private readonly share: ShareService) {}

  @Get()
  @RequirePermissions('dashboards:write')
  list(@Param('id') id: string) {
    return this.share.list(id);
  }

  @Post()
  @RequirePermissions('dashboards:write')
  create(@Param('id') id: string, @Body() body: ShareLinkInput, @CurrentUser() user: AuthUser) {
    return this.share.create(id, body, user);
  }

  @Patch(':linkId')
  @RequirePermissions('dashboards:write')
  update(@Param('id') id: string, @Param('linkId') linkId: string, @Body() body: ShareLinkInput & { removePassword?: boolean }, @CurrentUser() user: AuthUser) {
    return this.share.update(id, linkId, body, user);
  }

  @Delete(':linkId')
  @RequirePermissions('dashboards:write')
  revoke(@Param('id') id: string, @Param('linkId') linkId: string) {
    return this.share.revoke(id, linkId);
  }
}

/**
 * Opening a link: no sign-in. The token is the only key. The page sends X-Paarvix-Parent when it is
 * shown inside a frame (the embedding site's address), and X-Paarvix-Share-Key after a password.
 */
@Controller('public/share/:token')
export class SharePublicController {
  constructor(private readonly share: ShareService) {}

  @Get()
  describe(@Param('token') token: string, @Req() req: FastifyRequest, @Headers('x-paarvix-parent') parent?: string, @Headers('x-paarvix-share-key') key?: string) {
    return this.share.describe(token, req.ip, parent, key);
  }

  @Post('unlock')
  @HttpCode(HttpStatus.OK)
  unlock(@Param('token') token: string, @Body() body: { password?: unknown }, @Req() req: FastifyRequest, @Headers('x-paarvix-parent') parent?: string) {
    return this.share.unlock(token, body?.password, req.ip, parent);
  }

  @Post('panels/:panelId/data')
  @HttpCode(HttpStatus.OK)
  panelData(
    @Param('token') token: string, @Param('panelId') panelId: string, @Body() body: { filters?: unknown }, @Req() req: FastifyRequest,
    @Headers('x-paarvix-parent') parent?: string, @Headers('x-paarvix-share-key') key?: string,
  ) {
    return this.share.panelData(token, panelId, body?.filters, req.ip, parent, key);
  }

  @Post('filters/:filterId/options')
  @HttpCode(HttpStatus.OK)
  filterOptions(
    @Param('token') token: string, @Param('filterId') filterId: string, @Body() body: { filters?: unknown }, @Req() req: FastifyRequest,
    @Headers('x-paarvix-parent') parent?: string, @Headers('x-paarvix-share-key') key?: string,
  ) {
    return this.share.filterOptions(token, filterId, body?.filters, req.ip, parent, key);
  }
}
