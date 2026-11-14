/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import type { QueryResult, QuerySpec, SecurityContext, TableSchema } from '@paarvix/shared';
import type { Connector, LoadedDatasource } from './connector';
import { parsePath, selectRows, valueAt } from './json-path';
import { runMemoryQuery, toMemoryTable, type MemoryTable } from './memory-query';
import { safeFetch } from './safe-fetch';

/** Each source shows as one table with this name. */
export const TABLE = 'data';
const PAGE_BYTES = 10 * 1024 * 1024;
const TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_ITEMS = 100_000;
const MAX_PAGES = 50;
const TIMEOUT_MS = 20_000;
const MAX_STATIC_BYTES = 5 * 1024 * 1024;
const MAX_HEADERS = 20;
const MAX_BODY = 100_000;
// Headers Paarvix sets itself, or that would let a header field smuggle a second request.
const RESERVED_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'cookie', 'authorization']);

type AuthType = 'none' | 'bearer' | 'basic' | 'apikey';
type PageType = 'none' | 'page' | 'offset' | 'cursor';

interface RestConfig {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  rowsPath: string;
  auth: { type: AuthType; username?: string; keyName?: string; keyIn?: 'header' | 'query' };
  authSecret?: string;
  pagination: { type: PageType; param?: string; sizeParam?: string; size?: number; start?: number; maxPages?: number; cursorPath?: string };
}

const str = (v: unknown, max: number, what: string): string => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new BadRequestException(`${what} must be text`);
  if (v.length > max) throw new BadRequestException(`${what} is too long`);
  return v.trim();
};
const PARAM = /^[A-Za-z0-9_.\-[\]]{1,64}$/;
const HEADER = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

function validateRest(raw: unknown): Record<string, unknown> {
  const r = (raw ?? {}) as Record<string, any>;
  const url = str(r.url, 2000, 'Address');
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
  } catch {
    throw new BadRequestException('Enter a full address starting with https:// or http://');
  }
  const method = r.method === 'POST' ? 'POST' : 'GET';

  const headers: Record<string, string> = {};
  const rawHeaders = r.headers && typeof r.headers === 'object' ? Object.entries(r.headers as Record<string, unknown>) : [];
  if (rawHeaders.length > MAX_HEADERS) throw new BadRequestException(`At most ${MAX_HEADERS} headers`);
  for (const [k, v] of rawHeaders) {
    if (!HEADER.test(k)) throw new BadRequestException(`Header name ${k.slice(0, 40)} is not valid`);
    if (RESERVED_HEADERS.has(k.toLowerCase())) throw new BadRequestException(`Set ${k} with the authentication fields, or leave it out`);
    const value = str(v, 2000, `Header ${k}`);
    if (/[\r\n\0]/.test(value)) throw new BadRequestException(`Header ${k} is not valid`);
    headers[k] = value;
  }

  const body = method === 'POST' ? str(r.body, MAX_BODY, 'Request body') : '';
  if (body) {
    try {
      JSON.parse(body);
    } catch {
      throw new BadRequestException('The request body must be JSON');
    }
  }
  const rowsPath = str(r.rowsPath, 200, 'Rows path');
  parsePath(rowsPath);

  const a = (r.auth ?? {}) as Record<string, unknown>;
  const type = (['bearer', 'basic', 'apikey'].includes(a.type as string) ? a.type : 'none') as AuthType;
  const auth: RestConfig['auth'] = { type };
  if (type === 'basic') auth.username = str(a.username, 200, 'User name');
  if (type === 'apikey') {
    auth.keyName = str(a.keyName, 64, 'Key name') || 'X-API-Key';
    auth.keyIn = a.keyIn === 'query' ? 'query' : 'header';
    if (!(auth.keyIn === 'query' ? PARAM : HEADER).test(auth.keyName)) throw new BadRequestException('Key name is not valid');
  }
  const authSecret = str(r.authSecret, 4000, 'Secret');
  if (/[\r\n\0]/.test(authSecret)) throw new BadRequestException('Secret is not valid');
  if (type !== 'none' && !authSecret) throw new BadRequestException('Enter the token, password or key');

  const p = (r.pagination ?? {}) as Record<string, unknown>;
  const ptype = (['page', 'offset', 'cursor'].includes(p.type as string) ? p.type : 'none') as PageType;
  const pagination: RestConfig['pagination'] = { type: ptype };
  if (ptype !== 'none') {
    pagination.param = str(p.param, 64, 'Page parameter') || (ptype === 'page' ? 'page' : ptype === 'offset' ? 'offset' : 'cursor');
    if (!PARAM.test(pagination.param)) throw new BadRequestException('Page parameter is not valid');
    pagination.maxPages = Math.min(Math.max(Math.floor(Number(p.maxPages) || 10), 1), MAX_PAGES);
    if (ptype === 'cursor') {
      pagination.cursorPath = str(p.cursorPath, 200, 'Cursor path');
      if (!pagination.cursorPath) throw new BadRequestException('Enter where the next cursor is in the response');
      parsePath(pagination.cursorPath);
    } else {
      pagination.sizeParam = str(p.sizeParam, 64, 'Size parameter');
      if (pagination.sizeParam && !PARAM.test(pagination.sizeParam)) throw new BadRequestException('Size parameter is not valid');
      pagination.size = Math.min(Math.max(Math.floor(Number(p.size) || 100), 1), 10_000);
      pagination.start = Math.max(Math.floor(Number(p.start ?? (ptype === 'page' ? 1 : 0)) || 0), 0);
    }
  }
  return { url, method, headers, ...(body && { body }), rowsPath, auth, pagination, ...(authSecret && { authSecret }) };
}

