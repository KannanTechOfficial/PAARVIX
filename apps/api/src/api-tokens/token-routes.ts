/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { SetMetadata } from '@nestjs/common';

export const NO_API_TOKENS_KEY = 'pvx:no-api-tokens';

/**
 * The route (or every route of the controller) refuses API tokens and needs a signed-in person.
 * Used for sign-in settings, sessions, two-step sign-in and token management, so a leaked token
 * can never make more tokens, change the owner's sign-in or manage service accounts.
 */
export const NoApiTokens = () => SetMetadata(NO_API_TOKENS_KEY, true);

/**
 * POST routes that only read data. A read-only token may call these and any GET route; nothing else.
 * Paths are the server's route patterns, after /api/v1 is mapped to /api.
 */
export const READ_ONLY_POST_ROUTES = new Set([
  '/api/dashboards/:id/panels/:panelId/data',
  '/api/dashboards/:id/filters/:filterId/options',
  '/api/dashboards/io/export',
  '/api/dashboards/io/preview',
  '/api/queries/run',
  '/api/saved-queries/:id/run',
  '/api/datasources/:id/query',
  '/api/datasources/:id/data',
  '/api/datasources/:id/test',
  '/api/datasources/:id/prometheus/lookup',
]);

/** True when a read-only token may make this request. */
export function readOnlyAllows(method: string, routePattern: string | undefined): boolean {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return true;
  return m === 'POST' && !!routePattern && READ_ONLY_POST_ROUTES.has(routePattern);
}

/** Requests to /api/v1/... are served by the same routes as /api/...; v1 is the stable, documented address. */
export function rewriteApiV1(url: string): string {
  if (url === '/api/v1' || url.startsWith('/api/v1/') || url.startsWith('/api/v1?')) return `/api${url.slice('/api/v1'.length)}`;
  return url;
}
