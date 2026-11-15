/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SecurityContext } from '@paarvix/shared';
import { restConnector, TABLE } from './rest.connector';
import { runMemoryQuery, toMemoryTable } from './memory-query';

const ctx = (rowFilters: SecurityContext['rowFilters'] = []): SecurityContext => ({ userId: 'u', role: 'r', permissions: [], tenantId: null, rowFilters });
const rest = restConnector('rest');
const json = restConnector('json');

describe('REST connector config', () => {
  const ok = { url: 'https://api.example.com/students' };
  it('fills defaults', () => {
    expect(rest.validateConfig(ok)).toEqual({ url: ok.url, method: 'GET', headers: {}, rowsPath: '', auth: { type: 'none' }, pagination: { type: 'none' } });
    expect(rest.validateConfig({ ...ok, auth: { type: 'apikey', keyIn: 'query' }, authSecret: 'k', pagination: { type: 'offset', maxPages: 999 } })).toMatchObject({
      auth: { type: 'apikey', keyName: 'X-API-Key', keyIn: 'query' }, pagination: { type: 'offset', param: 'offset', maxPages: 50, size: 100, start: 0 },
    });
  });
  it.each([
    [{ url: 'ftp://x' }, /full address/],
    [{ ...ok, headers: { 'bad name': 'x' } }, /not valid/],
    [{ ...ok, headers: { Host: 'evil' } }, /authentication fields/],
    [{ ...ok, headers: { Cookie: 'a' } }, /authentication fields/],
    [{ ...ok, headers: { 'X-A': 'a\r\nX-Injected: 1' } }, /not valid/],
    [{ ...ok, headers: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`h${i}`, 'v'])) }, /At most/],
    [{ ...ok, method: 'POST', body: '{nope' }, /must be JSON/],
    [{ ...ok, rowsPath: 'a[?(@)]' }, /not valid/],
    [{ ...ok, auth: { type: 'bearer' } }, /Enter the token/],
    [{ ...ok, auth: { type: 'bearer' }, authSecret: 'a\nb' }, /Secret is not valid/],
    [{ ...ok, auth: { type: 'apikey', keyName: 'bad key' }, authSecret: 'k' }, /Key name/],
    [{ ...ok, pagination: { type: 'cursor' } }, /next cursor/],
    [{ ...ok, pagination: { type: 'page', param: 'a b' } }, /Page parameter/],
    [{ ...ok, pagination: { type: 'page', sizeParam: 'a b' } }, /Size parameter/],
    [{ url: 5 }, /must be text/],
  ])('refuses %p', (cfg, msg) => expect(() => rest.validateConfig(cfg)).toThrow(msg));
});

describe('JSON connector', () => {
  const data = JSON.stringify({ data: [{ name: 'Asha', dept: 'CSE', marks: 91, info: { year: 2 } }, { name: 'Ravi', dept: 'ECE', marks: 64, info: { year: 3 } }] });
  it('validates pasted JSON', () => {
    expect(json.validateConfig({ data, rowsPath: '' })).toEqual({ data, rowsPath: '' });
    expect(() => json.validateConfig({ data: '' })).toThrow(/Paste/);
    expect(() => json.validateConfig({ data: '{x' })).toThrow(/not valid JSON/);
    expect(() => json.validateConfig({ data, rowsPath: 'nothing' })).toThrow(/No rows/);
    expect(json.secretFields).toEqual(['data']);
  });
  it('queries in memory with row filters, flattening nested objects', async () => {
    const ds = { id: 'j', type: 'json', config: { data, rowsPath: 'data' } };
    const [schema] = await json.discoverSchema(ds);
    expect(schema.columns.map((c) => `${c.name}:${c.type}`)).toEqual(['name:text', 'dept:text', 'marks:number', 'info.year:number']);
    const r = await json.query(ds, { table: TABLE, columns: ['name'] }, ctx([{ column: 'dept', op: 'eq', value: 'ECE' }]));
    expect(r.rows).toEqual([{ name: 'Ravi' }]);
    await json.testConnection(ds);
  });
});

