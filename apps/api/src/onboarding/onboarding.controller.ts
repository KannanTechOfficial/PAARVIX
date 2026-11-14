/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { OnboardingService } from './onboarding.service';

@Controller('onboarding')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get('status')
  @RequirePermissions('dashboards:read')
  status() {
    return this.onboarding.status();
  }

  /** Needs everything the sample makes: a data source, saved queries and a dashboard. */
  @Post('sample')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('datasources:write', 'queries:write', 'dashboards:write')
  sample(@CurrentUser() user: AuthUser) {
    return this.onboarding.createSample(user);
  }
}
