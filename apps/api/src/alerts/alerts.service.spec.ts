/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { AlertRule } from '@prisma/client';
import type { AuthUser } from '../access/auth-user';
import { AlertsService } from './alerts.service';
import { nextCron, parseCron } from './cron';
import { html } from './mailer.service';

const owner = { id: 'u1', isSuperAdmin: false, permissions: ['datasources:query', 'alerts:write'], attributes: {}, role: 'editor' } as unknown as AuthUser;

const rule = (over: Partial<AlertRule> = {}): AlertRule =>
  ({
    id: 'a1', name: 'Low attendance', queryId: 'q1', createdBy: 'u1', condition: 'threshold', column: 'pct', operator: 'lt', threshold: 75,
    changePercent: null, scheduleKind: 'interval', intervalMinutes: 60, cron: null, recipients: ['hod@x.in'], cooldownMinutes: 60, enabled: true,
    state: 'ok', lastValue: null, lastNotifiedAt: null, lastError: null, lastRunAt: null, nextRunAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
    ...over,
  }) as AlertRule;

function setup(rows: Record<string, unknown>[] = [{ pct: 70 }]) {
  const result = { fields: ['pct'], rows };
  const prisma: any = {
    query: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'q1' ? { id: 'q1', createdBy: 'u1', visibility: 'private', datasourceId: 'd1', kind: 'builder', querySpec: { table: 't' } } : null)) },
    alertRule: {
      update: jest.fn(async ({ data }: any) => data),
      create: jest.fn(async ({ data }: any) => data),
      findUnique: jest.fn(async () => rule()),
      findMany: jest.fn(async () => [rule()]),
      updateMany: jest.fn(async () => ({ count: 1 })),
      delete: jest.fn(),
    },
    alertEvent: { create: jest.fn(), findMany: jest.fn(async () => []), deleteMany: jest.fn() },
  };
  const datasources = { assertCanUse: jest.fn(), data: jest.fn(async () => result), query: jest.fn(async () => result) };
  const roles = { resolve: jest.fn(async () => owner) };
  const mailer = { send: jest.fn(async (_m: { subject: string }) => undefined) };
  const service = new AlertsService(prisma, datasources as any, roles as any, mailer as any);
  return { service, prisma, datasources, roles, mailer, result };
}

describe('alert evaluation', () => {
  it('threshold: fires and emails once, then waits for the cooldown', async () => {
    const s = setup();
    const first = await s.service.evaluate(rule());
    expect(first).toMatchObject({ state: 'firing', value: 70, emailed: ['hod@x.in'] });
    expect(s.mailer.send.mock.calls[0][0].subject).toBe('[Paarvix] Alert: Low attendance');

    const again = await s.service.evaluate(rule({ state: 'firing', lastNotifiedAt: new Date(Date.now() - 10 * 60_000) }));
    expect(again).toMatchObject({ state: 'firing', emailed: [] });
    expect(s.mailer.send).toHaveBeenCalledTimes(1);

    const later = await s.service.evaluate(rule({ state: 'firing', lastNotifiedAt: new Date(Date.now() - 61 * 60_000) }));
    expect(later.emailed).toEqual(['hod@x.in']);
    expect(s.prisma.alertEvent.create.mock.calls.at(-1)[0].data.status).toBe('renotified');
  });

  it('resolves with a back-to-normal email', async () => {
    const s = setup([{ pct: 90 }]);
    const r = await s.service.evaluate(rule({ state: 'firing' }));
    expect(r.state).toBe('ok');
    expect(s.mailer.send.mock.calls[0][0].subject).toContain('Back to normal');
  });

  it.each([
    ['gt', 70, 69, true], ['gt', 70, 70, false], ['lt', 70, 75, true], ['eq', 70, 70, true], ['eq', 70.5, 70, false],
  ])('operator %s with value %d against %d -> %s', async (operator, value, threshold, fires) => {
    const s = setup([{ pct: value }]);
    expect((await s.service.evaluate(rule({ operator, threshold }))).state).toBe(fires ? 'firing' : 'ok');
  });

  it('change: needs a previous value, compares percentages, handles zero', async () => {
    const s = setup([{ pct: 110 }]);
    expect((await s.service.evaluate(rule({ condition: 'change', changePercent: 10, lastValue: null }))).state).toBe('ok');
    expect((await s.service.evaluate(rule({ condition: 'change', changePercent: 10, lastValue: 100 }))).state).toBe('firing');
    expect((await s.service.evaluate(rule({ condition: 'change', changePercent: 20, lastValue: 100 }))).state).toBe('ok');
    expect((await s.service.evaluate(rule({ condition: 'change', changePercent: 10, lastValue: 0 }))).state).toBe('firing');
    expect((await s.service.evaluate(rule({ condition: 'change', changePercent: 10, lastValue: -100 }))).state).toBe('firing');
  });

  it('no-data fires on an empty result; a row count is used when no column is set', async () => {
    const empty = setup([]);
    expect((await empty.service.evaluate(rule({ condition: 'nodata', column: '' }))).state).toBe('firing');
    const some = setup([{ pct: 1 }, { pct: 2 }]);
    expect(await some.service.evaluate(rule({ condition: 'nodata', column: '' }))).toMatchObject({ state: 'ok', value: 2 });
    expect(await some.service.evaluate(rule({ column: '', operator: 'gt', threshold: 1 }))).toMatchObject({ state: 'firing', value: 2 });
  });

  it('a missing or non-numeric value does not fire', async () => {
    const s = setup([{ pct: 'n/a' }]);
    expect(await s.service.evaluate(rule())).toMatchObject({ state: 'ok', value: null });
  });

  it('errors: owner without rights, removed query, missing column; one event per new problem', async () => {
    const s = setup([{ other: 1 }]);
    s.result.fields = ['other'];
    expect(await s.service.evaluate(rule())).toMatchObject({ state: 'error', message: expect.stringContaining('"pct"') });
    await s.service.evaluate(rule({ state: 'error', lastError: 'The query no longer returns the column "pct"' }));
    expect(s.prisma.alertEvent.create).toHaveBeenCalledTimes(1);

    expect((await s.service.evaluate(rule({ queryId: 'gone' }))).message).toMatch(/removed/);
    s.roles.resolve.mockResolvedValueOnce({ ...owner, permissions: [] } as never);
    expect((await s.service.evaluate(rule())).message).toMatch(/can no longer run/);
    s.datasources.data.mockRejectedValueOnce(new Error('secret row value') as never);
    expect((await s.service.evaluate(rule())).message).toBe('The query failed');
  });

  it('a failed email does not mark the rule firing, so the next run retries', async () => {
    const s = setup();
    s.mailer.send.mockRejectedValueOnce(new Error('smtp down'));
    const r = await s.service.evaluate(rule());
    expect(r).toMatchObject({ state: 'ok', emailed: [] });
    expect(s.prisma.alertRule.update.mock.calls.at(-1)[0].data.lastError).toBe('Email could not be sent');
  });

  it('runDue claims each rule before running it', async () => {
    const s = setup();
    expect(await s.service.runDue()).toBe(1);
    s.prisma.alertRule.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await s.service.runDue()).toBe(0);
  });
});

