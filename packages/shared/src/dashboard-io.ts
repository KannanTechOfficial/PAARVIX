/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Dashboards as code: the JSON file a dashboard (or every dashboard) is exported to and imported from.
 * See docs/guide/dashboard-import-export.md for the format.
 *
 * - Data sources are named placeholders ({ ref, name, type }), never ids, connection details or secrets.
 *   On import each placeholder is mapped to a data source on the receiving server.
 * - Saved queries travel with the dashboard, pointing at a data source placeholder. Panels and filters
 *   point at query placeholders.
 * - schemaVersion is the file format's version. Older files are upgraded by upgradeDashboardDocument,
 *   so a file exported today can still be imported after the format changes.
 * - tags and folder are optional; a server that does not support them ignores them.
 * - Version 2: a panel lists its queries (A, B, ...), each a query placeholder or a query written in the panel
 *   with a data source placeholder, plus its expressions, merge setting and query options. Version 1 files,
 *   with one queryId per panel, are upgraded on import.
 *
 * This schema checks shape and size. The server then checks every panel option in full, as it does for
 * any dashboard save, so nothing unknown or unsafe is stored.
 */
import { z } from 'zod';
import { MAX_PANELS, MAX_SECTIONS, PANEL_ROLES, PANEL_VIZ_TYPES } from './dashboard';
import { MAX_FILTERS } from './filters';
import { MAX_PANEL_EXPRESSIONS, MAX_PANEL_QUERIES, PANEL_REF_ID } from './panel-queries';

export const DASHBOARD_FILE_FORMAT = 'paarvix-dashboards';
/** The current file format version. Raise it, and add a step to DOCUMENT_UPGRADES, when the format changes. */
export const DASHBOARD_FILE_VERSION = 2;
/** Largest file the server accepts (characters of JSON). Matches the API's request size limit. */
export const MAX_IMPORT_CHARS = 900_000;
export const MAX_IMPORT_DASHBOARDS = 200;
export const MAX_IMPORT_QUERIES = 1000;
export const MAX_IMPORT_DATASOURCES = 100;
/** A placeholder, e.g. "ds-1" or "q-12". */
export const IO_REF = /^[a-z][a-z0-9-]{0,39}$/;
/** A dashboard's portable id: its address name ("slug"). */
export const DASHBOARD_UID = /^[a-z0-9][a-z0-9-]{1,63}$/;

const ref = z.string().regex(IO_REF, 'must be a short placeholder like "ds-1"');
const shortText = (max: number) => z.string().max(max);

/** One of a panel's queries in a file: a query placeholder, or a query written in the panel on a data source placeholder. */
const panelFileQuerySchema = z.object({
  refId: z.string().regex(PANEL_REF_ID),
  queryId: ref.optional(),
  inline: z.object({
    datasource: ref,
    kind: z.enum(['builder', 'sql', 'promql']),
    sql: z.string().max(100_000).optional(),
    spec: z.record(z.string(), z.unknown()).optional(),
  }).optional(),
  hide: z.boolean().optional(),
});

const panelSchema = z.object({
  id: z.string().min(1).max(64),
  title: shortText(200),
  /** Version 1 only: a query placeholder from the file's queries list. Upgraded into queries. */
  queryId: ref.optional(),
  queries: z.array(panelFileQuerySchema).max(MAX_PANEL_QUERIES).optional(),
  // Checked in full by the server when the dashboard is saved.
  expressions: z.array(z.looseObject({ refId: z.string().max(10) })).max(MAX_PANEL_EXPRESSIONS).optional(),
  merge: z.looseObject({}).optional(),
  queryOptions: z.looseObject({}).optional(),
  // Panel options are checked in full by the server when the dashboard is saved.
  viz: z.looseObject({ type: z.enum(PANEL_VIZ_TYPES as [string, ...string[]]) }),
  role: z.enum(PANEL_ROLES as [string, ...string[]]).optional(),
  section: z.string().max(64).optional(),
  noCache: z.boolean().optional(),
  // Header links, description and background are checked in full by the server when the dashboard is saved.
  description: shortText(500).optional(),
  transparent: z.boolean().optional(),
  links: z.array(z.looseObject({ title: shortText(100), url: shortText(2000) })).max(10).optional(),
  x: z.int().min(0).max(100),
  y: z.int().min(0).max(10_000),
  w: z.int().min(1).max(100),
  h: z.int().min(1).max(100),
});