function parseJson(buf: Buffer | string): unknown {
  try {
    return JSON.parse(typeof buf === 'string' ? buf : buf.toString('utf8').replace(/^﻿/, ''));
  } catch {
    throw new BadRequestException('The response is not valid JSON');
  }
}

/** Calls the API, following the configured pagination, and returns every row item. */
async function fetchItems(cfg: RestConfig): Promise<unknown[]> {
  const items: unknown[] = [];
  let total = 0;
  let cursor: string | undefined;
  const p = cfg.pagination;
  const pages = p.type === 'none' ? 1 : p.maxPages ?? 10;
  for (let n = 0; n < pages; n++) {
    const url = new URL(cfg.url);
    const headers: Record<string, string> = { ...cfg.headers };
    if (cfg.auth.type === 'bearer') headers.authorization = `Bearer ${cfg.authSecret}`;
    if (cfg.auth.type === 'basic') headers.authorization = `Basic ${Buffer.from(`${cfg.auth.username ?? ''}:${cfg.authSecret}`).toString('base64')}`;
    if (cfg.auth.type === 'apikey') {
      if (cfg.auth.keyIn === 'query') url.searchParams.set(cfg.auth.keyName!, cfg.authSecret ?? '');
      else headers[cfg.auth.keyName!] = cfg.authSecret ?? '';
    }
    if (p.type === 'page') url.searchParams.set(p.param!, String((p.start ?? 1) + n));
    if (p.type === 'offset') url.searchParams.set(p.param!, String((p.start ?? 0) + n * (p.size ?? 100)));
    if ((p.type === 'page' || p.type === 'offset') && p.sizeParam) url.searchParams.set(p.sizeParam, String(p.size));
    if (p.type === 'cursor' && cursor) url.searchParams.set(p.param!, cursor);
    if (cfg.body) headers['content-type'] = 'application/json';

    const res = await safeFetch(url.toString(), { method: cfg.method, headers, body: cfg.body, maxBytes: PAGE_BYTES, timeoutMs: TIMEOUT_MS });
    if (res.status === 401 || res.status === 403) throw new BadRequestException(`The API refused the request (${res.status}). Check the authentication.`);
    if (res.status === 404) throw new BadRequestException('The API answered 404: nothing at that address');
    if (res.status < 200 || res.status >= 300) throw new BadRequestException(`The API answered with status ${res.status}`);
    total += res.body.length;
    if (total > TOTAL_BYTES) throw new BadRequestException('The responses together are larger than 50 MB');
    const json = parseJson(res.body);
    const page = selectRows(json, cfg.rowsPath);
    items.push(...page.slice(0, MAX_ITEMS - items.length));
    if (items.length >= MAX_ITEMS || !page.length) break;
    if (p.type === 'cursor') {
      const next = valueAt(json, p.cursorPath);
      if (next === undefined || next === null || next === '' || String(next) === cursor) break;
      cursor = String(next);
    } else if (p.type !== 'none' && page.length < (p.size ?? 100)) break;
  }
  return items;
}

/** REST/JSON APIs (`rest`) and pasted JSON (`json`). Both read-only, one table each, queried in memory. */
export function restConnector(type: 'rest' | 'json'): Connector {
  const load = async (ds: LoadedDatasource): Promise<MemoryTable> => {
    if (type === 'json') {
      const items = selectRows(parseJson(String(ds.config.data ?? '')), ds.config.rowsPath);
      return toMemoryTable(TABLE, items.slice(0, MAX_ITEMS));
    }
    return toMemoryTable(TABLE, await fetchItems(ds.config as unknown as RestConfig));
  };
  return {
    type,
    capabilities: { supportsRawSql: false, supportsWrite: false },
    // Pasted JSON is the data itself: stored encrypted like a secret and never sent back to the browser.
    secretFields: type === 'rest' ? ['authSecret'] : ['data'],

    validateConfig(raw: unknown) {
      if (type === 'rest') return validateRest(raw);
      const r = (raw ?? {}) as Record<string, unknown>;
      const data = typeof r.data === 'string' ? r.data : '';
      if (!data.trim()) throw new BadRequestException('Paste the JSON data');
      if (Buffer.byteLength(data) > MAX_STATIC_BYTES) throw new BadRequestException('Pasted JSON must be 5 MB or smaller');
      const rowsPath = str(r.rowsPath, 200, 'Rows path');
      if (!selectRows(parseJson(data), rowsPath).length) throw new BadRequestException('No rows were found at that path');
      return { data, rowsPath };
    },

    async testConnection(ds) {
      const t = await load(ds);
      if (!t.rows.length) throw new Error('Connected, but no rows were found. Check the rows path.');
    },

    async discoverSchema(ds): Promise<TableSchema[]> {
      return [(await load(ds)).schema];
    },

    async query(ds, spec: QuerySpec, ctx: SecurityContext): Promise<QueryResult> {
      return runMemoryQuery(await load(ds), spec, ctx);
    },
  };
}
