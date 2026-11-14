/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Module } from '@nestjs/common';
import { DatasourcesModule } from '../datasources/datasources.module';
import { AlertsController } from './alerts.controller';
import { AlertsScheduler } from './alerts.scheduler';
import { AlertsService } from './alerts.service';
import { MailerService } from './mailer.service';

@Module({
  imports: [DatasourcesModule],
  controllers: [AlertsController],
  providers: [AlertsService, AlertsScheduler, MailerService],
  exports: [MailerService],
})
export class AlertsModule {}
