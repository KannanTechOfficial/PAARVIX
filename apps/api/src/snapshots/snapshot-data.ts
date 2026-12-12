/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { gunzipSync, gzipSync } from 'node:zlib';
import {
  type DashboardConfig, type FilterValues, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_ROWS_PER_PANEL, SNAPSHOT_QUERY_MARK, type SnapshotDocument,
  type SnapshotPanelData, panelQueriesOf,
} from '@paarvix/shared';

/**
 * The layout and panel settings without anything that points at live data: saved query ids become a
 * marker (and queries written in a panel, expressions and query options are dropped), query-driven filter choices lose their query, and data, panel header and dashboard links are dropped (they lead to live pages).
 */
export function stripConfig(cfg: DashboardConfig): DashboardConfig {
  const { links: _dashLinks, ...base } = cfg;
  return {
    ...base,
    panels: cfg.panels.map((p) => {
      const { links: _links, ...viz } = p.viz;
      // Queries written in the panel hold SQL or PromQL, and expressions name them: neither is kept.
      const { queries: _q, expressions: _e, merge: _m, queryOptions: _o, links: _l, ...rest } = p;
      return { ...rest, queryId: panelQueriesOf(p).length ? SNAPSHOT_QUERY_MARK : undefined, viz };
    }),
    filters: (cfg.filters ?? []).map((f) => {
      const { optionsQueryId: _drop, ...rest } = f;
      return rest;
    }),
  };
}

/** A result as runPanel returns it. Only the listed keys are copied; anything else is dropped. */
export interface PanelResultLike {
  fields?: unknown;
  rows?: unknown;
  truncated?: unknown;
  timeSeries?: unknown;
  ranAt?: unknown;
  durationMs?: unknown;
}

const size = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

/** Keeps the panel's rows within the row limit and what is left of the size budget. Returns the bytes used. */
export function freezePanel(result: PanelResultLike, budget: number): { data: SnapshotPanelData; bytes: number } {
  const fields = Array.isArray(result.fields) ? result.fields.map(String) : [];
  const all = Array.isArray(result.rows) ? (result.rows as Record<string, unknown>[]) : [];
  const base: SnapshotPanelData = {
    fields,
    rows: [],
    truncated: result.truncated === true,
    ...(result.timeSeries === true ? { timeSeries: true } : {}),
    ranAt: typeof result.ranAt === 'string' ? result.ranAt : new Date().toISOString(),
    durationMs: typeof result.durationMs === 'number' ? result.durationMs : 0,
  };
  // Only the named columns are kept, so nothing the result carried besides the rows can slip in.
  let rows = all.slice(0, MAX_SNAPSHOT_ROWS_PER_PANEL).map((r) => Object.fromEntries(fields.map((f) => [f, r?.[f] ?? null])));
  if (all.length > rows.length) base.warning = 'rows';
  let bytes = size({ ...base, rows });
  if (bytes > budget) {
    // Cut rows until it fits; with no room at all, keep the panel without data.
    const per = bytes / Math.max(rows.length, 1);
    rows = rows.slice(0, Math.max(0, Math.floor((budget - 512) / per)));
    base.warning = 'bytes';
    bytes = size({ ...base, rows });
    while (rows.length && bytes > budget) {
      rows = rows.slice(0, Math.floor(rows.length * 0.8));
      bytes = size({ ...base, rows });
    }
  }
  if (base.warning) base.truncated = true;
  return { data: { ...base, rows }, bytes };
}

export const SNAPSHOT_BUDGET = MAX_SNAPSHOT_BYTES;

export function pack(panels: Record<string, SnapshotPanelData>): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(panels)));
}

export function unpack(data: Uint8Array): Record<string, SnapshotPanelData> {
  return JSON.parse(gunzipSync(Buffer.from(data)).toString('utf8')) as Record<string, SnapshotPanelData>;
}

/** A stored snapshot row as a viewer needs it. The same shape for the app and for a share link; no ids of people or sources. */
export function snapshotDocument(s: {
  name: string; title: string; description: string | null; config: unknown; filters: unknown; createdAt: Date; expiresAt: Date | null; data: Uint8Array;
}): SnapshotDocument {
  return {
    name: s.name,
    title: s.title,
    description: s.description,
    config: s.config as DashboardConfig,
    filters: (s.filters ?? {}) as FilterValues,
    createdAt: s.createdAt.toISOString(),
    expiresAt: s.expiresAt?.toISOString() ?? null,
    panels: unpack(s.data),
  };
}
