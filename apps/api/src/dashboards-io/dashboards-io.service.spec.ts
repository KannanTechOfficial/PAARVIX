/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import {
  DASHBOARD_FILE_FORMAT, DASHBOARD_FILE_VERSION, DashboardFileError, MAX_IMPORT_CHARS, parseDashboardJson, readDashboardDocument,
  suggestDatasource, upgradeDashboardDocument,
} from '@paarvix/shared';
import type { AuthUser } from '../access/auth-user';
import { DashboardsIoService, bindQueryRefs, checkDatasourceMap } from './dashboards-io.service';

const editor = { id: 'u1', roleId: 'r-ed', isSuperAdmin: false, permissions: ['dashboards:read', 'dashboards:write'] } as unknown as AuthUser;

const file = (over: Record<string, unknown> = {}) => ({
  format: DASHBOARD_FILE_FORMAT,
  schemaVersion: DASHBOARD_FILE_VERSION,
  paarvixVersion: '0.1.0',
  datasources: [{ ref: 'ds-1', name: 'College DB', type: 'postgres' }],
  queries: [{ ref: 'q-1', name: 'Pass by dept', kind: 'builder', datasource: 'ds-1', spec: { table: 'results' } }],
  dashboards: [{
    uid: 'results', title: 'Results', tags: ['exams'], folder: 'College/Exams',
    config: {
      schemaVersion: 2, sections: [{ id: 'main', title: '' }],
      panels: [
        { id: 'p1', title: 'Pass %', queryId: 'q-1', viz: { type: 'bar' }, x: 0, y: 0, w: 6, h: 4 },
        { id: 'p2', title: 'Note', viz: { type: 'text', text: 'Hi' }, x: 6, y: 0, w: 6, h: 2 },
      ],
      filters: [{ id: 'dept', label: 'Dept', type: 'select', optionsQueryId: 'q-1' }],
    },
  }],
  ...over,
});

describe('dashboard file validation', () => {
  it('accepts a valid file, keeping optional tags and folder', () => {
    const doc = readDashboardDocument(JSON.stringify(file()));
    expect(doc.dashboards[0].tags).toEqual(['exams']);
    expect(doc.dashboards[0].folder).toBe('College/Exams');
  });

  it('refuses text that is not JSON, too large, or carries prototype keys', () => {
    expect(() => parseDashboardJson('{nope')).toThrow('not valid JSON');
    expect(() => parseDashboardJson(' '.repeat(10) + 'x'.repeat(MAX_IMPORT_CHARS))).toThrow('too large');
    expect(() => parseDashboardJson('{"a":{"__proto__":{"x":1}}}')).toThrow(DashboardFileError);
    expect(() => parseDashboardJson('{"constructor":{}}')).toThrow('not allowed');
  });

  it('refuses unknown panel types, dangling placeholders and duplicates', () => {
    const bad = file();
    (bad.dashboards as any)[0].config.panels[0].viz.type = 'script';
    expect(() => readDashboardDocument(bad)).toThrow('not a valid dashboard file');
    expect(() => readDashboardDocument(file({ queries: [{ ref: 'q-1', name: 'x', kind: 'sql', datasource: 'ds-9' }] }))).toThrow('unknown data source placeholder');
    const dangling = file();
    (dangling.dashboards as any)[0].config.panels[0].queryId = 'q-7';
    expect(() => readDashboardDocument(dangling)).toThrow('unknown query placeholder');
    expect(() => readDashboardDocument(file({ datasources: [{ ref: 'ds-1', name: 'a', type: 'pg' }, { ref: 'ds-1', name: 'b', type: 'pg' }] }))).toThrow('listed twice');
  });

  it('refuses unknown top-level shapes and bad uids', () => {
    expect(() => readDashboardDocument([])).toThrow('not a Paarvix dashboard file');
    expect(() => readDashboardDocument({ hello: 1 })).toThrow('not a Paarvix dashboard file');
    const badUid = file();
    (badUid.dashboards as any)[0].uid = '../etc';
    expect(() => readDashboardDocument(badUid)).toThrow('lower-case');
  });
});

