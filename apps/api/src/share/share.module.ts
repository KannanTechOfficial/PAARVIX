/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Module } from '@nestjs/common';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { ShareAdminController, SharePublicController } from './share.controller';
import { ShareService } from './share.service';

@Module({
  imports: [DashboardsModule],
  controllers: [ShareAdminController, SharePublicController],
  providers: [ShareService],
  exports: [ShareService],
})
export class ShareModule {}
