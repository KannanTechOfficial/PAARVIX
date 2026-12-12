/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { type ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ApiTokensService } from '../api-tokens/api-tokens.service';
import { bearerApiToken } from '../api-tokens/token-format';
import { NO_API_TOKENS_KEY, readOnlyAllows } from '../api-tokens/token-routes';

interface RequestLike {
  headers: Record<string, unknown>;
  method: string;
  ip?: string;
  routeOptions?: { url?: string };
  user?: unknown;
}

/**
 * Signs the request in. Two kinds of bearer token are accepted:
 * - a short-lived sign-in token from the web app (checked by the JWT strategy, with its session);
 * - an API token ("pvx_..."), acting as its owner with the owner's current role.
 * Either way the permissions guard then checks the route, so a token never does more than its owner.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private readonly tokens: ApiTokensService,
    private readonly reflector: Reflector,
  ) {
    super();
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestLike>();
    const raw = bearerApiToken(req.headers['authorization']);
    if (!raw) return (await super.canActivate(context)) as boolean;

    if (this.reflector.getAllAndOverride<boolean>(NO_API_TOKENS_KEY, [context.getHandler(), context.getClass()])) {
      throw new ForbiddenException('API tokens cannot be used here. Sign in to Paarvix instead.');
    }
    const user = await this.tokens.authenticate(raw, req.ip);
    if (user.apiToken?.readOnly && !readOnlyAllows(req.method, req.routeOptions?.url)) {
      throw new ForbiddenException('This API token is read-only');
    }
    req.user = user;
    return true;
  }
}
