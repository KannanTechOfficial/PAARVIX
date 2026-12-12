/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable } from '@nestjs/common';
import {
  DASHBOARD_FILE_FORMAT, DASHBOARD_FILE_VERSION, DASHBOARD_UID, type DashboardConfig, type DashboardDocument, DashboardFileError,
  type DashboardFileQuery, type ImportClashMode, type ImportPreview, type ImportRequest, type ImportResult, MAX_IMPORT_DASHBOARDS,
  type PanelQuery, type PanelVizType, needsQuery, panelQueriesOf, readDashboardDocument, suggestDatasource,
} from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import { DashboardsService } from '../dashboards/dashboards.service';
import { DatasourcesService } from '../datasources/datasources.service';
import { QueriesService, type QueryKind } from '../queries/queries.service';
import type { AuthUser } from '../access/auth-user';
import { parseDashboardText, toDashboardYaml } from './yaml-file';

export interface ExportOptions {
  /** Dashboard ids. Ignored when all is true. */
  ids?: string[];
  all?: boolean;
  /** Default true. False writes only each query's name, to be linked to a saved query of that name on import. */
  includeQueries?: boolean;
}

const PAARVIX_VERSION = process.env.npm_package_version || '0.1.0-alpha.0';

const RESERVED_UIDS = new Set(['student-portfolio', 'college-analytics']);

type StoredConfig = DashboardConfig & { template?: string };
type Available = { id: string; name: string; type: string };

/** A file's config with query placeholders replaced by this server's query ids. Panels whose query is missing are dropped. */
export function bindQueryRefs(
  config: DashboardDocument['dashboards'][number]['config'],
  queryIds: ReadonlyMap<string, string>,
  datasourceIds: ReadonlyMap<string, string> = new Map(),
): { config: DashboardConfig; skipped: string[] } {
  const skipped: string[] = [];
  const panels = config.panels.flatMap((p): Record<string, unknown>[] => {
    const { queryId: _q, queries: _qs, ...rest } = p;
    if (!needsQuery(p.viz.type as PanelVizType)) return [{ ...rest, queries: undefined, expressions: undefined }];
    const list = p.queries?.length ? p.queries : p.queryId ? [{ refId: 'A', queryId: p.queryId }] : [];
    // A panel missing any of its queries is skipped whole: its expressions could not be worked out.
    const bound: PanelQuery[] = [];
    for (const q of list) {
      if (q.queryId) {
        const id = queryIds.get(q.queryId);
        if (id) bound.push({ refId: q.refId, queryId: id, ...(q.hide && { hide: true }) });
      } else if (q.inline) {
        const datasourceId = datasourceIds.get(q.inline.datasource);
        const { datasource: _d, ...inline } = q.inline;
        if (datasourceId) bound.push({ refId: q.refId, inline: { ...inline, datasourceId }, ...(q.hide && { hide: true }) });
      }
    }
    if (!bound.length || bound.length !== list.length) {
      skipped.push(p.title || p.id);
      return [];
    }
    return [{ ...rest, queryId: bound.find((q) => q.queryId)?.queryId, queries: bound }];
  });
  const filters = (config.filters ?? []).map((f) => {
    const { optionsQueryId: ref, ...rest } = f;
    const id = ref ? queryIds.get(ref) : undefined;
    return { ...rest, ...(id && { optionsQueryId: id }) };
  });
  return { config: { ...config, panels, filters } as unknown as DashboardConfig, skipped };
}

/** Checks the person's datasource choices: every needed placeholder mapped to a usable source of the same type. */
export function checkDatasourceMap(
  doc: DashboardDocument,
  map: Record<string, unknown>,
  available: readonly Available[],
  needed: ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const ph of doc.datasources) {
    if (!needed.has(ph.ref)) continue;
    const id = map?.[ph.ref];
    const target = typeof id === 'string' ? available.find((d) => d.id === id) : undefined;
    if (!target) throw new BadRequestException(`Choose a data source for "${ph.name}"`);
    if (target.type !== ph.type) throw new BadRequestException(`"${target.name}" is not a ${ph.type} data source, which "${ph.name}" needs`);
    out.set(ph.ref, target.id);
  }
  return out;
}