describe('schema upgrade', () => {
  it('leaves a current file unchanged', () => {
    const f = file();
    expect(upgradeDashboardDocument(f)).toBe(f);
  });

  it('upgrades a bare dashboard (version 0) to the current format, dropping server query ids', () => {
    const bare = { title: 'Old', slug: 'old-one', config: { schemaVersion: 1, panels: [{ id: 'p', title: 'T', queryId: 'cuid123', viz: { type: 'kpi' }, x: 0, y: 0, w: 3, h: 2 }] } };
    const doc = readDashboardDocument(bare);
    expect(doc.schemaVersion).toBe(DASHBOARD_FILE_VERSION);
    expect(doc.dashboards[0].uid).toBe('old-one');
    expect(doc.dashboards[0].config.panels[0].queryId).toBeUndefined();
  });

  it('refuses a file from a newer Paarvix', () => {
    expect(() => upgradeDashboardDocument(file({ schemaVersion: DASHBOARD_FILE_VERSION + 1 }))).toThrow('newer version');
  });
});

describe('datasource mapping', () => {
  const available = [
    { id: 'a', name: 'college db', type: 'postgres' },
    { id: 'b', name: 'Other', type: 'postgres' },
    { id: 'c', name: 'College DB', type: 'mysql' },
  ];

  it('suggests a source of the same type, preferring the same name', () => {
    expect(suggestDatasource({ name: 'College DB', type: 'postgres' }, available)).toEqual({ candidates: [{ id: 'a', name: 'college db' }, { id: 'b', name: 'Other' }], suggested: 'a' });
    expect(suggestDatasource({ name: 'X', type: 'mysql' }, available).suggested).toBe('c');
    expect(suggestDatasource({ name: 'X', type: 'sqlite' }, available)).toEqual({ candidates: [], suggested: null });
  });

  it('requires every needed placeholder mapped to a source of the right type', () => {
    const doc = readDashboardDocument(file());
    const need = new Set(['ds-1']);
    expect(checkDatasourceMap(doc, { 'ds-1': 'b' }, available, need).get('ds-1')).toBe('b');
    expect(() => checkDatasourceMap(doc, {}, available, need)).toThrow('Choose a data source');
    expect(() => checkDatasourceMap(doc, { 'ds-1': 'c' }, available, need)).toThrow('not a postgres');
    expect(() => checkDatasourceMap(doc, { 'ds-1': 'zzz' }, available, need)).toThrow('Choose a data source');
    expect(checkDatasourceMap(doc, {}, available, new Set()).size).toBe(0);
  });

  it('binds query placeholders to ids and skips panels whose query is missing', () => {
    const doc = readDashboardDocument(file());
    const bound = bindQueryRefs(doc.dashboards[0].config, new Map([['q-1', 'real-q']]));
    expect(bound.config.panels.map((p) => p.queryId)).toEqual(['real-q', undefined]);
    expect(bound.config.filters?.[0].optionsQueryId).toBe('real-q');
    const none = bindQueryRefs(doc.dashboards[0].config, new Map());
    expect(none.skipped).toEqual(['Pass %']);
    expect(none.config.panels).toHaveLength(1);
    expect(none.config.filters?.[0].optionsQueryId).toBeUndefined();
  });
});

