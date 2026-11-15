/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { safeFetch } from '../datasources/connectors/safe-fetch';

/** Private addresses an administrator allows for website checks, besides PAARVIX_REST_ALLOWED_HOSTS. */
export const UPTIME_ALLOW_VAR = 'PAARVIX_UPTIME_ALLOWED_HOSTS';
const MIN_INTERVAL = 30;
const MAX_INTERVAL = 24 * 3600;
const MAX_CHECKS = 200;
const TIMEOUT_MS = 15_000;
const KEEP_DAYS = 30;

export interface CheckInput {
  name?: string;
  url?: string;
  intervalSeconds?: number;
  enabled?: boolean;
}

export interface CheckOutcome {
  up: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  tlsExpiresAt: Date | null;
  error: string | null;
}

/**
 * Website checks: a request to each address on its own timer. Up means an answer below 400 within 15 seconds.
 * The same private-network guard as the REST connector applies.
 */
@Injectable()
export class UptimeService {
  private readonly logger = new Logger(UptimeService.name);
  private lastPrune = 0;

  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.websiteCheck.findMany({
      orderBy: { name: 'asc' },
      include: { results: { orderBy: { at: 'desc' }, take: 1 } },
    });
  }

  private clean(input: CheckInput, base?: { name: string; url: string; intervalSeconds: number; enabled: boolean }) {
    const name = String(input?.name ?? base?.name ?? '').trim();
    if (name.length < 1 || name.length > 100) throw new BadRequestException('Name must be 1 to 100 characters');
    const url = String(input?.url ?? base?.url ?? '').trim();
    try {
      const u = new URL(url);
      if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || url.length > 2000) throw new Error();
    } catch {
      throw new BadRequestException('Enter a full address starting with https:// or http://');
    }
    const intervalSeconds = Math.floor(Number(input?.intervalSeconds ?? base?.intervalSeconds ?? 60));
    if (!Number.isInteger(intervalSeconds) || intervalSeconds < MIN_INTERVAL || intervalSeconds > MAX_INTERVAL) {
      throw new BadRequestException(`Check every ${MIN_INTERVAL} seconds to 24 hours`);
    }
    const enabled = (input?.enabled ?? base?.enabled ?? true) !== false;
    return { name, url, intervalSeconds, enabled };
  }

  async create(input: CheckInput, userId: string) {
    if ((await this.prisma.websiteCheck.count()) >= MAX_CHECKS) throw new BadRequestException(`At most ${MAX_CHECKS} website checks`);
    return this.prisma.websiteCheck.create({ data: { ...this.clean(input), createdBy: userId, nextRunAt: new Date() } });
  }

  async update(id: string, input: CheckInput) {
    const c = await this.prisma.websiteCheck.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Website check not found');
    return this.prisma.websiteCheck.update({ where: { id }, data: { ...this.clean(input, c), nextRunAt: new Date() } });
  }

  async remove(id: string) {
    await this.prisma.websiteCheck.delete({ where: { id } }).catch(() => {
      throw new NotFoundException('Website check not found');
    });
    return { removed: id };
  }

  /** Calls the address once. Never throws: a failure is a "down" result with the reason. */
  async probe(url: string): Promise<CheckOutcome> {
    const started = Date.now();
    try {
      const res = await safeFetch(url, {
        method: 'GET', headers: { accept: '*/*' }, maxBytes: 1, timeoutMs: TIMEOUT_MS, maxRedirects: 5, allowHostsVar: UPTIME_ALLOW_VAR, headersOnly: true,
      });
      const tls = res.certValidTo ? new Date(res.certValidTo) : null;
      return {
        up: res.status >= 200 && res.status < 400,
        statusCode: res.status,
        latencyMs: Date.now() - started,
        tlsExpiresAt: tls && !Number.isNaN(tls.getTime()) ? tls : null,
        error: res.status >= 400 ? `The site answered ${res.status}` : null,
      };
    } catch (e) {
      const reason = e instanceof HttpException ? e.message : 'The check failed';
      return { up: false, statusCode: null, latencyMs: null, tlsExpiresAt: null, error: reason.slice(0, 300) };
    }
  }

  async runNow(id: string) {
    const c = await this.prisma.websiteCheck.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Website check not found');
    return this.record(c.id, await this.probe(c.url));
  }

  private record(checkId: string, o: CheckOutcome) {
    return this.prisma.websiteCheckResult.create({ data: { checkId, ...o } });
  }

  /** Checks that are due, a few at a time. Each is claimed by moving its next run, so two servers never both check it. */
  async runDue(limit = 20): Promise<number> {
    const now = new Date();
    const due = await this.prisma.websiteCheck.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, orderBy: { nextRunAt: 'asc' }, take: limit });
    const claimed: typeof due = [];
    for (const c of due) {
      const next = new Date(now.getTime() + c.intervalSeconds * 1000);
      const ok = await this.prisma.websiteCheck.updateMany({ where: { id: c.id, nextRunAt: c.nextRunAt }, data: { nextRunAt: next } });
      if (ok.count === 1) claimed.push(c);
    }
    await Promise.all(claimed.map(async (c) => this.record(c.id, await this.probe(c.url)).catch((e) => this.logger.warn(`Check ${c.id} not saved: ${(e as Error)?.name}`))));
    if (Date.now() - this.lastPrune > 3600_000) {
      this.lastPrune = Date.now();
      await this.prisma.websiteCheckResult.deleteMany({ where: { at: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } });
    }
    return claimed.length;
  }
}
