/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import type { ImportRequest } from '@paarvix/shared';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { DashboardsIoService, type ExportOptions } from './dashboards-io.service';

/**
 * Dashboards as code. Exporting reveals each panel's query, so it needs the same permission as editing.
 * The file travels as text and is checked by the shared zod schema.
 */
@Controller('dashboards/io')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class DashboardsIoController {
  constructor(private readonly io: DashboardsIoService) {}

  @Post('export')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:write')
  export(@Body() body: ExportOptions, @CurrentUser() user: AuthUser) {
    return this.io.export(user, body ?? {});
  }

  @Post('export/yaml')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:write')
  exportYaml(@Body() body: ExportOptions, @CurrentUser() user: AuthUser) {
    return this.io.exportYaml(user, body ?? {});
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:write')
  preview(@Body() body: { text?: string }, @CurrentUser() user: AuthUser) {
    return this.io.preview(user, body?.text);
  }

  @Post('import')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('dashboards:write')
  import(@Body() body: ImportRequest, @CurrentUser() user: AuthUser) {
    return this.io.import(user, body);
  }
}
