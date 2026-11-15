/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy, Param, Patch, Post, UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { type CheckInput, UptimeService } from './uptime.service';

const TICK_MS = 15_000;

/** Website checks are managed by the people who manage data sources; their results are read through the uptime data source. */
@Controller('uptime/checks')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class UptimeController {
  constructor(private readonly uptime: UptimeService) {}

  @Get()
  @RequirePermissions('datasources:read')
  list() {
    return this.uptime.list();
  }

  @Post()
  @RequirePermissions('datasources:write')
  create(@Body() body: CheckInput, @CurrentUser() user: AuthUser) {
    return this.uptime.create(body, user.id);
  }

  @Patch(':id')
  @RequirePermissions('datasources:write')
  update(@Param('id') id: string, @Body() body: CheckInput) {
    return this.uptime.update(id, body);
  }

  @Delete(':id')
  @RequirePermissions('datasources:write')
  remove(@Param('id') id: string) {
    return this.uptime.remove(id);
  }

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('datasources:write')
  run(@Param('id') id: string) {
    return this.uptime.runNow(id);
  }
}

/** Lite-mode timer in the API process, like the alert scheduler. PAARVIX_UPTIME_SCHEDULER=off stops it. */
@Injectable()
export class UptimeScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(UptimeScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly uptime: UptimeService) {}

  onApplicationBootstrap() {
    if (process.env.PAARVIX_UPTIME_SCHEDULER === 'off') return this.logger.log('Website checks are off');
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.uptime.runDue();
    } catch (e) {
      this.logger.warn(`Website checks skipped: ${(e as Error)?.message?.slice(0, 120)}`);
    } finally {
      this.running = false;
    }
  }
}

@Module({
  controllers: [UptimeController],
  providers: [UptimeService, UptimeScheduler],
})
export class UptimeModule {}
