/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { AnyUser, PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { TeamsService } from './teams.service';

/**
 * Routes marked AnyUser are also open to team admins, who need no role permission for their own team.
 * The service checks, on every call, that the caller manages the team or may see it.
 */
@Controller('teams')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  /** Names of every team, so they can be granted access; details only where the caller may see them. */
  @Get()
  @RequirePermissions('dashboards:read')
  list(@CurrentUser() user: AuthUser) {
    return this.teams.list(user);
  }

  /** People to choose from when adding a member or a folder grant. */
  @Get('people')
  @AnyUser()
  people(@Query('q') q: string | undefined, @CurrentUser() user: AuthUser) {
    return this.teams.searchPeople(q, user);
  }

  @Get(':id')
  @AnyUser()
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.teams.get(id, user);
  }

  @Post()
  @RequirePermissions('teams:write')
  create(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.teams.create(body, user);
  }

  @Patch(':id')
  @AnyUser()
  update(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.teams.update(id, body, user);
  }

  @Delete(':id')
  @RequirePermissions('teams:write')
  remove(@Param('id') id: string) {
    return this.teams.remove(id);
  }

  @Post(':id/members')
  @AnyUser()
  addMember(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.teams.addMember(id, body, user);
  }

  @Patch(':id/members/:userId')
  @AnyUser()
  updateMember(@Param('id') id: string, @Param('userId') userId: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.teams.updateMember(id, userId, body, user);
  }

  @Delete(':id/members/:userId')
  @AnyUser()
  removeMember(@Param('id') id: string, @Param('userId') userId: string, @CurrentUser() user: AuthUser) {
    return this.teams.removeMember(id, userId, user);
  }
}
