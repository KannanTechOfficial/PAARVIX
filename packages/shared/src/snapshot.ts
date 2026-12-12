/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { z } from 'zod';
import type { DashboardConfig } from './dashboard';
import type { FilterValues } from './filters';

/**
 * Snapshots. A frozen copy of a dashboard with the data it showed at one moment. The server runs every
 * panel as the person taking it (their row rules applied) and keeps the rows; opening a snapshot runs no query.
 * People outside open one through an ordinary share link (password and expiry work the same way).
 */
export const SNAPSHOT_EXPIRY_CHOICES = ['1h', '1d', '7d', 'never'] as const;
export type SnapshotExpiry = (typeof SNAPSHOT_EXPIRY_CHOICES)[number];

export const SNAPSHOT_EXPIRY_MS: Record<SnapshotExpiry, number | null> = {
  '1h': 3_600_000,
  '1d': 86_400_000,
  '7d': 7 * 86_400_000,
  never: null,
};

/** Rows kept per panel. More are cut and the panel says so. */
export const MAX_SNAPSHOT_ROWS_PER_PANEL = 5000;
/** All panels together, as JSON before compression. Panels past the limit are kept with fewer or no rows. */
export const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;
export const MAX_SNAPSHOTS_PER_DASHBOARD = 50;
/** Stands in for a panel's query id in a stored snapshot, so the viewer knows the panel has data. */
export const SNAPSHOT_QUERY_MARK = 'snapshot';

/** What a client may send to take a snapshot. Anything else is refused. */
export const snapshotInputSchema = z
  .object({
    name: z.string().trim().max(80).optional(),
    /** Filter values and time range (key $time) in force when the snapshot is taken. */
    filters: z.record(z.string().max(100), z.array(z.string().max(200)).max(100)).optional(),
    expires: z.enum(SNAPSHOT_EXPIRY_CHOICES).optional(),
  })
  .strict();
export type SnapshotInput = z.input<typeof snapshotInputSchema>;

/** One panel's frozen data. Only these keys are kept from a query result. */
export interface SnapshotPanelData {
  fields: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  timeSeries?: boolean;
  ranAt: string;
  durationMs: number;
  /** Why the rows are incomplete or missing: too many rows, the size limit, or a query error. */
  warning?: 'rows' | 'bytes' | 'error';
  /** The query error, when the panel failed at capture time. */
  error?: string;
}

export interface SnapshotSummary {
  id: string;
  dashboardId: string;
  dashboardTitle: string;
  name: string;
  createdAt: string;
  expiresAt: string | null;
  creator: { id: string; name: string };
  /** Panels whose data was cut or left out. */
  warnings: number;
  sizeBytes: number;
  /** Share links that still open it. */
  activeLinks: number;
  canDelete: boolean;
}

/**
 * What a viewer needs to draw a snapshot. No data source, query, person or role ids.
 * Panels are keyed by panel id, or "panelId::value" for a repeated panel.
 */
export interface SnapshotDocument {
  name: string;
  title: string;
  description: string | null;
  config: DashboardConfig;
  filters: FilterValues;
  createdAt: string;
  expiresAt: string | null;
  panels: Record<string, SnapshotPanelData>;
}
