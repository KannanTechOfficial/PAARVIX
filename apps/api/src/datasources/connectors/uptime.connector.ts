/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable } from '@nestjs/common';
import type { QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';
import { PrismaService } from '../../prisma/prisma.service';
import type { Connector } from './connector';
import { runMemoryQuery, toMemoryTable } from './memory-query';

const DAY = 86_400_000;
const MAX_RESULTS = 20_000;

/**
 * The built-in website checks (see the uptime module) as a data source with two tables:
 * - checks: each website's latest status, response time, certificate days left and uptime over 24 hours.
 * - results: every check over the last 24 hours, oldest first.
 * Nothing to configure; the checks themselves are managed on the Website checks page.
 */
@Injectable()
export class UptimeConnector implements Connector {
  readonly type = 'uptime' as const;
  readonly capabilities = { supportsRawSql: false, supportsWrite: false as const };
  readonly secretFields: string[] = [];

  constructor(private readonly prisma: PrismaService) {}

  validateConfig(): Record<string, unknown> {
    return {};
  }

  async testConnection(): Promise<void> {
    await this.prisma.websiteCheck.count();
  }

  async discoverSchema(): Promise<TableSchema[]> {
    return [
      {
        name: 'checks',
        columns: [
          { name: 'name', type: 'text' }, { name: 'url', type: 'text' }, { name: 'status', type: 'text' }, { name: 'up', type: 'number' },
          { name: 'status_code', type: 'number' }, { name: 'latency_ms', type: 'number' }, { name: 'tls_days_left', type: 'number' },
          { name: 'uptime_24h', type: 'number' }, { name: 'last_checked', type: 'date' }, { name: 'error', type: 'text' },
        ],
      },
      {
        name: 'results',
        columns: [
          { name: 'time', type: 'date' }, { name: 'name', type: 'text' }, { name: 'up', type: 'number' },
          { name: 'status_code', type: 'number' }, { name: 'latency_ms', type: 'number' },
        ],
      },
    ];
  }

  async query(_ds: unknown, spec: QuerySpec, ctx: SecurityContext): Promise<QueryResult> {
    const since = new Date(Date.now() - DAY);
    if (spec.table === 'results') {
      const rows = await this.prisma.websiteCheckResult.findMany({
        where: { at: { gte: since } },
        orderBy: { at: 'asc' },
        take: MAX_RESULTS,
        include: { check: { select: { name: true } } },
      });
      const items = rows.map((r) => ({ time: r.at.toISOString(), name: r.check.name, up: r.up ? 1 : 0, status_code: r.statusCode, latency_ms: r.latencyMs }));
      return runMemoryQuery(toMemoryTable('results', items), spec, ctx);
    }
    if (spec.table !== 'checks') throw new BadRequestException('Unknown table');
    const checks = await this.prisma.websiteCheck.findMany({ orderBy: { name: 'asc' } });
    const counts = await this.prisma.websiteCheckResult.groupBy({ by: ['checkId', 'up'], where: { at: { gte: since } }, _count: { _all: true } });
    const items = await Promise.all(checks.map(async (c) => {
      const last = await this.prisma.websiteCheckResult.findFirst({ where: { checkId: c.id }, orderBy: { at: 'desc' } });
      const mine = counts.filter((x) => x.checkId === c.id);
      const total = mine.reduce((n, x) => n + x._count._all, 0);
      const ups = mine.filter((x) => x.up).reduce((n, x) => n + x._count._all, 0);
      return {
        name: c.name,
        url: c.url,
        status: !c.enabled ? 'Paused' : !last ? 'Waiting' : last.up ? 'Up' : 'Down',
        up: last ? (last.up ? 1 : 0) : null,
        status_code: last?.statusCode ?? null,
        latency_ms: last?.latencyMs ?? null,
        tls_days_left: last?.tlsExpiresAt ? Math.floor((last.tlsExpiresAt.getTime() - Date.now()) / DAY) : null,
        uptime_24h: total ? Math.round((ups / total) * 10000) / 100 : null,
        last_checked: last?.at.toISOString() ?? null,
        error: last?.error ?? '',
      };
    }));
    return runMemoryQuery(toMemoryTable('checks', items), spec, ctx);
  }
}
