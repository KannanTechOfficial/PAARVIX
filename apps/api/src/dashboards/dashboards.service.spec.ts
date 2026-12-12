/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { AuthUser } from '../access/auth-user';
import { DashboardsService } from './dashboards.service';

const editor = { id: 'u1', roleId: 'r-ed', role: 'editor', isSuperAdmin: false, locked: false, homeDashboardId: null, permissions: ['dashboards:read', 'dashboards:write', 'users:read', 'roles:read'], attributes: {} } as unknown as AuthUser;
const viewer = { ...editor, id: 'u2', roleId: 'r-view', role: 'viewer', permissions: ['dashboards:read'] } as AuthUser;

const panel = (over: object = {}) => ({ id: 'p1', title: 'Pass %', queryId: 'q1', viz: { type: 'bar' }, x: 0, y: 0, w: 6, h: 4, ...over });
const config = (over: object = {}) => ({ schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels: [panel()], ...over });

function setup() {
  const dash: any = { id: 'd1', title: 'Results', description: null, slug: 's', config: config({ filters: [{ id: 'dept', label: 'Dept', type: 'select', column: 'dept', options: ['CSE', 'ECE'] }] }), version: 3, updatedAt: new Date(), creator: { id: 'u1', name: 'E' }, viewers: [{ roleId: 'r-view' }], teamViewers: [] };
  const tpl: any = { ...dash, id: 'tpl', config: { template: 'college' }, viewers: [] };
  const hidden: any = { ...dash, id: 'd2', viewers: [] };
  const queries: Record<string, any> = {
    q1: { id: 'q1', createdBy: 'u1', visibility: 'private', datasourceId: 'ds1', kind: 'builder', querySpec: { table: 'results' }, datasource: { type: 'postgres' } },
    qs: { id: 'qs', createdBy: 'u9', visibility: 'shared', datasourceId: 'ds1', kind: 'sql', sql: 'select dept from t where dept in ({{dept}})', datasource: { type: 'sqlite' } },
    qp: { id: 'qp', createdBy: 'u9', visibility: 'private', datasourceId: 'ds1', kind: 'builder', querySpec: { table: 'results' } },
  };
  const folders: any[] = [{ id: 'f1', parentId: null, viewers: [{ roleId: 'r-view' }], grants: [] }, { id: 'f2', parentId: 'f1', viewers: [], grants: [] }];
  const stars: string[] = [];
  const tx = {
    dashboard: { updateMany: jest.fn(async () => ({ count: 1 })), update: jest.fn(), findUniqueOrThrow: jest.fn(async () => dash) },
    dashboardRole: { deleteMany: jest.fn(), createMany: jest.fn() },
    dashboardTeam: { deleteMany: jest.fn(), createMany: jest.fn() },
  };
  const prisma: any = {
    dashboard: {
      findUnique: jest.fn(async ({ where }: any) => [dash, tpl, hidden].find((d) => d.id === where.id) ?? null),
      findMany: jest.fn(async () => [dash, tpl, hidden]),
      create: jest.fn(async ({ data }: any) => ({ ...dash, ...data, viewers: [], teamViewers: [] })),
      delete: jest.fn(),
    },
    folder: { findMany: jest.fn(async () => folders), findUnique: jest.fn(async ({ where }: any) => folders.find((f: any) => f.id === where.id) ?? null) },
    dashboardStar: {
      findMany: jest.fn(async () => stars.map((dashboardId) => ({ dashboardId }))),
      upsert: jest.fn(), deleteMany: jest.fn(),
      createMany: jest.fn(async ({ data }: any) => ({ count: data.length })),
    },
    role: { count: jest.fn(async ({ where }: any) => where.id.in.filter((r: string) => r.startsWith('r-')).length) },
    query: {
      findMany: jest.fn(async ({ where }: any) => where.id.in.map((id: string) => queries[id]).filter(Boolean)),
      findUnique: jest.fn(async ({ where }: any) => queries[where.id] ?? null),
    },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const datasources = {
    assertCanUse: jest.fn(),
    schema: jest.fn(async () => [{ name: 'results', columns: [{ name: 'dept' }] }]),
    data: jest.fn(async (_id: string, spec: unknown, _ctx?: unknown) => ({ fields: ['dept'], rows: [{ dept: 'CSE' }, { dept: null }, { dept: 'CSE' }, { dept: new Date(Date.UTC(2026, 0, 2)) }], spec })),
    query: jest.fn(async (_id: string, sql: string, values: unknown[]) => ({ fields: ['dept'], rows: [], sql, values })),
  };
  const roles = { resolve: jest.fn(async (id: string) => (id === 'u2' ? viewer : null)) };
  const settings = { embeds: jest.fn(async () => ({ allowedDomains: ['example.com'] })) };
  const service = new DashboardsService(prisma, datasources as any, roles as any, settings as any);
  return { service, prisma, datasources, tx, dash, hidden, stars };
}

describe('DashboardsService visibility', () => {
  it('editors see all, viewers only dashboards shared with their role, locked roles only home', async () => {
    const s = setup();
    expect((await s.service.findAll(editor)).map((d) => d.id)).toEqual(['d1', 'tpl', 'd2']);
    expect((await s.service.findAll(viewer)).map((d) => d.id)).toEqual(['d1', 'tpl']);
    expect((await s.service.findAll(editor, 'r-view')).map((d) => d.id)).toEqual(['d1', 'tpl']);
    const locked = { ...viewer, locked: true, homeDashboardId: 'd2' } as AuthUser;
    expect((await s.service.findAll(locked)).map((d) => d.id)).toEqual(['d2']);
    await expect(s.service.findById('d2', viewer)).rejects.toThrow(/not found/);
    const v = await s.service.findById('d1', viewer);
    expect(v.roleIds).toBeUndefined();
    expect(v.canEdit).toBe(false);
  });
  it('previews need the right permissions', async () => {
    const s = setup();
    await expect(s.service.findAll(viewer, 'r-ed')).rejects.toThrow(/preview as another role/);
    await expect(s.service.findById('d1', viewer, undefined, 'u2')).rejects.toThrow(/preview as another person/);
    await expect(s.service.findById('d2', editor, undefined, 'u2')).rejects.toThrow(/not found/);
    await expect(s.service.findById('d1', editor, undefined, 'gone')).rejects.toThrow(/inactive/);
  });
});

describe('DashboardsService saving', () => {
  it('creates with checked roles', async () => {
    const s = setup();
    await expect(s.service.create({ title: 'x' }, editor)).rejects.toThrow(/at least 2/);
    await expect(s.service.create({ title: 'New', roleIds: ['bad'] }, editor)).rejects.toThrow(/Unknown role/);
    await expect(s.service.create({ title: 'New', roleIds: 'r' as never }, editor)).rejects.toThrow(/list/);
    expect((await s.service.create({ title: ' New ', roleIds: ['r-view'] }, editor)).title).toBe('New');
  });

  it('refuses stale versions and templates', async () => {
    const s = setup();
    await expect(s.service.update('d1', { version: 2 }, editor)).rejects.toThrow(/Someone else saved/);
    await expect(s.service.update('tpl', { version: 3 }, editor)).rejects.toThrow(/Template/);
    await expect(s.service.update('nope', {}, editor)).rejects.toThrow(/not found/);
    s.tx.dashboard.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(s.service.update('d1', { version: 3, title: 'Results 2' }, editor)).rejects.toThrow(/Someone else saved/);
  });

  it('cleans the config and checks every query the dashboard uses', async () => {
    const s = setup();
    await s.service.update('d1', { version: 3, roleIds: ['r-view'], config: config({ panels: [panel({ viz: { type: 'bar', junk: 1, thresholds: [{ value: 1, tone: 'good' }] } }), panel({ id: 'p2', queryId: 'qs', x: 6 })] }) as never }, editor);
    const saved = s.tx.dashboard.update.mock.calls[0][0].data.config;
    expect(saved.panels[0].viz).not.toHaveProperty('junk');
    expect(saved.panels[0].role).toBe('story');
    expect(s.datasources.assertCanUse).toHaveBeenCalledTimes(2);
    expect(s.tx.dashboardRole.createMany).toHaveBeenCalled();
  });

  it.each([
    [{ schemaVersion: 3, panels: [] }, /not valid/],
    [config({ panels: [panel({ x: 10 })] }), /outside the grid/],
    [config({ panels: [panel(), panel()] }), /unique id/],
    [config({ panels: [panel({ viz: { type: 'video' } })] }), /Unknown panel type/],
    [config({ panels: [panel({ role: 'boss' })] }), /Unknown panel role/],
    [config({ panels: [panel({ section: 'nope' })] }), /section that does not exist/],
    [config({ panels: [panel({ queryId: undefined })] }), /needs a saved query/],
    [config({ panels: [panel({ queryId: 'qp' })] }), /cannot use/],
    [config({ panels: [panel({ viz: { type: 'image', src: 'javascript:x', alt: 'a' }, queryId: undefined })] }), /https address/],
    [config({ panels: [panel({ viz: { type: 'image', src: 'https://a.in/x.png' }, queryId: undefined })] }), /description/],
    [config({ panels: [panel({ viz: { type: 'iframe', url: 'https://evil.io' }, queryId: undefined })] }), /site your admin allows/],
    [config({ panels: [panel({ viz: { type: 'kpi', thresholds: [{ value: 'x', tone: 'good' }] } })] }), /threshold/],
    [config({ sections: [{ id: 'a b' }] }), /section needs a unique id/],
  ])('refuses config %#', async (cfg, msg) => {
    const s = setup();
    await expect(s.service.update('d1', { version: 3, config: cfg as never }, editor)).rejects.toThrow(msg);
  });

  it('allows an iframe on an allowed domain and removes dashboards', async () => {
    const s = setup();
    await s.service.update('d1', { version: 3, config: config({ panels: [panel({ viz: { type: 'iframe', url: 'https://example.com/x' }, queryId: undefined })] }) as never }, editor);
    expect(s.tx.dashboard.update.mock.calls[0][0].data.config.panels[0].viz.url).toBe('https://example.com/x');
    const deleter = { ...editor, permissions: [...editor.permissions, 'dashboards:delete'] } as AuthUser;
    await expect(s.service.remove('tpl', deleter)).rejects.toThrow(/Templates page/);
    await expect(s.service.remove('d1', editor)).rejects.toThrow(/cannot delete/);
    await expect(s.service.remove('d1', deleter)).resolves.toEqual({ removed: 'd1' });
  });
});

describe('DashboardsService panel data', () => {
  it('adds builder filters for columns the table has, as the viewer', async () => {
    const s = setup();
    const r: any = await s.service.panelData('d1', 'p1', viewer, undefined, undefined, { dept: ['ECE'] });
    expect(r.spec.filters).toEqual([{ column: 'dept', op: 'eq', value: 'ECE' }]);
    expect(s.datasources.data.mock.calls[0][2]).toMatchObject({ userId: 'u2', role: 'viewer' });
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
  });
  it('refuses values outside a fixed list, unknown panels and hidden dashboards', async () => {
    const s = setup();
    await expect(s.service.panelData('d1', 'p1', viewer, undefined, undefined, { dept: ["x' or 1=1"] })).rejects.toThrow(/not one of its choices/);
    await expect(s.service.panelData('d1', 'nope', viewer)).rejects.toThrow(/Panel not found/);
    await expect(s.service.panelData('d2', 'p1', viewer)).rejects.toThrow(/Dashboard not found/);
    await expect(s.service.panelData('tpl', 'p1', editor)).rejects.toThrow(/Dashboard not found/);
  });
  it('binds SQL placeholders as parameters in the source dialect', async () => {
    const s = setup();
    s.dash.config = config({ panels: [panel({ queryId: 'qs' })], filters: [{ id: 'dept', label: 'Dept', type: 'select', multiple: true }] });
    const r: any = await s.service.panelData('d1', 'p1', viewer, undefined, undefined, { dept: ['CSE', 'ECE'] });
    expect(r.sql).toBe('select dept from t where dept in (?, ?)');
    expect(r.values).toEqual(['CSE', 'ECE']);
  });
  it('filter options: fixed lists, query-driven distinct values, unknown filters', async () => {
    const s = setup();
    expect(await s.service.filterOptions('d1', 'dept', viewer)).toEqual({ options: ['CSE', 'ECE'] });
    s.dash.config = config({ filters: [{ id: 'dept', label: 'Dept', type: 'select', optionsQueryId: 'q1' }] });
    expect(await s.service.filterOptions('d1', 'dept', viewer)).toEqual({ options: ['CSE', '2026-01-02'] });
    await expect(s.service.filterOptions('d1', 'nope', viewer)).rejects.toThrow(/Filter not found/);
    await expect(s.service.filterOptions('d2', 'dept', viewer)).rejects.toThrow(/Dashboard not found/);
  });
});

describe('DashboardsService folders, tags and stars', () => {
  it('a role on a folder above the dashboard lets that role see it', async () => {
    const s = setup();
    s.hidden.folderId = 'f2';
    expect((await s.service.findAll(viewer)).map((d) => d.id)).toEqual(['d1', 'tpl', 'd2']);
    s.hidden.folderId = null;
    expect((await s.service.findAll(viewer)).map((d) => d.id)).toEqual(['d1', 'tpl']);
  });
  it('filters by folder, tag, text and stars', async () => {
    const s = setup();
    s.dash.tags = ['exams'];
    s.hidden.folderId = 'f1';
    s.stars.push('d2');
    expect((await s.service.findAll(editor, undefined, { tag: '#Exams' })).map((d) => d.id)).toEqual(['d1']);
    expect((await s.service.findAll(editor, undefined, { folder: 'f1' })).map((d) => d.id)).toEqual(['d2']);
    expect((await s.service.findAll(editor, undefined, { folder: 'root' })).map((d) => d.id)).toEqual(['d1', 'tpl']);
    const starred = await s.service.findAll(editor, undefined, { starred: true });
    expect(starred.map((d) => [d.id, d.starred])).toEqual([['d2', true]]);
    expect((await s.service.findAll(editor, undefined, { q: 'exa' })).map((d) => d.id)).toEqual(['d1']);
  });
  it('stars only dashboards the person may open, and imports skip hidden ones', async () => {
    const s = setup();
    await expect(s.service.setStar('d2', viewer, true)).rejects.toThrow(/not found/);
    await s.service.setStar('d1', viewer, true);
    expect(s.prisma.dashboardStar.upsert).toHaveBeenCalled();
    s.prisma.dashboard.findMany.mockResolvedValueOnce([s.dash, s.hidden]);
    expect(await s.service.importStars(['d1', 'd2', 'd1'], viewer)).toEqual({ imported: 1 });
    await expect(s.service.importStars('d1', viewer)).rejects.toThrow(/list/);
  });
  it('organize checks the folder and cleans tags', async () => {
    const s = setup();
    s.prisma.dashboard.update = jest.fn(async () => s.dash);
    await expect(s.service.organize('d1', { folderId: 'nope' }, editor)).rejects.toThrow(/folder does not exist/);
    await s.service.organize('d1', { folderId: 'f2', tags: [' #Exams ', 'exams', 'Fees'] }, editor);
    expect(s.prisma.dashboard.update.mock.calls[0][0].data).toEqual({ folder: { connect: { id: 'f2' } }, tags: ['exams', 'fees'] });
    await expect(s.service.organize('d1', { tags: ['x'.repeat(31)] }, editor)).rejects.toThrow(/Tags/);
  });
});
