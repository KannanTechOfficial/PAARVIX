/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { AnyUser, PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { ApiTokensService } from './api-tokens.service';
import { ServiceAccountsService } from './service-accounts.service';
import { NoApiTokens } from './token-routes';

/** Personal API tokens: each person's own, made from the Your account page. Never with a token. */
@Controller('tokens')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@NoApiTokens()
export class PersonalTokensController {
  constructor(private readonly tokens: ApiTokensService) {}

  @Get()
  @AnyUser()
  list(@CurrentUser() user: AuthUser) {
    this.assertPerson(user);
    return this.tokens.list(user.id);
  }

  @Post()
  @AnyUser()
  create(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    this.assertPerson(user);
    return this.tokens.create(user.id, body, user);
  }

  @Delete(':id')
  @AnyUser()
  revoke(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.tokens.revoke(user.id, id);
  }

  private assertPerson(user: AuthUser) {
    if (user.isServiceAccount) throw new ForbiddenException();
  }
}

/** Who a token (or sign-in) acts as. Handy for checking a new token works. */
@Controller('whoami')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class WhoAmIController {
  @Get()
  @AnyUser()
  whoami(@CurrentUser() user: AuthUser) {
    return {
      id: user.id,
      name: user.name,
      email: user.isServiceAccount ? null : user.email,
      role: user.role,
      permissions: user.isSuperAdmin ? ['*'] : user.permissions,
      serviceAccount: !!user.isServiceAccount,
      token: user.apiToken ? { id: user.apiToken.id, readOnly: user.apiToken.readOnly } : null,
    };
  }
}

/** Service accounts and their tokens. Admins only, signed in; never with a token. */
@Controller('service-accounts')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@NoApiTokens()
export class ServiceAccountsController {
  constructor(
    private readonly accounts: ServiceAccountsService,
    private readonly tokens: ApiTokensService,
  ) {}

  @Get()
  @RequirePermissions('users:read')
  list() {
    return this.accounts.list();
  }

  @Post()
  @RequirePermissions('users:write')
  create(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.accounts.create(body, user);
  }

  @Patch(':id')
  @RequirePermissions('users:write')
  update(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.accounts.update(id, body, user);
  }

  @Delete(':id')
  @RequirePermissions('users:write')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.accounts.remove(id, user);
  }

  @Get(':id/tokens')
  @RequirePermissions('users:read')
  async listTokens(@Param('id') id: string) {
    const u = await this.accounts.get(id);
    return this.tokens.list(u.id);
  }

  @Post(':id/tokens')
  @RequirePermissions('users:write')
  async createToken(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    const u = await this.accounts.assertManageable(id, user);
    return this.tokens.create(u.id, body, user);
  }

  @Delete(':id/tokens/:tokenId')
  @RequirePermissions('users:write')
  async revokeToken(@Param('id') id: string, @Param('tokenId') tokenId: string) {
    const u = await this.accounts.get(id);
    return this.tokens.revoke(u.id, tokenId);
  }
}