describe('alert rules input', () => {
  const base = { name: 'Fees', queryId: 'q1', condition: 'threshold', column: 'x', operator: 'gt', threshold: 5, recipients: 'A@x.in, a@x.in; b@y.org' };
  it('cleans recipients and defaults', async () => {
    const s = setup();
    const saved = await s.service.create(base, owner);
    expect(saved).toMatchObject({ recipients: ['a@x.in', 'b@y.org'], intervalMinutes: 60, cooldownMinutes: 60, enabled: true, scheduleKind: 'interval' });
  });
  it.each([
    [{ name: 'x' }, /Name/],
    [{ condition: 'sometimes' }, /when the alert fires/],
    [{ operator: 'ne' }, /above, below/],
    [{ threshold: null }, /threshold/],
    [{ condition: 'change', changePercent: 0 }, /percentage/],
    [{ intervalMinutes: 1 }, /Check every/],
    [{ scheduleKind: 'cron', cron: '0 9 31 2 *' }, /never runs/],
    [{ scheduleKind: 'cron', cron: 'every day' }, /five parts/],
    [{ recipients: [] }, /at least one/],
    [{ recipients: 'not-an-email' }, /not an email/],
    [{ recipients: Array.from({ length: 21 }, (_, i) => `p${i}@x.in`) }, /At most/],
    [{ cooldownMinutes: -1 }, /Cooldown/],
    [{ queryId: 'nope' }, /saved query/],
  ])('refuses %p', async (over, msg) => {
    const s = setup();
    await expect(s.service.create({ ...base, ...over } as never, owner)).rejects.toThrow(msg);
  });
  it('update resets state when the question changes; others cannot see the rule', async () => {
    const s = setup();
    const saved = await s.service.update('a1', { column: 'other' }, owner);
    expect(saved).toMatchObject({ column: 'other', lastValue: null, state: 'ok' });
    await expect(s.service.update('a1', { name: 'xx' }, { ...owner, id: 'u2' } as AuthUser)).rejects.toThrow(/not found/);
    await expect(s.service.remove('a1', owner)).resolves.toEqual({ removed: 'a1' });
  });
});

describe('cron', () => {
  const at = (s: string) => new Date(s);
  it('finds the next run', () => {
    expect(nextCron(parseCron('0 9 * * 1-5'), at('2026-11-14T10:00:00')).toString()).toBe(at('2026-11-16T09:00:00').toString()); // Sat -> Mon
    expect(nextCron(parseCron('*/15 * * * *'), at('2026-01-01T00:07:30')).toString()).toBe(at('2026-01-01T00:15:00').toString());
    expect(nextCron(parseCron('0 0 1 1 *'), at('2026-06-01T00:00:00')).toString()).toBe(at('2027-01-01T00:00:00').toString());
    expect(nextCron(parseCron('30 8 * * 7'), at('2026-11-14T00:00:00')).getDay()).toBe(0);
    expect(nextCron(parseCron('0 0 13 * 5'), at('2026-11-14T00:00:00')).toString()).toBe(at('2026-11-20T00:00:00').toString()); // either day field
    expect(nextCron(parseCron('5,10-12/2 * * * *'), at('2026-01-01T00:10:00')).getMinutes()).toBe(12);
  });
  it.each(['* * * *', '60 * * * *', '*/0 * * * *', '5-1 * * * *', 'a * * * *'])('refuses %p', (c) => expect(() => parseCron(c)).toThrow());
  it('escapes html in emails', () => expect(html(`<b a="x">'&`)).toBe('&lt;b a=&quot;x&quot;&gt;&#39;&amp;'));
});
