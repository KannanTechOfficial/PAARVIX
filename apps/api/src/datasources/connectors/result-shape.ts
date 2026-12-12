/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import type { QueryResult } from '@paarvix/shared';

const STAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

/**
 * True when the first column holds times and every other column holds numbers (or nothing),
 * so charts can draw each column as a series without being told which.
 */
export function isTimeSeries(fields: string[], rows: Record<string, unknown>[]): boolean {
  if (fields.length < 2 || !rows.length) return false;
  const [time, ...rest] = fields;
  const sample = rows.slice(0, 50);
  if (!sample.every((r) => typeof r[time] === 'string' && STAMP.test(r[time] as string))) return false;
  return rest.every((f) => sample.every((r) => r[f] === null || r[f] === undefined || typeof r[f] === 'number'));
}

export function withShape(r: QueryResult): QueryResult {
  return isTimeSeries(r.fields, r.rows) ? { ...r, timeSeries: true } : r;
}

/** Parses a JSON answer, or explains that the address did not answer like the expected server. */
export function parseJson(body: Buffer, what: string): unknown {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new BadRequestException(`The server did not answer like ${what}. Check the address.`);
  }
}

/** Checks a server address typed into a data source form: http or https, no sign-in details, no ? or #. */
export function cleanServerUrl(raw: unknown, example: string): string {
  const url = (typeof raw === 'string' ? raw : '').trim().replace(/\/+$/, '');
  try {
    if (url.length > 2000) throw new Error();
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
    if (u.username || u.password || u.search || u.hash) throw new Error();
  } catch {
    throw new BadRequestException(`Enter the server address, e.g. ${example}, without sign-in details or ?`);
  }
  return url;
}

export const text = (v: unknown, max: number, what: string): string => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' && typeof v !== 'number') throw new BadRequestException(`${what} must be text`);
  const s = String(v).trim();
  if (s.length > max) throw new BadRequestException(`${what} is too long`);
  if (/[\r\n\0]/.test(s)) throw new BadRequestException(`${what} is not valid`);
  return s;
};
