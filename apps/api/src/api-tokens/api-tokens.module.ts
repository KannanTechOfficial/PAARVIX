/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Global, Module } from '@nestjs/common';
import { ApiTokensService } from './api-tokens.service';

/**
 * Token sign-in, needed by the JwtAuthGuard in every module, so it is global.
 * It depends only on Prisma and roles, never on feature modules.
 */
@Global()
@Module({
  providers: [ApiTokensService],
  exports: [ApiTokensService],
})
export class ApiTokensCoreModule {}
