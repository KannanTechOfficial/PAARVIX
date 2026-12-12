/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Controller, Delete, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { QueryCacheService } from './query-cache.service';

/** The admin's view of the query cache: how full it is, and a button to empty it. */
@Controller('cache')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class QueryCacheController {
  constructor(private readonly cache: QueryCacheService) {}

  @Get()
  @RequirePermissions('settings:write')
  stats() {
    return this.cache.stats();
  }

  @Delete()
  @RequirePermissions('settings:write')
  clear() {
    return this.cache.clear();
  }
}
