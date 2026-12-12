/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { type QuerySpec, autoStepMs, resolveTimeRange } from '@paarvix/shared';
import { bindPromFilters } from '../dashboards/filters';
import type { AlertRule } from '@prisma/client';
import { type AuthUser, can, toSecurityContext } from '../access/auth-user';
import { RolesService } from '../access/roles.service';
import { DatasourcesService } from '../datasources/datasources.service';
import { PrismaService } from '../prisma/prisma.service';
import { nextCron, parseCron } from './cron';
import { EMAIL, html, MailerService } from './mailer.service';
import { MetricsService } from '../metrics/metrics.service';

const CONDITIONS = ['threshold', 'change', 'nodata'] as const;
const OPERATORS = ['gt', 'lt', 'eq'] as const;
const OP_TEXT: Record<string, string> = { gt: 'is above', lt: 'is below', eq: 'equals' };
const MIN_INTERVAL = 1;
const MAX_FOR = 24 * 60;
const MAX_INTERVAL = 7 * 24 * 60;
const MAX_RECIPIENTS = 20;
const KEEP_EVENTS = 200;

export interface RuleInput {
  name?: string;
  queryId?: string;
  condition?: string;
  column?: string;
  operator?: string;
  threshold?: number | null;
  changePercent?: number | null;
  scheduleKind?: string;
  intervalMinutes?: number;
  cron?: string | null;
  recipients?: string[] | string;
  cooldownMinutes?: number;
  forMinutes?: number;
  enabled?: boolean;
}

export interface Evaluation {
  state: 'ok' | 'pending' | 'firing' | 'error';
  value: number | null;
  message: string;
  emailed: string[];
}