describe('DashboardsIoService', () => {
  function setup() {
    const stored: any = {
      id: 'd1', title: 'Results', description: null, slug: 'd-abc123', version: 4,
      config: { schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels: [
        { id: 'p1', title: 'Pass %', queryId: 'q1', viz: { type: 'bar' }, x: 0, y: 0, w: 6, h: 4 },
        { id: 'p2', title: 'Private', queryId: 'qp', viz: { type: 'kpi' }, x: 6, y: 0, w: 3, h: 2 },
      ], filters: [] },
    };
    const tpl: any = { ...stored, id: 'tpl', slug: 'college-analytics', config: { template: 'college' } };
    const prisma: any = {
      dashboard: {
        findMany: jest.fn(async ({ where }: any) => (where?.slug ? [stored].filter((d) => where.slug.in.includes(d.slug)) : [stored, tpl])),
        findUnique: jest.fn(async ({ where }: any) => [stored, tpl].find((d) => d.slug === where.slug) ?? null),
        update: jest.fn(async () => ({})),
        delete: jest.fn(async () => ({})),
      },
      query: {
        findMany: jest.fn(async () => [
          { id: 'q1', name: 'Pass', description: '', kind: 'sql', sql: 'select 1', querySpec: {}, createdBy: 'u1', visibility: 'private', datasourceId: 'src1',
            datasource: { id: 'src1', name: 'College DB', type: 'postgres', config: { password: 'secret' } } },
          { id: 'qp', name: 'Theirs', kind: 'builder', querySpec: {}, createdBy: 'u9', visibility: 'private', datasourceId: 'src1', datasource: { id: 'src1', name: 'College DB', type: 'postgres' } },
        ]),
      },
    };
    const dashboards = {
      create: jest.fn(async (input: any) => ({ id: 'new1', title: input.title, version: 1 })),
      update: jest.fn(async (id: string, input: any) => ({ id, title: input.title ?? 'Results' })),
    };
    const datasources = { assertCanUse: jest.fn(), findAll: jest.fn(async () => [{ id: 'src1', name: 'College DB', type: 'postgres' }]) };
    const queries = { create: jest.fn(async () => ({ id: 'newq' })), list: jest.fn(async () => []) };
    const svc = new DashboardsIoService(prisma, dashboards as any, datasources as any, queries as any);
    return { svc, prisma, dashboards, queries };
  }

  it('exports with placeholders, no secrets, no templates and no other people\'s private queries', async () => {
    const { svc } = setup();
    const doc = await svc.export(editor, { all: true });
    const text = JSON.stringify(doc);
    expect(text).not.toContain('secret');
    expect(text).not.toContain('src1');
    expect(doc.dashboards.map((d) => d.uid)).toEqual(['d-abc123']);
    expect(doc.datasources).toEqual([{ ref: 'ds-1', name: 'College DB', type: 'postgres' }]);
    expect(doc.queries).toEqual([expect.objectContaining({ ref: 'q-1', kind: 'sql', sql: 'select 1', datasource: 'ds-1' })]);
    expect(doc.dashboards[0].config.panels.map((p) => p.queries)).toEqual([[{ refId: 'A', queryId: 'q-1' }], undefined]);
    expect(doc.warnings[0]).toContain('Theirs');
  });

  it('exports query names only when queries are left out', async () => {
    const { svc } = setup();
    const doc = await svc.export(editor, { ids: ['d1'], includeQueries: false });
    expect(doc.queries[0]).toEqual({ ref: 'q-1', name: 'Pass', datasource: 'ds-1' });
    await expect(svc.export(editor, {})).rejects.toThrow('at least one');
  });

  it('previews clashes and suggested sources, and imports as a copy or overwrite', async () => {
    const { svc, dashboards, queries, prisma } = setup();
    const exported = await svc.export(editor, { all: true });
    const text = JSON.stringify(exported);
    const preview = await svc.preview(editor, text);
    expect(preview.dashboards[0].existing).toEqual({ id: 'd1', title: 'Results' });
    expect(preview.datasources[0].suggested).toBe('src1');

    const copy = await svc.import(editor, { text, datasourceMap: { 'ds-1': 'src1' }, onClash: 'copy' });
    expect(queries.create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sql', datasourceId: 'src1', sql: 'select 1' }), editor);
    expect(copy.dashboards[0]).toEqual({ uid: 'd-abc123', id: 'new1', title: 'Results', action: 'copied' });
    expect(dashboards.update).toHaveBeenCalledWith('new1', expect.objectContaining({ version: 1 }), editor);
    expect(prisma.dashboard.update).not.toHaveBeenCalled(); // the clashing uid is not taken over

    const over = await svc.import(editor, { text, datasourceMap: { 'ds-1': 'src1' }, onClash: 'overwrite' });
    expect(over.dashboards[0].action).toBe('overwritten');
    expect(dashboards.update).toHaveBeenLastCalledWith('d1', expect.objectContaining({ version: 4 }), editor);
  });

  it('removes a half-made dashboard when its save is refused', async () => {
    const { svc, dashboards, prisma } = setup();
    dashboards.update.mockRejectedValueOnce(new Error('Embedded page must be https'));
    const text = JSON.stringify(file({ queries: [], datasources: [], dashboards: [{ uid: 'fresh', title: 'Fresh', config: { schemaVersion: 2, panels: [] } }] }));
    const r = await svc.import(editor, { text, datasourceMap: {}, onClash: 'copy' });
    expect(r.failed[0]).toEqual({ uid: 'fresh', title: 'Fresh', error: 'Embedded page must be https' });
    expect(prisma.dashboard.delete).toHaveBeenCalledWith({ where: { id: 'new1' } });
  });

  it('turns file errors into 400s', async () => {
    const { svc } = setup();
    await expect(svc.preview(editor, '{"format":"x"}')).rejects.toMatchObject({ status: 400 });
  });
});
