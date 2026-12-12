/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Global, Module } from '@nestjs/common';
import { QueryCacheController } from './query-cache.controller';
import { QueryCacheService } from './query-cache.service';

@Global()
@Module({
  controllers: [QueryCacheController],
  providers: [QueryCacheService],
  exports: [QueryCacheService],
})
export class QueryCacheModule {}