@Injectable()
export class DashboardsIoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboards: DashboardsService,
    private readonly datasources: DatasourcesService,
    private readonly queries: QueriesService,
  ) {}

  private read(text: unknown): DashboardDocument {
    try {
      return readDashboardDocument(typeof text === 'string' ? parseDashboardText(text) : text);
    } catch (e) {
      if (e instanceof DashboardFileError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  // ---------- export ----------

  async export(user: AuthUser, opts: ExportOptions): Promise<DashboardDocument & { warnings: string[] }> {
    const ids = Array.isArray(opts.ids) ? opts.ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_IMPORT_DASHBOARDS) : [];
    if (!opts.all && !ids.length) throw new BadRequestException('Choose at least one dashboard to export');
    const rows = await this.prisma.dashboard.findMany({
      where: opts.all ? {} : { id: { in: ids } },
      orderBy: { title: 'asc' },
      take: MAX_IMPORT_DASHBOARDS,
    });
    // Built-in template screens are code, not configuration, so they are not exported.
    const list = rows.filter((d) => !(d.config as StoredConfig | null)?.template);
    if (!list.length) throw new BadRequestException('There is no dashboard to export');

    const warnings: string[] = [];
    const usedIds = new Set<string>();
    const inlineDs = new Set<string>();
    for (const d of list) {
      const c = d.config as unknown as StoredConfig;
      for (const p of c.panels ?? []) {
        for (const q of panelQueriesOf(p)) {
          if (q.queryId) usedIds.add(q.queryId);
          if (q.inline) inlineDs.add(q.inline.datasourceId);
        }
      }
      for (const f of c.filters ?? []) if (f.optionsQueryId) usedIds.add(f.optionsQueryId);
    }
    const found = await this.prisma.query.findMany({
      where: { id: { in: [...usedIds] } },
      include: { datasource: { select: { id: true, name: true, type: true } } },
    });
    // Only queries this person may use go into the file: someone's private query stays private.
    const usable: typeof found = [];
    for (const q of found) {
      if (q.createdBy !== user.id && q.visibility !== 'shared' && !user.isSuperAdmin) {
        warnings.push(`The private query "${q.name}" belongs to someone else and was left out`);
        continue;
      }
      try {
        await this.datasources.assertCanUse(q.datasourceId, user);
        usable.push(q);
      } catch {
        warnings.push(`The query "${q.name}" uses a data source you cannot use and was left out`);
      }
    }

    const dsRefs = new Map<string, string>();
    const datasources: DashboardDocument['datasources'] = [];
    const queryRefs = new Map<string, string>();
    const queries: DashboardFileQuery[] = [];
    const withQueries = opts.includeQueries !== false;
    for (const q of usable) {
      let dsRef = dsRefs.get(q.datasourceId);
      if (!dsRef) {
        dsRef = `ds-${dsRefs.size + 1}`;
        dsRefs.set(q.datasourceId, dsRef);
        // Name and type only: never ids, hosts, users or passwords.
        datasources.push({ ref: dsRef, name: q.datasource.name.slice(0, 100), type: q.datasource.type });
      }
      const ref = `q-${queryRefs.size + 1}`;
      queryRefs.set(q.id, ref);
      queries.push({
        ref,
        name: q.name.slice(0, 100),
        datasource: dsRef,
        ...(withQueries && {
          ...(q.description && { description: q.description }),
          kind: q.kind as QueryKind,
          spec: (q.querySpec ?? {}) as Record<string, unknown>,
          ...(q.sql != null && { sql: q.sql }),
        }),
      });
    }

    // Data sources of queries written inside panels: only ones this person may use, by name and type.
    const inlineRows = !inlineDs.size ? [] : await this.prisma.datasource.findMany({ where: { id: { in: [...inlineDs] } }, select: { id: true, name: true, type: true } });
    for (const ds of inlineRows) {
      if (dsRefs.has(ds.id)) continue;
      try {
        await this.datasources.assertCanUse(ds.id, user);
      } catch {
        warnings.push(`Panel queries on the data source "${ds.name}", which you cannot use, were left out`);
        continue;
      }
      const dsRef = `ds-${dsRefs.size + 1}`;
      dsRefs.set(ds.id, dsRef);
      datasources.push({ ref: dsRef, name: ds.name.slice(0, 100), type: ds.type });
    }

    const dashboards = list.map((d) => {
      const c = d.config as unknown as StoredConfig;
      const panels = (c.panels ?? []).map((p) => {
        const { queryId: _q, queries: _qs, ...rest } = p;
        const queries = panelQueriesOf(p).flatMap((q): Record<string, unknown>[] => {
          if (q.queryId) {
            const r = queryRefs.get(q.queryId);
            return r ? [{ refId: q.refId, queryId: r, ...(q.hide && { hide: true }) }] : [];
          }
          const dsRef = q.inline ? dsRefs.get(q.inline.datasourceId) : undefined;
          if (!q.inline || !dsRef) return [];
          const { datasourceId: _id, ...inline } = q.inline;
          return [{ refId: q.refId, inline: { ...inline, datasource: dsRef }, ...(q.hide && { hide: true }) }];
        });
        return { ...rest, ...(queries.length && { queries }) };
      });
      const filters = (c.filters ?? []).map((f) => {
        const { optionsQueryId, ...rest } = f;
        const r = optionsQueryId ? queryRefs.get(optionsQueryId) : undefined;
        // A data source picker's choices are this server's ids: the importing server offers its own sources of that type.
        if (rest.type === 'datasource') {
          delete rest.options;
          delete rest.defaultValue;
        }
        return { ...rest, ...(r && { optionsQueryId: r }) };
      });
      return {
        uid: DASHBOARD_UID.test(d.slug) ? d.slug : `d-${d.id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20)}`,
        title: d.title,
        ...(d.description && { description: d.description }),
        config: {
          schemaVersion: c.schemaVersion ?? 2,
          ...(c.sections && { sections: c.sections }),
          panels,
          filters,
          ...(c.time && { time: c.time }),
          ...(c.links?.length && { links: c.links }),
        },
      };
    });

    const doc = {
      format: DASHBOARD_FILE_FORMAT,
      schemaVersion: DASHBOARD_FILE_VERSION,
      paarvixVersion: PAARVIX_VERSION,
      exportedAt: new Date().toISOString(),
      datasources,
      queries,
      dashboards,
    };
    // The file must import again: check it with the same schema import uses.
    const checked = this.read(doc) as DashboardDocument;
    return { ...checked, warnings };
  }

  /** The same file as YAML text, which is easier to read and review in Git. */
  async exportYaml(user: AuthUser, opts: ExportOptions): Promise<{ text: string; warnings: string[] }> {
    const { warnings, ...doc } = await this.export(user, opts);
    return { text: toDashboardYaml(doc), warnings };
  }

  // ---------- import ----------

  private async available(user: AuthUser): Promise<Available[]> {
    const list = await this.datasources.findAll(user);
    return list.map((d) => ({ id: d.id, name: d.name, type: d.type }));
  }

  /** Query placeholders actually used by some panel or filter. */
  private usedQueryRefs(doc: DashboardDocument): Set<string> {
    const used = new Set<string>();
    for (const d of doc.dashboards) {
      for (const p of d.config.panels) {
        if (p.queryId) used.add(p.queryId);
        for (const q of p.queries ?? []) if (q.queryId) used.add(q.queryId);
      }
      for (const f of d.config.filters ?? []) if (f.optionsQueryId) used.add(f.optionsQueryId);
    }
    return used;
  }

  /** Data source placeholders needed: those of used queries, and those of queries written in panels. */
  private neededDatasources(doc: DashboardDocument, used: ReadonlySet<string>): Set<string> {
    const needed = new Set(doc.queries.filter((q) => used.has(q.ref)).map((q) => q.datasource));
    for (const d of doc.dashboards) for (const p of d.config.panels) for (const q of p.queries ?? []) if (q.inline) needed.add(q.inline.datasource);
    return needed;
  }

  async preview(user: AuthUser, text: unknown): Promise<ImportPreview> {
    const doc = this.read(text);
    const available = await this.available(user);
    const existing = await this.prisma.dashboard.findMany({
      where: { slug: { in: doc.dashboards.map((d) => d.uid) } },
      select: { id: true, title: true, slug: true },
    });
    const saved = doc.queries.some((q) => !q.kind) ? await this.queries.list(user) : [];
    const used = this.usedQueryRefs(doc);
    const neededDs = this.neededDatasources(doc, used);
    const warnings: string[] = [];
    if (doc.dashboards.some((d) => d.tags?.length || d.folder)) warnings.push('Tags and folders in this file are not supported yet and will be ignored');
    return {
      dashboards: doc.dashboards.map((d) => {
        const e = existing.find((x) => x.slug === d.uid);
        return { uid: d.uid, title: d.title, panels: d.config.panels.length, tags: d.tags ?? [], folder: d.folder ?? null, existing: e ? { id: e.id, title: e.title } : null };
      }),
      datasources: doc.datasources.filter((d) => neededDs.has(d.ref)).map((d) => ({ ref: d.ref, name: d.name, type: d.type, ...suggestDatasource(d, available) })),
      queries: doc.queries.filter((q) => used.has(q.ref)).map((q) => {
        const match = !q.kind ? saved.find((s) => s.name === q.name) : undefined;
        return { ref: q.ref, name: q.name, datasource: q.datasource, mode: q.kind ? 'create' : 'link', linkTo: match ? { id: match.id, name: match.name } : null };
      }),
      warnings,
    };
  }

  async import(user: AuthUser, req: ImportRequest): Promise<ImportResult & { failed: { uid: string; title: string; error: string }[] }> {
    const doc = this.read(req?.text);
    const onClash: ImportClashMode = req?.onClash === 'overwrite' ? 'overwrite' : 'copy';
    const used = this.usedQueryRefs(doc);
    const neededQueries = doc.queries.filter((q) => used.has(q.ref));
    const dsMap = checkDatasourceMap(doc, (req?.datasourceMap ?? {}) as Record<string, unknown>, await this.available(user), this.neededDatasources(doc, used));

    const warnings: string[] = [];
    const queryIds = new Map<string, string>();
    let queriesCreated = 0;
    const saved = neededQueries.some((q) => !q.kind) ? await this.queries.list(user) : [];
    for (const q of neededQueries) {
      const datasourceId = dsMap.get(q.datasource)!;
      if (!q.kind) {
        const match = saved.find((s) => s.name === q.name && s.datasourceId === datasourceId) ?? saved.find((s) => s.name === q.name);
        if (match) queryIds.set(q.ref, match.id);
        else warnings.push(`No saved query named "${q.name}" was found; panels using it were skipped`);
        continue;
      }
      // Saved through the normal path, so every query check (SQL read-only, permissions) applies.
      const created = await this.queries.create({
        name: q.name, description: q.description, kind: q.kind, datasourceId,
        spec: q.spec as never, sql: q.sql, prom: q.kind === 'promql' ? (q.spec as never) : undefined,
      }, user);
      queryIds.set(q.ref, created.id);
      queriesCreated += 1;
    }

    const result: ImportResult['dashboards'] = [];
    const failed: { uid: string; title: string; error: string }[] = [];
    for (const entry of doc.dashboards) {
      const { config, skipped } = bindQueryRefs(entry.config, queryIds, dsMap);
      if (skipped.length) warnings.push(`"${entry.title}": ${skipped.length} panel(s) without their query were skipped`);
      try {
        result.push(await this.saveOne(entry, config, onClash, user));
      } catch (e) {
        failed.push({ uid: entry.uid, title: entry.title, error: (e as Error).message });
      }
    }
    return { dashboards: result, queriesCreated, warnings, failed };
  }

  /** Saves through DashboardsService, so the full dashboard checks run exactly as for a save in the editor. */
  private async saveOne(entry: DashboardDocument['dashboards'][number], config: DashboardConfig, onClash: ImportClashMode, user: AuthUser) {
    const clash = await this.prisma.dashboard.findUnique({ where: { slug: entry.uid } });
    const clashIsTemplate = !!(clash?.config as StoredConfig | null)?.template;
    if (clash && onClash === 'overwrite' && !clashIsTemplate) {
      const d = await this.dashboards.update(clash.id, { title: entry.title, description: entry.description ?? '', config, version: clash.version }, user);
      return { uid: entry.uid, id: d.id, title: d.title, action: 'overwritten' as const };
    }
    const created = await this.dashboards.create({ title: entry.title, description: entry.description }, user);
    try {
      const d = await this.dashboards.update(created.id, { config, version: created.version }, user);
      // A new dashboard keeps the file's id when it is free, so a later import of the same file finds it.
      // Template screens own their names' addresses, so those are never taken.
      if (!clash && !RESERVED_UIDS.has(entry.uid)) {
        await this.prisma.dashboard.update({ where: { id: d.id }, data: { slug: entry.uid } }).catch(() => undefined);
      }
      return { uid: entry.uid, id: d.id, title: d.title, action: clash ? ('copied' as const) : ('created' as const) };
    } catch (e) {
      await this.prisma.dashboard.delete({ where: { id: created.id } }).catch(() => undefined);
      throw e;
    }
  }
}
