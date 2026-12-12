/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { SettingsModule } from '../settings/settings.module';
import { Module } from '@nestjs/common';
import { DashboardsController } from './dashboards.controller';
import { DashboardsService } from './dashboards.service';
import { FoldersController } from './folders.controller';
import { FoldersService } from './folders.service';
import { DatasourcesModule } from '../datasources/datasources.module';

@Module({
  imports: [DatasourcesModule, SettingsModule],
  controllers: [DashboardsController, FoldersController],
  providers: [DashboardsService, FoldersService],
  exports: [DashboardsService, FoldersService],
})
export class DashboardsModule {}
