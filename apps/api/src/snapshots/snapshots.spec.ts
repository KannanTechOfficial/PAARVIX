/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { createHash } from 'node:crypto';
import { type DashboardConfig, MAX_SNAPSHOT_ROWS_PER_PANEL, SNAPSHOT_QUERY_MARK, snapshotInputSchema } from '@paarvix/shared';
import type { AuthUser } from '../access/auth-user';
import { ShareService } from '../share/share.service';
import { freezePanel, pack, stripConfig, unpack } from './snapshot-data';
import { SnapshotsService } from './snapshots.service';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1', email: 'e@x.in', name: 'HOD', language: 'en', department: 'CSE', roleId: 'r-hod', role: 'hod', roleName: 'HOD',
  permissions: ['dashboards:read', 'dashboards:write'], isSuperAdmin: false, homeDashboardId: null, attributes: { department: 'CSE' }, locked: false,
  twoFactorEnabled: false, ...over,
});

const config: DashboardConfig = {
  schemaVersion: 2,
  sections: [{ id: 's1', title: '' }],
  panels: [
    { id: 'p1', title: 'Pass %', queryId: 'q-secret', viz: { type: 'bar', links: [{ title: 'Detail', url: '/d/x' }] } as any, role: 'story', section: 's1', x: 0, y: 0, w: 6, h: 4 },
    { id: 'p2', title: 'Note', viz: { type: 'text', text: 'hi' }, role: 'note', section: 's1', x: 6, y: 0, w: 6, h: 2 },
  ],
  filters: [{ id: 'dept', label: 'Department', type: 'select', optionsQueryId: 'q-options' }],
};

describe('snapshot data', () => {
  it('strips query ids, filter queries and data links from the stored layout', () => {
    const out = stripConfig(config);
    const text = JSON.stringify(out);
    expect(text).not.toContain('q-secret');
    expect(text).not.toContain('q-options');
    expect(text).not.toContain('/d/x');
    expect(out.panels[0].queryId).toBe(SNAPSHOT_QUERY_MARK);
    expect(out.panels[1].queryId).toBeUndefined();
  });

  it('keeps only named columns and keys, and cuts rows to the limits', () => {
    const rows = Array.from({ length: MAX_SNAPSHOT_ROWS_PER_PANEL + 10 }, (_, i) => ({ a: i, hidden: 'x' }));
    const { data } = freezePanel({ fields: ['a'], rows, truncated: false, sql: 'SELECT secret', datasourceId: 'ds1' } as any, 10_000_000);
    expect(data.rows.length).toBe(MAX_SNAPSHOT_ROWS_PER_PANEL);
    expect(data.warning).toBe('rows');
    expect(data.truncated).toBe(true);
    expect(JSON.stringify(data)).not.toMatch(/hidden|secret|ds1/);
    const small = freezePanel({ fields: ['a'], rows: rows.slice(0, 1000) }, 2000);
    expect(small.bytes).toBeLessThanOrEqual(2000);
    expect(small.data.warning).toBe('bytes');
    expect(unpack(pack({ p1: data })).p1.rows.length).toBe(MAX_SNAPSHOT_ROWS_PER_PANEL);
  });

  it('refuses unknown input fields', () => {
    expect(snapshotInputSchema.safeParse({ expires: '1d' }).success).toBe(true);
    expect(snapshotInputSchema.safeParse({ expires: '1y' }).success).toBe(false);
    expect(snapshotInputSchema.safeParse({ asRole: 'r-admin' }).success).toBe(false);
  });
});

describe('SnapshotsService.create', () => {
  it('runs every panel as the person taking it and stores no query text', async () => {
    let saved: any = null;
    const prisma = {
      dashboardSnapshot: {
        count: jest.fn(async () => 0),
        create: jest.fn(async ({ data }: any) => {
          saved = data;
          return { id: 'sn1', ...data, createdAt: new Date(), creator: { id: 'u1', name: 'HOD' }, dashboard: { title: 'Results' }, _count: { shareLinks: 0 } };
        }),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
    };
    const runPanel = jest.fn(async (_c: unknown, _p: string, as: AuthUser, _f?: unknown) => ({ fields: ['dept'], rows: [{ dept: as.department }], truncated: false, ranAt: 'now', durationMs: 1 }));
    const dashboards = { findById: jest.fn(async () => ({ id: 'd1', title: 'Results', description: null, config })), runPanel };
    const service = new SnapshotsService(prisma as any, dashboards as any, {} as any);
    const caller = user();
    await service.create('d1', { expires: '1h', filters: { dept: ['CSE'], junk: ['x'] } }, caller);
    expect(runPanel).toHaveBeenCalledTimes(1);
    expect(runPanel.mock.calls[0][2]).toBe(caller);
    expect(runPanel.mock.calls[0][3]).toEqual({ dept: ['CSE'] });
    expect(saved.filters).toEqual({ dept: ['CSE'] });
    expect(JSON.stringify(saved.config)).not.toContain('q-secret');
    expect(unpack(saved.data).p1.rows).toEqual([{ dept: 'CSE' }]);
    expect(saved.expiresAt.getTime()).toBeGreaterThan(Date.now());
    await expect(service.create('d1', { link: true }, caller)).rejects.toThrow(/not valid/);
  });
});

describe('a share link to a snapshot', () => {
  function setup(over: { expiresAt?: Date | null } = {}) {
    const token = 'T'.repeat(32);
    const snapshot = {
      id: 'sn1', name: 'Before', title: 'Results', description: null, config: stripConfig(config), filters: { dept: ['CSE'] },
      createdAt: new Date(), expiresAt: over.expiresAt ?? null, data: new Uint8Array(pack({ p1: { fields: ['n'], rows: [{ n: 1 }], truncated: false, ranAt: 'x', durationMs: 0 } })),
    };
    const link = {
      id: 'l1', dashboardId: 'd1', snapshotId: 'sn1', snapshot, tokenHash: sha(token), tokenStart: 'TTTTTT', scope: 'creator', roleId: null,
      passwordHash: null, passwordVersion: 0, allowedDomains: [], expiresAt: null, revokedAt: null, createdBy: 'u1', dashboard: { config },
    };
    const prisma = { shareLink: { findUnique: jest.fn(async () => link), update: jest.fn(async () => link) } };
    const dashboards = { runPanel: jest.fn(), runFilterOptions: jest.fn() };
    const roles = { resolve: jest.fn(async () => user()) };
    const service = new ShareService(prisma as any, roles as any, dashboards as any, { get: () => 'x'.repeat(48) } as any);
    return { service, token, dashboards };
  }

  it('shows the frozen rows and never runs a query', async () => {
    const { service, token, dashboards } = setup();
    const d: any = await service.describe(token, 'ip', null, undefined);
    expect(d.snapshot.panels.p1.rows).toEqual([{ n: 1 }]);
    expect(JSON.stringify(d)).not.toContain('q-secret');
    await expect(service.panelData(token, 'p1', { dept: ['ECE'] }, 'ip', null, undefined)).resolves.toMatchObject({ rows: [{ n: 1 }] });
    await expect(service.filterOptions(token, 'dept', {}, 'ip', null, undefined)).resolves.toEqual({ options: ['CSE'] });
    expect(dashboards.runPanel).not.toHaveBeenCalled();
    expect(dashboards.runFilterOptions).not.toHaveBeenCalled();
  });

  it('ends when the snapshot has ended', async () => {
    const { service, token } = setup({ expiresAt: new Date(Date.now() - 1000) });
    await expect(service.describe(token, 'ip', null, undefined)).rejects.toThrow(/does not exist or has ended/);
  });
});
