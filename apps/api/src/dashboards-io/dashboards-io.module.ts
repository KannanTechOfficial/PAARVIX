/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Module } from '@nestjs/common';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { DatasourcesModule } from '../datasources/datasources.module';
import { QueriesModule } from '../queries/queries.module';
import { DashboardsIoController } from './dashboards-io.controller';
import { DashboardsIoService } from './dashboards-io.service';

/** Dashboard JSON export and import. Kept apart from the dashboards module, which it uses only through its service. */
@Module({
  imports: [DashboardsModule, DatasourcesModule, QueriesModule],
  controllers: [DashboardsIoController],
  providers: [DashboardsIoService],
})
export class DashboardsIoModule {}