const filterSchema = z.looseObject({
  id: z.string().max(30),
  label: shortText(100),
  type: z.string().max(20),
  optionsQueryId: ref.optional(),
});

export const dashboardFileConfigSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  sections: z.array(z.object({ id: z.string().min(1).max(64), title: shortText(120), repeat: shortText(30).optional() })).max(MAX_SECTIONS).optional(),
  panels: z.array(panelSchema).max(MAX_PANELS),
  filters: z.array(filterSchema).max(MAX_FILTERS).optional(),
  time: z.object({
    default: shortText(40).optional(), refresh: shortText(10).optional(), timezone: shortText(64).optional(), weekStart: shortText(10).optional(),
  }).optional(),
  links: z.array(z.looseObject({ kind: shortText(20), title: shortText(100) })).max(20).optional(),
});

export const dashboardFileEntrySchema = z.object({
  uid: z.string().regex(DASHBOARD_UID, 'must be lower-case letters, digits and dashes'),
  title: z.string().trim().min(2).max(120),
  description: shortText(300).optional(),
  /** Optional; ignored by servers without tags. */
  tags: z.array(shortText(50)).max(20).optional(),
  /** Optional folder path such as "College/Exams"; ignored by servers without folders. */
  folder: shortText(300).optional(),
  config: dashboardFileConfigSchema,
});

export const dashboardFileDatasourceSchema = z.object({
  ref,
  name: z.string().min(1).max(100),
  type: z.string().min(1).max(40),
});

export const dashboardFileQuerySchema = z.object({
  ref,
  name: z.string().min(1).max(100),
  description: shortText(300).optional(),
  /** Absent when the file holds only a link by name: import then uses a saved query with this name. */
  kind: z.enum(['builder', 'sql', 'promql']).optional(),
  datasource: ref,
  spec: z.record(z.string(), z.unknown()).optional(),
  sql: z.string().max(100_000).optional(),
});

export const dashboardDocumentSchema = z
  .object({
    format: z.literal(DASHBOARD_FILE_FORMAT),
    schemaVersion: z.literal(DASHBOARD_FILE_VERSION),
    /** The Paarvix version that wrote the file. Informational. */
    paarvixVersion: shortText(40),
    exportedAt: shortText(40).optional(),
    datasources: z.array(dashboardFileDatasourceSchema).max(MAX_IMPORT_DATASOURCES),
    queries: z.array(dashboardFileQuerySchema).max(MAX_IMPORT_QUERIES),
    dashboards: z.array(dashboardFileEntrySchema).min(1).max(MAX_IMPORT_DASHBOARDS),
  })
  .superRefine((doc, ctx) => {
    const dsRefs = new Set<string>();
    for (const d of doc.datasources) {
      if (dsRefs.has(d.ref)) ctx.addIssue({ code: 'custom', message: `Data source placeholder "${d.ref}" is listed twice` });
      dsRefs.add(d.ref);
    }
    const qRefs = new Set<string>();
    for (const q of doc.queries) {
      if (qRefs.has(q.ref)) ctx.addIssue({ code: 'custom', message: `Query placeholder "${q.ref}" is listed twice` });
      qRefs.add(q.ref);
      if (!dsRefs.has(q.datasource)) ctx.addIssue({ code: 'custom', message: `Query "${q.name}" uses an unknown data source placeholder "${q.datasource}"` });
    }
    const uids = new Set<string>();
    for (const d of doc.dashboards) {
      if (uids.has(d.uid)) ctx.addIssue({ code: 'custom', message: `Dashboard id "${d.uid}" is listed twice` });
      uids.add(d.uid);
      for (const p of d.config.panels) {
        if (p.queryId && !qRefs.has(p.queryId)) ctx.addIssue({ code: 'custom', message: `Panel "${p.title || p.id}" uses an unknown query placeholder "${p.queryId}"` });
        for (const q of p.queries ?? []) {
          if (q.queryId && !qRefs.has(q.queryId)) ctx.addIssue({ code: 'custom', message: `Panel "${p.title || p.id}" uses an unknown query placeholder "${q.queryId}"` });
          if (q.inline && !dsRefs.has(q.inline.datasource)) ctx.addIssue({ code: 'custom', message: `Panel "${p.title || p.id}" uses an unknown data source placeholder "${q.inline.datasource}"` });
          if (!q.queryId === !q.inline) ctx.addIssue({ code: 'custom', message: `Panel "${p.title || p.id}": query ${q.refId} needs either a query placeholder or a query of its own` });
        }
      }
      for (const f of d.config.filters ?? []) {
        if (f.optionsQueryId && !qRefs.has(f.optionsQueryId)) ctx.addIssue({ code: 'custom', message: `Filter "${f.label}" uses an unknown query placeholder "${f.optionsQueryId}"` });
      }
    }
  });

