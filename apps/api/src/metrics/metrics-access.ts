/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { timingSafeEqual } from 'node:crypto';

export type MetricsAccess = 'ok' | 'off' | 'unauthorised' | 'forbidden';

/** Tokens shorter than this are refused, so a guessable token never opens the endpoint. */
export const MIN_METRICS_TOKEN = 16;

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Who may read /api/metrics. Off unless the admin turns it on:
 * - PAARVIX_METRICS_TOKEN set (16+ characters): anyone sending "Authorization: Bearer <token>".
 * - else PAARVIX_METRICS=local: requests from this machine only.
 * - else off: the endpoint answers "not found".
 */
export function metricsAccess(env: NodeJS.ProcessEnv, ip: string | undefined, authorization: string | undefined): MetricsAccess {
  const token = env.PAARVIX_METRICS_TOKEN?.trim();
  if (token) {
    if (token.length < MIN_METRICS_TOKEN) return 'off';
    const sent = /^Bearer\s+(.+)$/i.exec(authorization ?? '')?.[1]?.trim();
    return sent && sameText(sent, token) ? 'ok' : 'unauthorised';
  }
  if (env.PAARVIX_METRICS?.trim().toLowerCase() === 'local') return ip && LOOPBACK.has(ip) ? 'ok' : 'forbidden';
  return 'off';
}