const finite = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** `dd-MM-yyyy HH:mm` in server time, the format Paarvix shows everywhere. */
function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly datasources: DatasourcesService,
    private readonly roles: RolesService,
    private readonly mailer: MailerService,
    @Optional() private readonly metrics?: MetricsService,
  ) {}

  // ---------- rules ----------

  /** Own rules; a Super Admin sees everyone's. */
  list(user: AuthUser) {
    return this.prisma.alertRule.findMany({
      where: user.isSuperAdmin ? {} : { createdBy: user.id },
      orderBy: { createdAt: 'desc' },
      include: { query: { select: { name: true } }, owner: { select: { name: true } } },
    });
  }

  private async owned(id: string, user: AuthUser) {
    const rule = await this.prisma.alertRule.findUnique({ where: { id } });
    if (!rule || (rule.createdBy !== user.id && !user.isSuperAdmin)) throw new NotFoundException('Alert not found');
    return rule;
  }

  /** The person may watch a query they own, or a shared one on a source they may use. */
  private async usableQuery(queryId: string, user: AuthUser) {
    const q = await this.prisma.query.findUnique({ where: { id: String(queryId ?? '') } });
    if (!q || (q.createdBy !== user.id && q.visibility !== 'shared')) throw new BadRequestException('Choose a saved query');
    await this.datasources.assertCanUse(q.datasourceId, user);
    return q;
  }

  private clean(input: RuleInput, base?: AlertRule) {
    const get = <K extends keyof RuleInput>(k: K, fallback: unknown) => (input[k] !== undefined ? input[k] : fallback);
    const name = String(get('name', base?.name) ?? '').trim();
    if (name.length < 2 || name.length > 100) throw new BadRequestException('Name must be 2 to 100 characters');

    const condition = String(get('condition', base?.condition) ?? '');
    if (!CONDITIONS.includes(condition as (typeof CONDITIONS)[number])) throw new BadRequestException('Choose when the alert fires');
    const column = String(get('column', base?.column) ?? '').trim().slice(0, 200);
    const operator = String(get('operator', base?.operator) ?? 'gt');
    if (!OPERATORS.includes(operator as (typeof OPERATORS)[number])) throw new BadRequestException('Choose above, below or equals');
    const threshold = finite(get('threshold', base?.threshold));
    const changePercent = finite(get('changePercent', base?.changePercent));
    if (condition === 'threshold' && threshold === null) throw new BadRequestException('Enter the threshold number');
    if (condition === 'change' && (changePercent === null || changePercent <= 0)) throw new BadRequestException('Enter a percentage change above 0');

    const scheduleKind = get('scheduleKind', base?.scheduleKind) === 'cron' ? 'cron' : 'interval';
    const intervalMinutes = Math.floor(Number(get('intervalMinutes', base?.intervalMinutes ?? 60)));
    if (scheduleKind === 'interval' && (!Number.isInteger(intervalMinutes) || intervalMinutes < MIN_INTERVAL || intervalMinutes > MAX_INTERVAL)) {
      throw new BadRequestException(`Check every ${MIN_INTERVAL} to ${MAX_INTERVAL} minutes`);
    }
    const cron = scheduleKind === 'cron' ? String(get('cron', base?.cron) ?? '').trim() : null;
    if (cron !== null) nextCron(parseCron(cron), new Date()); // throws for a bad or impossible schedule

    const raw = get('recipients', base?.recipients) ?? [];
    const list = (Array.isArray(raw) ? raw : String(raw).split(/[\s,;]+/)).map((r) => String(r).trim().toLowerCase()).filter(Boolean);
    const recipients = [...new Set(list)];
    if (!recipients.length) throw new BadRequestException('Add at least one email address');
    if (recipients.length > MAX_RECIPIENTS) throw new BadRequestException(`At most ${MAX_RECIPIENTS} recipients`);
    const bad = recipients.find((r) => !EMAIL.test(r));
    if (bad) throw new BadRequestException(`${bad.slice(0, 80)} is not an email address`);

    const cooldownMinutes = Math.floor(Number(get('cooldownMinutes', base?.cooldownMinutes ?? 60)));
    if (!Number.isInteger(cooldownMinutes) || cooldownMinutes < 0 || cooldownMinutes > 30 * 24 * 60) throw new BadRequestException('Cooldown must be 0 to 43200 minutes');
    const forMinutes = Math.floor(Number(get('forMinutes', base?.forMinutes ?? 0)));
    if (!Number.isInteger(forMinutes) || forMinutes < 0 || forMinutes > MAX_FOR) throw new BadRequestException(`"For" must be 0 to ${MAX_FOR} minutes`);
    const enabled = get('enabled', base?.enabled ?? true) !== false;

    return { name, condition, column, operator, threshold, changePercent, scheduleKind, intervalMinutes: scheduleKind === 'interval' ? intervalMinutes : 60, cron, recipients, cooldownMinutes, forMinutes, enabled };
  }

  private nextRun(rule: { scheduleKind: string; intervalMinutes: number; cron: string | null }, from = new Date()): Date {
    if (rule.scheduleKind === 'cron' && rule.cron) return nextCron(parseCron(rule.cron), from);
    return new Date(from.getTime() + rule.intervalMinutes * 60_000);
  }

  async create(input: RuleInput, user: AuthUser) {
    const q = await this.usableQuery(String(input?.queryId ?? ''), user);
    const data = this.clean(input ?? {});
    // The first check runs on the next scheduler tick, so a mistake shows up quickly.
    return this.prisma.alertRule.create({ data: { ...data, queryId: q.id, createdBy: user.id, nextRunAt: new Date() } });
  }

  async update(id: string, input: RuleInput, user: AuthUser) {
    const rule = await this.owned(id, user);
    if (input?.queryId !== undefined && input.queryId !== rule.queryId) await this.usableQuery(input.queryId, user);
    const data = this.clean(input ?? {}, rule);
    const changed = data.condition !== rule.condition || data.column !== rule.column || (input.queryId ?? rule.queryId) !== rule.queryId;
    return this.prisma.alertRule.update({
      where: { id },
      data: {
        ...data,
        queryId: input.queryId ?? rule.queryId,
        nextRunAt: this.nextRun(data),
        // A different question starts fresh: the old value and state belong to the old one.
        ...(changed && { lastValue: null, state: 'ok', lastNotifiedAt: null, lastError: null, pendingSince: null }),
      },
    });
  }

  async remove(id: string, user: AuthUser) {
    await this.owned(id, user);
    await this.prisma.alertRule.delete({ where: { id } });
    return { removed: id };
  }

  async history(user: AuthUser, ruleId?: string) {
    if (ruleId) await this.owned(ruleId, user);
    return this.prisma.alertEvent.findMany({
      where: { ...(ruleId ? { ruleId } : {}), ...(user.isSuperAdmin ? {} : { rule: { createdBy: user.id } }) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { rule: { select: { name: true } } },
    });
  }

  async runNow(id: string, user: AuthUser): Promise<Evaluation> {
    const rule = await this.owned(id, user);
    return this.evaluate(rule);
  }

  // ---------- evaluation ----------

  /** Due rules, oldest first. Each is claimed by moving its next run forward, so two servers never run one twice. */
  async runDue(limit = 20): Promise<number> {
    const due = await this.prisma.alertRule.findMany({ where: { enabled: true, nextRunAt: { lte: new Date() } }, orderBy: { nextRunAt: 'asc' }, take: limit });
    let ran = 0;
    for (const rule of due) {
      let next: Date;
      try {
        next = this.nextRun(rule);
      } catch {
        next = new Date(Date.now() + 24 * 60 * 60_000);
      }
      const claimed = await this.prisma.alertRule.updateMany({ where: { id: rule.id, nextRunAt: rule.nextRunAt }, data: { nextRunAt: next } });
      if (claimed.count !== 1) continue;
      await this.evaluate(rule).catch((e) => this.logger.error(`Alert ${rule.id} failed: ${(e as Error)?.name}`));
      ran++;
    }
    return ran;
  }

  /** The number checked: the first row's value in `column`, or the number of rows when no column is chosen. */
  private async measure(rule: AlertRule, owner: AuthUser): Promise<{ rows: number; value: number | null }> {
    const q = await this.prisma.query.findUnique({ where: { id: rule.queryId } });
    if (!q) throw new BadRequestException('The saved query was removed');
    if (q.createdBy !== owner.id && q.visibility !== 'shared') throw new ForbiddenException('The saved query is no longer shared with the alert owner');
    // The owner's own access and row rules, exactly as if they ran the query themselves.
    await this.datasources.assertCanUse(q.datasourceId, owner);
    const ctx = toSecurityContext(owner);
    let result;
    if (q.kind === 'promql') {
      // Measured now, over the last hour for range queries; the first row's value is checked like any other query.
      const range = resolveTimeRange('1h')!;
      const stepMs = autoStepMs(range.to - range.from, 1000);
      result = await this.datasources.promql(q.datasourceId, bindPromFilters(q.sql ?? '', [], {}, stepMs, true), { ...(q.querySpec as object), mode: 'instant' }, { ...range, stepMs }, ctx);
    } else if (q.kind === 'sql') {
      result = await this.datasources.query(q.datasourceId, q.sql ?? '', [], ctx);
    } else {
      result = await this.datasources.data(q.datasourceId, q.querySpec as unknown as QuerySpec, ctx);
    }
    if (!rule.column) return { rows: result.rows.length, value: result.rows.length };
    if (result.rows.length && !result.fields.includes(rule.column)) throw new BadRequestException(`The query no longer returns the column "${rule.column}"`);
    return { rows: result.rows.length, value: finite(result.rows[0]?.[rule.column]) };
  }

  private describe(rule: AlertRule, value: number | null, previous: number | null): string {
    const what = rule.column ? `"${rule.column}"` : 'The number of rows';
    const shown = value === null ? 'empty' : value.toLocaleString('en-IN');
    if (rule.condition === 'nodata') return 'The query returned no rows.';
    if (rule.condition === 'change') return `${what} changed from ${previous?.toLocaleString('en-IN') ?? 'empty'} to ${shown}, more than ${rule.changePercent}%.`;
    return `${what} is ${shown}, which ${OP_TEXT[rule.operator]} ${rule.threshold?.toLocaleString('en-IN')}.`;
  }

  private firing(rule: AlertRule, rows: number, value: number | null): boolean {
    if (rule.condition === 'nodata') return rows === 0;
    if (value === null) return false;
    if (rule.condition === 'change') {
      const prev = rule.lastValue;
      if (prev === null) return false; // the first run has nothing to compare with
      if (prev === 0) return value !== 0;
      return (Math.abs(value - prev) / Math.abs(prev)) * 100 >= (rule.changePercent ?? Infinity);
    }
    const t = rule.threshold ?? 0;
    return rule.operator === 'gt' ? value > t : rule.operator === 'lt' ? value < t : value === t;
  }

  private async email(rule: AlertRule, resolved: boolean, message: string): Promise<void> {
    const base = (process.env.PUBLIC_URL ?? '').replace(/\/+$/, '');
    const link = base ? `${base}/alerts` : '';
    const subject = `[Paarvix] ${resolved ? 'Back to normal' : 'Alert'}: ${rule.name}`.replace(/[\r\n]+/g, ' ').slice(0, 200);
    const lines = [resolved ? `"${rule.name}" is back to normal.` : `"${rule.name}" fired.`, message, `Checked at ${stamp(new Date())}.`, ...(link ? [`Open: ${link}`] : [])];
    await this.mailer.send({
      to: rule.recipients,
      subject,
      text: lines.join('\n\n'),
      html: `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#0f172a">${lines.map((l) => `<p>${html(l)}</p>`).join('')}<p style="color:#64748b;font-size:12px">Paarvix: see your data clearly.</p></div>`,
    });
  }

  private async event(ruleId: string, status: string, value: number | null, message: string, sentTo: string[] = []) {
    await this.prisma.alertEvent.create({ data: { ruleId, status, value, message: message.slice(0, 1000), sentTo } });
    const old = await this.prisma.alertEvent.findMany({ where: { ruleId }, orderBy: { createdAt: 'desc' }, skip: KEEP_EVENTS, select: { id: true } });
    if (old.length) await this.prisma.alertEvent.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  }

  /** Runs one rule now: measure as the owner, compare, email on a change of state or after the cooldown, record it. */
  async evaluate(rule: AlertRule): Promise<Evaluation> {
    const now = new Date();
    const owner = await this.roles.resolve(rule.createdBy);
    let rows: number;
    let value: number | null;
    try {
      if (!owner || !can(owner, 'datasources:query') || !can(owner, 'alerts:write')) {
        throw new ForbiddenException('The owner of this alert can no longer run queries');
      }
      ({ rows, value } = await this.measure(rule, owner));
    } catch (e) {
      const message = e instanceof HttpException ? String((e.getResponse() as { message?: unknown }).message ?? e.message) : 'The query failed';
      // One history entry per new problem, not one per run.
      if (rule.state !== 'error' || rule.lastError !== message) await this.event(rule.id, 'error', null, message);
      await this.prisma.alertRule.update({ where: { id: rule.id }, data: { state: 'error', lastError: message.slice(0, 500), lastRunAt: now } });
      this.metrics?.alertEvaluations.inc({ outcome: 'error' });
      return { state: 'error', value: null, message, emailed: [] };
    }

    const breaching = this.firing(rule, rows, value);
    // "For N minutes": a breach first waits as pending, and fires only if it still holds once that time has passed.
    let pendingSince: Date | null = breaching ? rule.pendingSince ?? now : null;
    const waiting = breaching && rule.state !== 'firing' && rule.forMinutes > 0 && now.getTime() - pendingSince!.getTime() < rule.forMinutes * 60_000;
    const firing = breaching && !waiting;
    if (rule.state === 'firing' && breaching) pendingSince = rule.pendingSince ?? now;
    const message = this.describe(rule, value, rule.lastValue) + (waiting ? ` Waiting ${rule.forMinutes} minutes before alerting.` : '');
    const wasFiring = rule.state === 'firing';
    const cooled = !rule.lastNotifiedAt || now.getTime() - rule.lastNotifiedAt.getTime() >= rule.cooldownMinutes * 60_000;
    let state: Evaluation['state'] = firing ? 'firing' : waiting ? 'pending' : 'ok';
    let emailed: string[] = [];
    let notifiedAt = rule.lastNotifiedAt;
    let lastError: string | null = null;

    const send = async (status: string, resolved: boolean) => {
      try {
        await this.email(rule, resolved, message);
        emailed = rule.recipients;
        notifiedAt = now;
        await this.event(rule.id, status, value, message, emailed);
      } catch (e) {
        const reason = e instanceof HttpException ? e.message : 'Email could not be sent';
        lastError = reason;
        await this.event(rule.id, 'error', value, `${message} Email failed: ${reason}`);
        // Not marked as firing, so the next run tries the email again.
        if (!resolved) state = rule.state === 'firing' ? 'firing' : waiting ? 'pending' : 'ok';
      }
    };

    if (firing && (!wasFiring || cooled)) await send(wasFiring ? 'renotified' : 'fired', false);
    else if (!firing && wasFiring) await send('resolved', true);

    await this.prisma.alertRule.update({
      where: { id: rule.id },
      data: { state, lastValue: value, lastRunAt: now, lastNotifiedAt: notifiedAt, lastError, pendingSince },
    });
    this.metrics?.alertEvaluations.inc({ outcome: state });
    return { state, value, message, emailed };
  }
}