export type DashboardDocument = z.infer<typeof dashboardDocumentSchema>;
export type DashboardFileEntry = z.infer<typeof dashboardFileEntrySchema>;
export type DashboardFileQuery = z.infer<typeof dashboardFileQuerySchema>;
export type DashboardFileDatasource = z.infer<typeof dashboardFileDatasourceSchema>;

export class DashboardFileError extends Error {}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** JSON text to a plain value. Refuses oversized text and keys that could alter object prototypes. */
export function parseDashboardJson(text: unknown): unknown {
  if (typeof text !== 'string' || !text.trim()) throw new DashboardFileError('The file is empty');
  if (text.length > MAX_IMPORT_CHARS) throw new DashboardFileError(`The file is too large (limit ${Math.round(MAX_IMPORT_CHARS / 1000)} KB)`);
  try {
    return JSON.parse(text, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) throw new DashboardFileError(`The file contains a key that is not allowed: "${key}"`);
      return value;
    });
  } catch (e) {
    if (e instanceof DashboardFileError) throw e;
    throw new DashboardFileError('The file is not valid JSON');
  }
}

/** One step: a document at version N becomes a document at version N + 1. */
export type DocumentUpgrade = (doc: Record<string, unknown>) => Record<string, unknown>;

/**
 * Format upgrades, keyed by the version they upgrade from. Version 0 is a single dashboard as the
 * API returns it ({ title, config, ... }), so a copied dashboard can be imported too.
 * When the format changes: raise DASHBOARD_FILE_VERSION and add the step from the previous version here.
 */
export const DOCUMENT_UPGRADES: Record<number, DocumentUpgrade> = {
  0: (doc) => ({
    format: DASHBOARD_FILE_FORMAT,
    schemaVersion: 1,
    paarvixVersion: 'unknown',
    datasources: [],
    queries: [],
    dashboards: [
      {
        uid: typeof doc['slug'] === 'string' && DASHBOARD_UID.test(doc['slug']) ? doc['slug'] : 'imported-dashboard',
        title: doc['title'],
        ...(typeof doc['description'] === 'string' && { description: doc['description'] }),
        // Panels pointed at this server's saved queries; without the queries they cannot be brought along.
        config: stripQueryIds(doc['config']),
      },
    ],
  }),
  // Version 2: one queryId per panel becomes the panel's query A.
  1: (doc) => ({
    ...doc,
    schemaVersion: 2,
    dashboards: Array.isArray(doc['dashboards'])
      ? doc['dashboards'].map((d) => {
        if (!d || typeof d !== 'object') return d;
        const config = (d as { config?: unknown }).config as { panels?: unknown } | undefined;
        if (!config || typeof config !== 'object' || !Array.isArray(config.panels)) return d;
        const panels = config.panels.map((p) => {
          if (!p || typeof p !== 'object') return p;
          const { queryId, ...rest } = p as Record<string, unknown>;
          if (typeof queryId !== 'string' || Array.isArray(rest['queries'])) return rest;
          return { ...rest, queries: [{ refId: 'A', queryId }] };
        });
        return { ...d, config: { ...config, panels } };
      })
      : doc['dashboards'],
  }),
};

