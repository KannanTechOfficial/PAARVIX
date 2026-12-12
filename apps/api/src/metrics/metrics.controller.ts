/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Controller, ForbiddenException, Get, Logger, NotFoundException, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { PrismaService } from '../prisma/prisma.service';
import { MIN_METRICS_TOKEN, metricsAccess } from './metrics-access';
import { MetricsService } from './metrics.service';

/**
 * Prometheus scrape endpoint, /api/metrics. Not behind sign-in: it has its own switch and token
 * (see metrics-access.ts and docs/guide/self-monitoring.md). It shows counts and timings only, never data.
 */
@Controller('metrics')
export class MetricsController {
  private readonly logger = new Logger(MetricsController.name);

  constructor(
    private readonly metrics: MetricsService,
    private readonly prisma: PrismaService,
  ) {
    const token = process.env.PAARVIX_METRICS_TOKEN?.trim();
    if (token && token.length < MIN_METRICS_TOKEN) {
      this.logger.warn(`PAARVIX_METRICS_TOKEN is shorter than ${MIN_METRICS_TOKEN} characters, so /api/metrics stays off`);
    }
  }

  @Get()
  async scrape(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<string> {
    const access = metricsAccess(process.env, req.ip, req.headers.authorization);
    if (access === 'off') throw new NotFoundException();
    if (access === 'unauthorised') throw new UnauthorizedException('A valid metrics token is required');
    if (access === 'forbidden') throw new ForbiddenException('Metrics are available from this machine only');
    await this.countSessions();
    reply.header('Content-Type', this.metrics.registry.contentType);
    reply.header('Cache-Control', 'no-store');
    return this.metrics.registry.metrics();
  }

  private async countSessions() {
    try {
      const now = new Date();
      const n = await this.prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: now }, maxExpiresAt: { gt: now } } });
      this.metrics.activeSessions.set(n);
    } catch {
      /* the database is down: the gauge keeps its last value, and the health check says why */
    }
  }
}