describe('memory query', () => {
  const t = toMemoryTable('t', [
    { d: 'CSE', m: 90, ok: true, day: '2026-01-02', tags: [1] },
    { d: 'CSE', m: 70, ok: false, day: '2026-01-01' },
    { d: 'ECE', m: null, ok: true, day: '2026-01-03' },
  ]);
  it('filters with every operator', () => {
    const q = (filters: any[]) => runMemoryQuery(t, { table: 't', columns: ['m'], filters }, ctx()).rows.map((r) => r.m);
    expect(q([{ column: 'm', op: 'gt', value: 70 }])).toEqual([90]);
    expect(q([{ column: 'm', op: 'gte', value: 70 }])).toEqual([90, 70]);
    expect(q([{ column: 'm', op: 'lt', value: 90 }])).toEqual([70]);
    expect(q([{ column: 'm', op: 'lte', value: 90 }])).toEqual([90, 70]);
    expect(q([{ column: 'm', op: 'ne', value: 90 }])).toEqual([70]); // like SQL, NULL never compares
    expect(q([{ column: 'm', op: 'isNull' }])).toEqual([null]);
    expect(q([{ column: 'd', op: 'in', value: ['ECE'] }])).toEqual([null]);
    expect(q([{ column: 'd', op: 'contains', value: 'cs' }])).toEqual([90, 70]);
    expect(q([{ column: 'ok', op: 'eq', value: true }])).toEqual([90, null]);
    expect(q([{ column: 'day', op: 'gte', value: '2026-01-02' }])).toEqual([90, null]);
  });
  it('groups, aggregates, sorts with nulls last and limits', () => {
    const r = runMemoryQuery(t, {
      table: 't', groupBy: ['d'],
      aggregates: [{ fn: 'count', as: 'n' }, { fn: 'sum', column: 'm', as: 's' }, { fn: 'avg', column: 'm', as: 'a' }, { fn: 'min', column: 'day', as: 'first' }, { fn: 'max', column: 'm', as: 'top' }],
      orderBy: [{ column: 's', dir: 'asc' }],
    }, ctx());
    expect(r.rows).toEqual([
      { d: 'CSE', n: 2, s: 160, a: 80, first: new Date(Date.UTC(2026, 0, 1)), top: 90 },
      { d: 'ECE', n: 1, s: null, a: null, first: new Date(Date.UTC(2026, 0, 3)), top: null },
    ]);
    expect(runMemoryQuery(toMemoryTable('t', []), { table: 't', aggregates: [{ fn: 'count', as: 'n' }] }, ctx()).rows).toEqual([{ n: 0 }]);
    expect(runMemoryQuery(t, { table: 't', columns: ['m'], orderBy: [{ column: 'm', dir: 'desc' }], limit: 2 }, ctx()).rows).toEqual([{ m: null }, { m: 90 }]);
  });
  it.each([
    [{ table: 'x' }, /no longer exists/],
    [{ table: 't', columns: ['nope'] }, /column no longer exists/],
    [{ table: 't', columns: ['d', 'd'] }, /unique/],
    [{ table: 't', filters: [{ column: 'm', op: 'regex', value: 1 }] }, /unknown filter/],
    [{ table: 't', filters: [{ column: 'm', op: 'eq', value: {} }] }, /filter values/],
    [{ table: 't', filters: [{ column: 'm', op: 'in', value: [] }] }, /list of values/],
    [{ table: 't', aggregates: [{ fn: 'median', column: 'm', as: 'x' }] }, /unknown aggregate/],
    [{ table: 't', aggregates: [{ fn: 'sum', as: 'x' }] }, /needs a column/],
    [{ table: 't', aggregates: [{ fn: 'sum', column: 'd', as: 'x' }] }, /number column/],
  ])('refuses %p', (spec, msg) => expect(() => runMemoryQuery(t, spec as never, ctx())).toThrow(msg));
});

describe('REST connector against a local API', () => {
  let server: Server;
  let base: string;
  const seen: IncomingMessage[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(req);
      const u = new URL(req.url!, 'http://x');
      res.setHeader('content-type', 'application/json');
      if (u.pathname === '/page') {
        const p = Number(u.searchParams.get('page'));
        return void res.end(JSON.stringify({ items: p <= 2 ? [{ id: p * 2 - 1 }, { id: p * 2 }] : [{ id: 99 }] }));
      }
      if (u.pathname === '/cursor') {
        const c = u.searchParams.get('cursor');
        return void res.end(JSON.stringify(c ? { rows: [{ id: 2 }], next: null } : { rows: [{ id: 1 }], next: 'abc' }));
      }
      if (u.pathname === '/401') return void res.writeHead(401).end('{}');
      if (u.pathname === '/404') return void res.writeHead(404).end('{}');
      if (u.pathname === '/500') return void res.writeHead(500).end('{}');
      if (u.pathname === '/html') return void res.end('<html>');
      res.end(JSON.stringify([{ ok: 1 }]));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.PAARVIX_REST_ALLOWED_HOSTS = '127.0.0.1';
  });
  afterAll(() => {
    delete process.env.PAARVIX_REST_ALLOWED_HOSTS;
    server.close();
  });
  beforeEach(() => (seen.length = 0));
  const ds = (cfg: Record<string, unknown>) => ({ id: 'r', type: 'rest', config: rest.validateConfig(cfg) });

  it('follows page pagination until a short page and sends auth', async () => {
    const r = await rest.query(ds({ url: `${base}/page`, rowsPath: 'items', auth: { type: 'bearer' }, authSecret: 'tok', pagination: { type: 'page', size: 2, sizeParam: 'per' } }), { table: TABLE }, ctx());
    expect(r.rows.map((x) => x.id)).toEqual([1, 2, 3, 4, 99]);
    expect(seen[0].headers.authorization).toBe('Bearer tok');
    expect(seen[0].url).toBe('/page?page=1&per=2');
  });

  it('follows cursors and puts API keys where asked', async () => {
    const r = await rest.query(ds({ url: `${base}/cursor`, rowsPath: 'rows', auth: { type: 'apikey', keyName: 'key', keyIn: 'query' }, authSecret: 's', pagination: { type: 'cursor', cursorPath: 'next' } }), { table: TABLE }, ctx());
    expect(r.rows.map((x) => x.id)).toEqual([1, 2]);
    expect(seen[1].url).toBe('/cursor?key=s&cursor=abc');
    await rest.testConnection(ds({ url: `${base}/`, auth: { type: 'basic', username: 'u' }, authSecret: 'p' }));
    expect(seen.at(-1)!.headers.authorization).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
  });

  it.each([['/401', /refused the request/], ['/404', /404/], ['/500', /status 500/], ['/html', /not valid JSON/]])('reports %s', async (path, msg) => {
    await expect(rest.discoverSchema(ds({ url: `${base}${path}` }))).rejects.toThrow(msg);
  });

  it('still refuses private addresses that are not allowed', async () => {
    process.env.PAARVIX_REST_ALLOWED_HOSTS = '';
    await expect(rest.discoverSchema(ds({ url: `${base}/` }))).rejects.toThrow(/private or local/);
    process.env.PAARVIX_REST_ALLOWED_HOSTS = '127.0.0.1';
  });
});