function stripQueryIds(config: unknown): unknown {
  if (!config || typeof config !== 'object') return config;
  const c = config as { panels?: unknown; filters?: unknown };
  return {
    ...c,
    panels: Array.isArray(c.panels) ? c.panels.map((p) => (p && typeof p === 'object' ? { ...p, queryId: undefined, queries: undefined, expressions: undefined } : p)) : c.panels,
    filters: Array.isArray(c.filters) ? c.filters.map((f) => (f && typeof f === 'object' ? { ...f, optionsQueryId: undefined } : f)) : c.filters,
  };
}

/** The file's format version: 0 for a bare dashboard object, else its schemaVersion. */
function versionOf(doc: Record<string, unknown>): number {
  if (doc['format'] !== DASHBOARD_FILE_FORMAT) {
    if ('config' in doc && 'title' in doc) return 0;
    throw new DashboardFileError('This is not a Paarvix dashboard file');
  }
  const v = doc['schemaVersion'];
  if (!Number.isInteger(v) || (v as number) < 1) throw new DashboardFileError('The file has no valid schemaVersion');
  return v as number;
}

/** Brings any older file to the current format version. Newer files are refused with a clear message. */
export function upgradeDashboardDocument(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new DashboardFileError('This is not a Paarvix dashboard file');
  let doc = raw as Record<string, unknown>;
  let version = versionOf(doc);
  if (version > DASHBOARD_FILE_VERSION) throw new DashboardFileError('This file was made by a newer version of Paarvix. Update Paarvix to import it.');
  while (version < DASHBOARD_FILE_VERSION) {
    const step = DOCUMENT_UPGRADES[version];
    if (!step) throw new DashboardFileError(`Files of version ${version} cannot be upgraded`);
    doc = step(doc);
    version += 1;
  }
  return doc;
}

/** Text or a parsed value to a checked, current-version document. Throws DashboardFileError with readable messages. */
export function readDashboardDocument(input: unknown): DashboardDocument {
  const raw = typeof input === 'string' ? parseDashboardJson(input) : input;
  const result = dashboardDocumentSchema.safeParse(upgradeDashboardDocument(raw));
  if (!result.success) {
    const lines = result.error.issues.slice(0, 5).map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
    throw new DashboardFileError(`The file is not a valid dashboard file. ${lines.join('; ')}`);
  }
  return result.data;
}

/** What to do when an imported dashboard's uid already exists here. */
export type ImportClashMode = 'overwrite' | 'copy';

export interface ImportPreview {
  dashboards: { uid: string; title: string; panels: number; tags: string[]; folder: string | null; existing: { id: string; title: string } | null }[];
  datasources: { ref: string; name: string; type: string; candidates: { id: string; name: string }[]; suggested: string | null }[];
  queries: { ref: string; name: string; datasource: string; mode: 'create' | 'link'; linkTo: { id: string; name: string } | null }[];
  warnings: string[];
}

export interface ImportRequest {
  /** The file's JSON text. */
  text: string;
  /** Data source placeholder ref to the id of a data source on this server. */
  datasourceMap: Record<string, string>;
  onClash: ImportClashMode;
}

export interface ImportResult {
  dashboards: { uid: string; id: string; title: string; action: 'created' | 'overwritten' | 'copied' }[];
  queriesCreated: number;
  warnings: string[];
}

/** For each placeholder: a data source of the same type, preferring the same name. */
export function suggestDatasource(
  placeholder: { name: string; type: string },
  available: readonly { id: string; name: string; type: string }[],
): { candidates: { id: string; name: string }[]; suggested: string | null } {
  const candidates = available.filter((d) => d.type === placeholder.type).map((d) => ({ id: d.id, name: d.name }));
  const same = candidates.find((d) => d.name.trim().toLowerCase() === placeholder.name.trim().toLowerCase());
  return { candidates, suggested: same?.id ?? (candidates.length === 1 ? candidates[0].id : null) };
}
