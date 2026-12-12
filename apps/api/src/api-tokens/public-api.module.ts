/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Module } from '@nestjs/common';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { QueriesModule } from '../queries/queries.module';
import { PersonalTokensController, ServiceAccountsController, WhoAmIController } from './api-tokens.controller';
import { SavedQueriesController, SearchController } from './public-api.controller';
import { ServiceAccountsService } from './service-accounts.service';

/** Service accounts, personal tokens, and the few routes added for the public API (search, run a saved query, whoami). */
@Module({
  imports: [DashboardsModule, QueriesModule],
  controllers: [PersonalTokensController, ServiceAccountsController, WhoAmIController, SearchController, SavedQueriesController],
  providers: [ServiceAccountsService],
})
export class PublicApiModule {}
