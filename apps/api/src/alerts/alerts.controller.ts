/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/auth.guard';
import { AnyUser, PermissionsGuard, RequirePermissions } from '../access/permissions.guard';
import { type AuthUser, CurrentUser } from '../access/auth-user';
import { AlertsService, type RuleInput } from './alerts.service';
import { EMAIL, MailerService, type PublicSmtp } from './mailer.service';

/** Email alerts on saved queries. Community feature: no licence check. */
@Controller('alerts')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AlertsController {
  constructor(
    private readonly alerts: AlertsService,
    private readonly mailer: MailerService,
  ) {}

  // SMTP settings belong to the Super Admin alone: the password can send mail as the organisation.
  private superAdmin(user: AuthUser) {
    if (!user.isSuperAdmin) throw new ForbiddenException('Only a Super Admin can change email settings');
  }

  @Get('smtp')
  @AnyUser()
  smtp(@CurrentUser() user: AuthUser) {
    this.superAdmin(user);
    return this.mailer.get();
  }

  @Put('smtp')
  @AnyUser()
  saveSmtp(@Body() body: Partial<PublicSmtp> & { password?: string; clearPassword?: boolean }, @CurrentUser() user: AuthUser) {
    this.superAdmin(user);
    return this.mailer.save(body ?? {});
  }

  @Post('smtp/test')
  @HttpCode(HttpStatus.OK)
  @AnyUser()
  async testSmtp(@Body() body: { to?: string }, @CurrentUser() user: AuthUser) {
    this.superAdmin(user);
    const to = String(body?.to ?? user.email).trim();
    if (!EMAIL.test(to)) throw new BadRequestException('Enter an email address to send the test to');
    await this.mailer.send({
      to: [to],
      subject: '[Paarvix] Test email',
      text: 'Email from Paarvix works. Alerts will arrive like this.',
      html: '<p style="font-family:Inter,Arial,sans-serif">Email from Paarvix works. Alerts will arrive like this.</p>',
    });
    return { sent: to };
  }

  @Get()
  @RequirePermissions('alerts:write')
  list(@CurrentUser() user: AuthUser) {
    return this.alerts.list(user);
  }

  @Get('history')
  @RequirePermissions('alerts:write')
  history(@CurrentUser() user: AuthUser, @Query('ruleId') ruleId?: string) {
    return this.alerts.history(user, ruleId || undefined);
  }

  @Post()
  @RequirePermissions('alerts:write', 'datasources:query')
  create(@Body() body: RuleInput, @CurrentUser() user: AuthUser) {
    return this.alerts.create(body, user);
  }

  @Patch(':id')
  @RequirePermissions('alerts:write', 'datasources:query')
  update(@Param('id') id: string, @Body() body: RuleInput, @CurrentUser() user: AuthUser) {
    return this.alerts.update(id, body, user);
  }

  @Delete(':id')
  @RequirePermissions('alerts:write')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.remove(id, user);
  }

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('alerts:write', 'datasources:query')
  run(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.runNow(id, user);
  }
}
