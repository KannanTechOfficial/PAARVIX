/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import {
  DASHBOARD_COLUMNS, type DashboardConfig, type DashboardPanel, type DashboardSection, MAX_PANELS, MAX_SECTIONS, PANEL_ROLES, PANEL_VIZ_TYPES,
  MAX_THRESHOLDS, cleanPanelOptions, type PanelThreshold, type PanelViz, THRESHOLD_TONES,
  type DashboardFilter, type FilterValues, MAX_FILTER_OPTIONS,
  type QuerySpec, emptyDashboardConfig, isEmbedAllowed, isSafeImageSrc, needsQuery, upgradeDashboardConfig,
} from '@paarvix/shared';
import { applyFiltersToSpec, bindPromFilters, bindSqlFilters, cleanFilterConfig, cleanFilterValues, paramStyle } from './filters';
import { snapLiveRange } from '../cache/time-window';
import {
  type ExprFrame, ExpressionError, type PanelInspectResult, type PanelInspectStep, type PanelQuery, type QueryResult, mergePanelFrames,
  panelQueriesBlockSchema, panelQueriesOf, panelTimeRange, runPanelExpressions, thinRows,
} from '@paarvix/shared';
import { assertSpecShape } from '../datasources/query-compiler';
import { assertPromExpr, promOptions } from '../datasources/connectors/prometheus.connector';
import {
  DEFAULT_TIME_RANGE, DEFAULT_TIME_ZONE, REFRESH_CHOICES, TIME_KEY, TZ_KEY, type TimeOptions, autoStepMs, dashboardLinksSchema, durationMs, isTimeZone,
  panelLinksSchema, refineOptions, resolveTimeRange, timeSettingsSchema, zodMessage,
} from '@paarvix/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DatasourcesService } from '../datasources/datasources.service';
import { type AuthUser, can, toSecurityContext } from '../access/auth-user';
import { SettingsService } from '../settings/settings.service';
import { RolesService } from '../access/roles.service';
import { type FolderMap, cleanTags, folderLevel, folderMap } from './folder-tree';
import { canAdminIn, canDeleteDashboardIn, canEditIn, levelIn, roleSubject, subjectOf } from './folder-access';
import { type FolderGrant, levelAtLeast, teamIdsSchema } from '@paarvix/shared';
import { parseBody } from '../access/validate';

export interface DashboardInput {
  title?: string;
  description?: string;
  config?: DashboardConfig;
  roleIds?: string[];
  /** Teams that may view the dashboard, like roleIds. */
  teamIds?: string[];
  version?: number;
  folderId?: string | null;
  tags?: string[];
}

/** Narrows the dashboard list. folder "root" means the top level. */
export interface DashboardListFilter {
  folder?: string;
  tag?: string;
  q?: string;
  starred?: boolean;
}

export const MAX_STARS_IMPORT = 50;

const ROW_INCLUDE = { viewers: true, teamViewers: true, creator: { select: { id: true, name: true } } } as const;
type Row = Prisma.DashboardGetPayload<{ include: typeof ROW_INCLUDE }>;

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Template dashboards are hand-built college screens with their own routes; the builder does not edit them. */
const isTemplate = (d: { config: unknown }) => !!(d.config as { template?: string } | null)?.template;

const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const text = (v: unknown, max: number) => (v === undefined || v === null ? '' : String(v).slice(0, max));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Every viz option is checked and copied; anything unknown is dropped. */
function cleanViz(v: PanelViz, title: string, embedDomains: string[]): PanelViz {
  const type = v.type;
  const out: PanelViz = {
    type,
    label: text(v.label, 100) || undefined,
    value: text(v.value, 100) || undefined,
    unit: text(v.unit, 8) || undefined,
    goodWhen: v.goodWhen === 'up' || v.goodWhen === 'down' ? v.goodWhen : undefined,
    text: type === 'text' ? text(v.text, 2000) : undefined,
    series: Array.isArray(v.series) ? v.series.slice(0, 8).map((s) => text(s, 100)).filter(Boolean) : undefined,
    stacked: v.stacked === true || undefined,
    horizontal: v.horizontal === true || undefined,
    numberFormat: v.numberFormat === 'full' ? 'full' : undefined,
    palette: v.palette === 'safe' ? 'safe' : undefined,
    min: num(v.min),
    max: num(v.max),
    column: text(v.column, 100) || undefined,
  };
  if (!out.series?.length) out.series = undefined;
  // Field config, overrides, value mappings, data links, legend, tooltip, table columns and the newer panels' options.
  try {
    Object.assign(out, cleanPanelOptions(v as unknown as Record<string, unknown>, title));
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
  if (v.thresholds !== undefined) {
    if (!Array.isArray(v.thresholds) || v.thresholds.length > MAX_THRESHOLDS) throw new BadRequestException(`A panel can have at most ${MAX_THRESHOLDS} thresholds`);
    const list: PanelThreshold[] = v.thresholds.map((t) => {
      if (num(t?.value) === undefined || !THRESHOLD_TONES.includes(t.tone)) throw new BadRequestException('Each threshold needs a number and a colour');
      return { value: t.value, tone: t.tone };
    });
    out.thresholds = list.length ? list : undefined;
  }
  if (type === 'image') {
    if (!isSafeImageSrc(v.src)) throw new BadRequestException(`Image panel "${title}" needs an https address or a small PNG, JPEG, WebP or GIF`);
    const alt = text(v.alt, 300).trim();
    if (!alt) throw new BadRequestException(`Image panel "${title}" needs a description for people who cannot see it`);
    out.src = v.src;
    out.alt = alt;
    out.fit = v.fit === 'cover' ? 'cover' : undefined;
  }
  if (type === 'iframe') {
    if (!isEmbedAllowed(v.url, embedDomains)) throw new BadRequestException(`Embedded page "${title}" must be an https address on a site your admin allows`);
    out.url = v.url;
  }
  return out;
}

/** The time picker's settings: kept only when they are values the viewer understands. */
function cleanTime(t: unknown): DashboardConfig['time'] {
  if (!t || typeof t !== 'object') return undefined;
  const r = t as Record<string, unknown>;
  const out: NonNullable<DashboardConfig['time']> = {};
  if (typeof r['default'] === 'string' && resolveTimeRange(r['default'])) out.default = r['default'];
  if (typeof r['refresh'] === 'string' && (REFRESH_CHOICES as readonly string[]).includes(r['refresh'])) out.refresh = r['refresh'];
  const zone = timeSettingsSchema.safeParse({ timezone: r['timezone'] || undefined, weekStart: r['weekStart'] || undefined });
  if (!zone.success) throw new BadRequestException(zodMessage('The time zone or week start', zone.error));
  if (zone.data.timezone) out.timezone = zone.data.timezone;
  if (zone.data.weekStart) out.weekStart = zone.data.weekStart as NonNullable<DashboardConfig['time']>['weekStart'];
  return out;
}

/** useCache false: this panel asked to be always fresh. */
type RunTime = { from: number; to: number; widthPx: number; minStepMs?: number; useCache?: boolean; dashboardName?: string };

/** The inspector shows at most this many rows of each result. */
const INSPECT_ROWS = 1000;

/** A copy without undefined or false entries, so stored configs stay small. */
function dropEmpty<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false)) as T;
}

function messageOf(e: unknown): string {
  if (e instanceof HttpException) {
    const m = (e.getResponse() as { message?: unknown }).message;
    return String(Array.isArray(m) ? m.join(', ') : m ?? e.message);
  }
  return e instanceof ExpressionError ? e.message : 'The query failed';
}

/** An expression in one line, for the inspector. */
function describeExpression(e: { type: string; expression?: string; input?: string; reducer?: string; interval?: string; fill?: string; op?: string; value?: number; value2?: number }): string {
  switch (e.type) {
    case 'math': return e.expression ?? '';
    case 'reduce': return `reduce ${e.reducer ?? 'last'} of $${e.input}`;
    case 'resample': return `resample $${e.input} to ${e.interval}, fill ${e.fill ?? 'null'}, ${e.reducer ?? 'mean'}`;
    default: return `$${e.input} ${e.op} ${e.value}${e.value2 !== undefined ? ` and ${e.value2}` : ''}`;
  }
}

/** The zone and week start a dashboard's calendar ranges use. "browser" (or none) takes the viewer's zone, sent as $tz. */
export function timeOptionsOf(time: DashboardConfig['time'], rawFilters: unknown): TimeOptions {
  const raw = rawFilters && typeof rawFilters === 'object' ? (rawFilters as Record<string, unknown>)[TZ_KEY] : undefined;
  const sent = Array.isArray(raw) && typeof raw[0] === 'string' && isTimeZone(raw[0]) ? raw[0] : undefined;
  const zone = time?.timezone && time.timezone !== 'browser' ? time.timezone : sent ?? DEFAULT_TIME_ZONE;
  return { timeZone: zone, weekStart: time?.weekStart };
}

@Injectable()
export class DashboardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly datasources: DatasourcesService,
    private readonly roles: RolesService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * "View as" one person: the dashboard and its data exactly as that person gets them, row rules included.
   * Only for people who manage dashboards and can see users.
   */
  private async actAs(user: AuthUser, asUserId?: string): Promise<AuthUser> {
    if (!asUserId) return user;
    if (!can(user, 'dashboards:write') || !can(user, 'users:read')) throw new ForbiddenException('You cannot preview as another person');
    const target = await this.roles.resolve(asUserId);
    if (!target) throw new NotFoundException('That person is inactive or has no role');
    return target;
  }

  /**
   * Whether this user may open the dashboard. Editors see every dashboard. Everyone else sees a built
   * dashboard when their role or one of their teams is on its list, or a folder grant (view, edit or admin)
   * on its folder or a folder above applies to them. asRoleId previews what another role would see.
   */
  private visible(d: Row, user: AuthUser, asRoleId: string | undefined, folders: FolderMap): boolean {
    // A locked role sees its home dashboard and nothing else, whatever address is typed.
    if (user.locked && !asRoleId) return d.id === user.homeDashboardId;
    if (isTemplate(d)) return true; // unchanged: template screens apply their own checks
    if (!asRoleId && can(user, 'dashboards:write')) return true;
    const who = asRoleId ? roleSubject(asRoleId) : subjectOf(user);
    return d.viewers.some((v) => v.roleId === who.roleId)
      || d.teamViewers.some((t) => who.teamIds.includes(t.teamId))
      || folderLevel(d.folderId, who, folders) !== null;
  }

  /**
   * Every folder with its grants. Folder counts are small, so one query per request is fine.
   * Role view grants come from folder_roles; view, edit and admin grants for roles, teams and people from folder_permissions.
   */
  async folderMap(): Promise<FolderMap> {
    const rows = await this.prisma.folder.findMany({
      select: { id: true, parentId: true, viewers: { select: { roleId: true } }, grants: { select: { roleId: true, teamId: true, userId: true, level: true } } },
    });
    return folderMap(rows.map((f) => ({ id: f.id, parentId: f.parentId, roleIds: f.viewers.map((v) => v.roleId), grants: f.grants.map(toGrant).filter((g): g is FolderGrant => !!g) })));
  }

  /** Throws unless the caller may edit dashboards in this folder (null: the top level). */
  private assertEditIn(user: AuthUser, folderId: string | null, folders: FolderMap) {
    if (canEditIn(user, folderId, folders)) return;
    throw new ForbiddenException(folderId ? 'You cannot edit dashboards in that folder' : 'Only people who manage dashboards can add them at the top level. Choose a folder you can edit.');
  }

  /**
   * Who may view: changing it needs admin on the dashboard's folder (or dashboards:write).
   * Sending the same list back unchanged is fine, so editors can save without touching access.
   */
  private assertMayChangeViewers(user: AuthUser, folderId: string | null, folders: FolderMap, current: { roleIds: string[]; teamIds: string[] }, next: { roleIds: string[] | null; teamIds: string[] | null }) {
    const changes = (next.roleIds && !sameSet(next.roleIds, current.roleIds)) || (next.teamIds && !sameSet(next.teamIds, current.teamIds));
    if (changes && !canAdminIn(user, folderId, folders)) throw new ForbiddenException('Only folder admins can change who may view this dashboard');
  }

  private async cleanTeams(teamIds: unknown): Promise<string[]> {
    if (teamIds === undefined || teamIds === null) return [];
    const ids = [...new Set(parseBody(teamIdsSchema, teamIds))];
    if ((await this.prisma.team.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown team');
    return ids;
  }

  private async starsOf(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.dashboardStar.findMany({ where: { userId }, select: { dashboardId: true } });
    return new Set(rows.map((r) => r.dashboardId));
  }

  /** Previewing as another role is only for people who manage dashboards and can see roles. */
  private previewRole(user: AuthUser, asRoleId?: string): string | undefined {
    if (!asRoleId) return undefined;
    if (!can(user, 'dashboards:write') || !can(user, 'roles:read')) throw new ForbiddenException('You cannot preview as another role');
    return asRoleId;
  }

  private view(d: Row, user: AuthUser, folders: FolderMap, starred = false) {
    const level = levelIn(user, d.folderId, folders);
    const manager = levelAtLeast(level, 'admin');
    const editor = levelAtLeast(level, 'edit') && !isTemplate(d);
    return {
      id: d.id,
      title: d.title,
      description: d.description,
      slug: d.slug,
      template: (d.config as { template?: string } | null)?.template ?? null,
      config: isTemplate(d) ? null : (d.config as unknown as DashboardConfig),
      version: d.version,
      updatedAt: d.updatedAt,
      creator: d.creator,
      folderId: d.folderId ?? null,
      tags: d.tags ?? [],
      starred,
      // Who can view is shown only to people who can change it.
      roleIds: manager ? d.viewers.map((v) => v.roleId) : undefined,
      teamIds: manager ? d.teamViewers.map((t) => t.teamId) : undefined,
      canEdit: editor,
      /** May change who can view. */
      canManage: manager && !isTemplate(d),
      canDelete: !isTemplate(d) && canDeleteDashboardIn(user, d.folderId, folders),
    };
  }

  private load(id: string) {
    return this.prisma.dashboard.findUnique({ where: { id }, include: ROW_INCLUDE });
  }

  async findAll(user: AuthUser, asRoleId?: string, filter: DashboardListFilter = {}) {
    const role = this.previewRole(user, asRoleId);
    const [all, folders, stars] = await Promise.all([
      this.prisma.dashboard.findMany({ include: ROW_INCLUDE, orderBy: { updatedAt: 'desc' } }),
      this.folderMap(),
      this.starsOf(user.id),
    ]);
    const tag = filter.tag?.trim().replace(/^#/, '').toLowerCase();
    const q = filter.q?.trim().toLowerCase();
    return all
      .filter((d) => this.visible(d, user, role, folders))
      .filter((d) => !filter.folder || (filter.folder === 'root' ? !d.folderId : d.folderId === filter.folder))
      .filter((d) => !tag || (d.tags ?? []).includes(tag))
      .filter((d) => !filter.starred || stars.has(d.id))
      .filter((d) => !q || d.title.toLowerCase().includes(q) || (d.description ?? '').toLowerCase().includes(q) || (d.tags ?? []).some((t) => t.includes(q)))
      .map((d) => this.view(d, user, folders, stars.has(d.id)));
  }

  /** Stars or un-stars a dashboard for the caller. Only dashboards the caller may open can be starred. */
  async setStar(id: string, user: AuthUser, on: boolean) {
    const d = await this.load(id);
    if (!d || !this.visible(d, user, undefined, await this.folderMap())) throw new NotFoundException('Dashboard not found');
    if (on) {
      await this.prisma.dashboardStar.upsert({
        where: { userId_dashboardId: { userId: user.id, dashboardId: id } },
        create: { userId: user.id, dashboardId: id },
        update: {},
      });
    } else {
      await this.prisma.dashboardStar.deleteMany({ where: { userId: user.id, dashboardId: id } });
    }
    return { id, starred: on };
  }

  /** One-time move of stars kept in a browser before stars were stored on the server. Unknown or hidden ids are skipped. */
  async importStars(raw: unknown, user: AuthUser) {
    if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string')) throw new BadRequestException('ids must be a list');
    const ids = [...new Set(raw as string[])].slice(0, MAX_STARS_IMPORT);
    if (!ids.length) return { imported: 0 };
    const [rows, folders] = await Promise.all([
      this.prisma.dashboard.findMany({ where: { id: { in: ids } }, include: ROW_INCLUDE }),
      this.folderMap(),
    ]);
    const ok = rows.filter((d) => this.visible(d, user, undefined, folders)).map((d) => d.id);
    const n = await this.prisma.dashboardStar.createMany({ data: ok.map((dashboardId) => ({ userId: user.id, dashboardId })), skipDuplicates: true });
    return { imported: n.count };
  }

  private async cleanFolder(raw: unknown): Promise<string | null> {
    if (raw === null || raw === '' || raw === 'root') return null;
    if (typeof raw !== 'string') throw new BadRequestException('folderId must be a folder id');
    if (!(await this.prisma.folder.findUnique({ where: { id: raw }, select: { id: true } }))) throw new BadRequestException('That folder does not exist');
    return raw;
  }

  private tagsOf(raw: unknown): string[] {
    const tags = cleanTags(raw);
    if (tags === 'invalid') throw new BadRequestException('Tags: at most 10, each up to 30 characters');
    return tags;
  }

  /**
   * Files a dashboard in a folder and sets its tags. These only organise the list, so they do not change the
   * dashboard's version or need the latest version, and template dashboards can be filed too.
   */
  async organize(id: string, input: { folderId?: string | null; tags?: string[] }, user: AuthUser) {
    const d = await this.load(id);
    const folders = await this.folderMap();
    if (!d || !this.visible(d, user, undefined, folders)) throw new NotFoundException('Dashboard not found');
    this.assertEditIn(user, d.folderId, folders);
    const data: Prisma.DashboardUpdateInput = {};
    if (input?.folderId !== undefined) {
      const folderId = await this.cleanFolder(input.folderId);
      // Moving needs edit both where it is and where it goes.
      if (folderId !== d.folderId) this.assertEditIn(user, folderId, folders);
      data.folder = folderId ? { connect: { id: folderId } } : { disconnect: true };
    }
    if (input?.tags !== undefined) data.tags = this.tagsOf(input.tags);
    const saved = await this.prisma.dashboard.update({ where: { id }, data, include: ROW_INCLUDE });
    return this.view(saved, user, await this.folderMap(), (await this.starsOf(user.id)).has(id));
  }

  async findById(id: string, caller: AuthUser, asRoleId?: string, asUserId?: string) {
    const user = await this.actAs(caller, asUserId);
    const role = this.previewRole(caller, asRoleId);
    const d = await this.load(id);
    const folders = await this.folderMap();
    // "Not found" for both cases, so ids of hidden dashboards are not confirmed.
    if (!d || !this.visible(d, user, role, folders)) throw new NotFoundException('Dashboard not found');
    return this.view(d, user, folders, (await this.starsOf(caller.id)).has(d.id));
  }

  private async cleanRoles(roleIds: unknown): Promise<string[]> {
    if (roleIds === undefined) return [];
    if (!Array.isArray(roleIds) || roleIds.some((r) => typeof r !== 'string')) throw new BadRequestException('roleIds must be a list');
    const ids = [...new Set(roleIds as string[])];
    if ((await this.prisma.role.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Unknown role');
    return ids;
  }

  /**
   * A panel's queries, expressions, merge and query options, checked with the shared schema. Queries written
   * in the panel are checked like saved ones, and only people who may run queries on that source can write them.
   * Saved queries are checked by the caller. queryId is kept as the first saved query, for older readers.
   */
  private async cleanPanelQueries(p: DashboardPanel, title: string, user: AuthUser): Promise<Partial<DashboardPanel>> {
    const queries = panelQueriesOf(p);
    if (!queries.length) throw new BadRequestException(`Panel "${title}" needs a saved query or a query of its own`);
    const parsed = panelQueriesBlockSchema.safeParse({ queries, expressions: p.expressions, merge: p.merge, queryOptions: p.queryOptions });
    if (!parsed.success) throw new BadRequestException(`Panel "${title}": ${parsed.error.issues[0]?.message ?? 'its queries are not valid'}`);
    const block = parsed.data;
    const cleaned: PanelQuery[] = [];
    for (const q of block.queries) {
      if (q.queryId) {
        cleaned.push({ refId: q.refId, queryId: q.queryId, ...(q.hide && { hide: true }) });
        continue;
      }
      const inline = q.inline!;
      if (!can(user, 'datasources:query')) throw new ForbiddenException(`Panel "${title}": only people who may run queries can write a query in a panel`);
      await this.datasources.assertCanUse(inline.datasourceId, user);
      let out: PanelQuery['inline'];
      if (inline.kind === 'sql') {
        if (!inline.sql?.trim()) throw new BadRequestException(`Panel "${title}": query ${q.refId} needs a SELECT query`);
        out = { datasourceId: inline.datasourceId, kind: 'sql', sql: inline.sql };
      } else if (inline.kind === 'promql') {
        out = { datasourceId: inline.datasourceId, kind: 'promql', sql: assertPromExpr(inline.sql), spec: promOptions(inline.spec) as unknown as Record<string, unknown> };
      } else {
        assertSpecShape(inline.spec);
        out = { datasourceId: inline.datasourceId, kind: 'builder', spec: inline.spec as unknown as Record<string, unknown> };
      }
      cleaned.push({ refId: q.refId, inline: out, ...(q.hide && { hide: true }) });
    }
    const opts = block.queryOptions ? dropEmpty(block.queryOptions) : {};
    const merge = block.merge && (block.merge.mode !== 'auto' || block.merge.on) ? block.merge : undefined;
    return {
      queryId: cleaned.find((q) => q.queryId)?.queryId,
      queries: cleaned,
      ...(block.expressions?.length && { expressions: block.expressions.map((e) => dropEmpty(e)) }),
      ...(merge && { merge }),
      ...(Object.keys(opts).length && { queryOptions: opts }),
    };
  }

  /** Checks every field, and that each panel's saved query is one the saving user may use. */
  private async cleanConfig(raw: unknown, user: AuthUser): Promise<DashboardConfig> {
    const c = raw as DashboardConfig | undefined;
    if (!c || (c.schemaVersion !== 1 && c.schemaVersion !== 2) || !Array.isArray(c.panels)) throw new BadRequestException('This dashboard layout is not valid');
    if (c.panels.length > MAX_PANELS) throw new BadRequestException(`A dashboard can have at most ${MAX_PANELS} panels`);
    const sections: DashboardSection[] = [];
    for (const s of c.sections ?? []) {
      if (typeof s?.id !== 'string' || !/^[\w-]{1,40}$/.test(s.id) || sections.some((x) => x.id === s.id)) throw new BadRequestException('Each section needs a unique id');
      const section: DashboardSection = { id: s.id, title: text(s.title, 60).trim() };
      if (typeof s.repeat === 'string' && s.repeat) section.repeat = s.repeat;
      sections.push(section);
    }
    if (sections.length > MAX_SECTIONS) throw new BadRequestException(`A dashboard can have at most ${MAX_SECTIONS} sections`);
    const ids = new Set<string>();
    const panels: DashboardPanel[] = [];
    const embedDomains = c.panels.some((p) => p?.viz?.type === 'iframe') ? (await this.settings.embeds()).allowedDomains : [];
    for (const p of c.panels) {
      if (typeof p?.id !== 'string' || !/^[\w-]{1,40}$/.test(p.id) || ids.has(p.id)) throw new BadRequestException('Each panel needs a unique id');
      ids.add(p.id);
      if (!PANEL_VIZ_TYPES.includes(p.viz?.type)) throw new BadRequestException('Unknown panel type');
      if (!int(p.x, 0, DASHBOARD_COLUMNS - 1) || !int(p.w, 1, DASHBOARD_COLUMNS) || p.x + p.w > DASHBOARD_COLUMNS || !int(p.y, 0, 1000) || !int(p.h, 1, 24)) {
        throw new BadRequestException('A panel is outside the grid');
      }
      if (p.role !== undefined && !PANEL_ROLES.includes(p.role)) throw new BadRequestException('Unknown panel role');
      if (p.section !== undefined && !sections.some((s) => s.id === p.section)) throw new BadRequestException('A panel is in a section that does not exist');
      const panel: DashboardPanel = {
        id: p.id,
        title: text(p.title, 100),
        role: p.role,
        section: p.section,
        x: p.x, y: p.y, w: p.w, h: p.h,
        viz: cleanViz(p.viz, text(p.title, 100) || p.id, embedDomains),
        ...(p.noCache === true && { noCache: true }),
      };
      const description = text(p.description, 500).trim();
      if (description) panel.description = description;
      if (p.transparent === true) panel.transparent = true;
      if (p.links !== undefined && p.links !== null) {
        const links = panelLinksSchema.safeParse(p.links);
        if (!links.success) throw new BadRequestException(zodMessage(`A link on panel "${panel.title || p.id}"`, links.error));
        if (links.data.length) panel.links = links.data;
      }
      if (needsQuery(p.viz.type)) Object.assign(panel, await this.cleanPanelQueries(p, panel.title || p.id, user));
      panels.push(panel);
    }
    const filters = cleanFilterConfig(c.filters);
    for (const p of panels) {
      if (p.viz.repeat && !filters.some((f) => f.id === p.viz.repeat && f.type === 'select' && f.multiple)) {
        throw new BadRequestException(`Panel "${p.title || p.id}" repeats for a filter that is not a multi-choice dropdown`);
      }
    }
    for (const s of sections) {
      if (s.repeat && !filters.some((f) => f.id === s.repeat && f.type === 'select' && f.multiple)) {
        throw new BadRequestException(`Section "${s.title || s.id}" repeats for a filter that is not a multi-choice dropdown`);
      }
    }
    await this.cleanSourcePickers(filters, user);
    let links: DashboardConfig['links'];
    if (c.links !== undefined && c.links !== null) {
      const parsed = dashboardLinksSchema.safeParse(c.links);
      if (!parsed.success) throw new BadRequestException(zodMessage('A dashboard link', parsed.error));
      if (parsed.data.length) links = parsed.data as DashboardConfig['links'];
    }
    const queryIds = [...new Set([
      ...panels.flatMap((p) => panelQueriesOf(p).map((q) => q.queryId)), ...filters.map((f) => f.optionsQueryId),
    ].filter((q): q is string => !!q))];
    const queries = await this.prisma.query.findMany({ where: { id: { in: queryIds } } });
    for (const qid of queryIds) {
      const q = queries.find((x) => x.id === qid);
      // A panel may only use your own queries or shared ones on sources you may use, never someone's private query.
      if (!q || (q.createdBy !== user.id && q.visibility !== 'shared' && !user.isSuperAdmin)) {
        throw new BadRequestException('A panel or filter uses a saved query you cannot use');
      }
      await this.datasources.assertCanUse(q.datasourceId, user);
    }
    // Stored at the current version: missing roles and sections are filled in the same way the viewer does.
    const time = cleanTime(c.time);
    return upgradeDashboardConfig({ schemaVersion: 2, sections, panels, filters, ...(time && { time }), ...(links && { links }) });
  }

  /**
   * Data source pickers may offer only sources of their type that the saving person may use. With no list
   * (a new picker, or an imported file) every such source is offered.
   */
  private async cleanSourcePickers(filters: DashboardFilter[], user: AuthUser) {
    const pickers = filters.filter((f) => f.type === 'datasource');
    if (!pickers.length) return;
    const usable = await this.datasources.findAll(user);
    for (const f of pickers) {
      const ofType = usable.filter((d) => d.type === f.sourceType).map((d) => d.id);
      if (f.options?.some((id) => !ofType.includes(id))) throw new BadRequestException(`Filter "${f.label}" offers a data source you cannot use, or one of another type`);
      if (!f.options?.length) f.options = ofType.slice(0, 50);
      if (!f.options.length) throw new BadRequestException(`Filter "${f.label}": there is no ${f.sourceType} data source you can use`);
      if (f.defaultValue?.length && !f.options.includes(f.defaultValue[0])) f.defaultValue = undefined;
    }
  }

  async create(input: DashboardInput, user: AuthUser) {
    const title = text(input?.title, 120).trim();
    if (title.length < 2) throw new BadRequestException('Title must be at least 2 characters');
    const roleIds = await this.cleanRoles(input.roleIds);
    const teamIds = await this.cleanTeams(input.teamIds);
    const folderId = input.folderId !== undefined ? await this.cleanFolder(input.folderId) : null;
    const folders = await this.folderMap();
    this.assertEditIn(user, folderId, folders);
    if ((roleIds.length || teamIds.length) && !canAdminIn(user, folderId, folders)) {
      throw new ForbiddenException('Only folder admins can choose who may view. The dashboard is shown to everyone who can see its folder.');
    }
    const tags = this.tagsOf(input.tags);
    const d = await this.prisma.dashboard.create({
      data: {
        title,
        description: text(input.description, 300).trim() || null,
        slug: `d-${randomBytes(6).toString('hex')}`,
        config: emptyDashboardConfig() as unknown as Prisma.InputJsonValue,
        createdBy: user.id,
        folderId,
        tags,
        viewers: { create: roleIds.map((roleId) => ({ roleId })) },
        teamViewers: { create: teamIds.map((teamId) => ({ teamId })) },
      },
      include: ROW_INCLUDE,
    });
    return this.view(d, user, folders);
  }

  /** Saves only when the caller edited the latest version; otherwise someone else's save would be overwritten. */
  async update(id: string, input: DashboardInput, user: AuthUser) {
    const d = await this.load(id);
    const folders = await this.folderMap();
    if (!d || !this.visible(d, user, undefined, folders)) throw new NotFoundException('Dashboard not found');
    if (isTemplate(d)) throw new BadRequestException('Template dashboards cannot be edited here');
    this.assertEditIn(user, d.folderId, folders);
    if (input.version !== d.version) throw new ConflictException('Someone else saved this dashboard since you opened it. Reload to see their changes.');

    const data: Prisma.DashboardUpdateInput = { version: { increment: 1 } };
    if (input.title !== undefined) {
      const title = text(input.title, 120).trim();
      if (title.length < 2) throw new BadRequestException('Title must be at least 2 characters');
      data.title = title;
    }
    if (input.description !== undefined) data.description = text(input.description, 300).trim() || null;
    if (input.folderId !== undefined) {
      const folderId = await this.cleanFolder(input.folderId);
      if (folderId !== d.folderId) this.assertEditIn(user, folderId, folders);
      data.folder = folderId ? { connect: { id: folderId } } : { disconnect: true };
    }
    if (input.tags !== undefined) data.tags = this.tagsOf(input.tags);
    if (input.config !== undefined) data.config = (await this.cleanConfig(input.config, user)) as unknown as Prisma.InputJsonValue;

    const roleIds = input.roleIds !== undefined ? await this.cleanRoles(input.roleIds) : null;
    const teamIds = input.teamIds !== undefined ? await this.cleanTeams(input.teamIds) : null;
    this.assertMayChangeViewers(user, d.folderId, folders, { roleIds: d.viewers.map((v) => v.roleId), teamIds: d.teamViewers.map((t) => t.teamId) }, { roleIds, teamIds });
    const saved = await this.prisma.$transaction(async (tx) => {
      // The version is checked again inside the transaction, in case two saves arrive together.
      const n = await tx.dashboard.updateMany({ where: { id, version: d.version }, data: { version: { increment: 1 } } });
      if (n.count !== 1) throw new ConflictException('Someone else saved this dashboard since you opened it. Reload to see their changes.');
      const { version: _v, ...rest } = data;
      await tx.dashboard.update({ where: { id }, data: rest });
      if (roleIds) {
        await tx.dashboardRole.deleteMany({ where: { dashboardId: id } });
        await tx.dashboardRole.createMany({ data: roleIds.map((roleId) => ({ dashboardId: id, roleId })) });
      }
      if (teamIds) {
        await tx.dashboardTeam.deleteMany({ where: { dashboardId: id } });
        await tx.dashboardTeam.createMany({ data: teamIds.map((teamId) => ({ dashboardId: id, teamId })) });
      }
      return tx.dashboard.findUniqueOrThrow({ where: { id }, include: ROW_INCLUDE });
    });
    return this.view(saved, user, await this.folderMap(), (await this.starsOf(user.id)).has(id));
  }

  async remove(id: string, user: AuthUser) {
    const d = await this.load(id);
    const folders = await this.folderMap();
    if (!d || !this.visible(d, user, undefined, folders)) throw new NotFoundException('Dashboard not found');
    if (isTemplate(d)) throw new BadRequestException('Remove template dashboards from the Templates page');
    if (!canDeleteDashboardIn(user, d.folderId, folders)) throw new ForbiddenException('You cannot delete dashboards in this folder');
    await this.prisma.dashboard.delete({ where: { id } });
    return { removed: id };
  }

  /**
   * Runs one panel's saved query. The viewer sends only the dashboard and panel ids and the filter values;
   * the server finds the query itself. So a viewer needs no access to the data source, and cannot run anything else.
   */
  async panelData(id: string, panelId: string, caller: AuthUser, asRoleId?: string, asUserId?: string, rawFilters?: unknown) {
    const user = await this.actAs(caller, asUserId);
    const role = this.previewRole(caller, asRoleId);
    const d = await this.load(id);
    if (!d || isTemplate(d) || !this.visible(d, user, role, await this.folderMap())) throw new NotFoundException('Dashboard not found');
    return this.runPanel(d.config, panelId, user, rawFilters, d.title);
  }

  /** Choices for a query-driven dropdown, narrowed by the filters it depends on. Row rules apply as for panels. */
  async filterOptions(id: string, filterId: string, caller: AuthUser, asRoleId?: string, asUserId?: string, rawFilters?: unknown) {
    const user = await this.actAs(caller, asUserId);
    const role = this.previewRole(caller, asRoleId);
    const d = await this.load(id);
    if (!d || isTemplate(d) || !this.visible(d, user, role, await this.folderMap())) throw new NotFoundException('Dashboard not found');
    return this.runFilterOptions(d.config, filterId, user, rawFilters, d.title);
  }

  /** Also used by share links: the caller has already decided who `user` is and that the dashboard may be seen. */
  async runPanel(rawConfig: unknown, panelId: string, user: AuthUser, rawFilters?: unknown, dashboardName = '') {
    const run = await this.runPanelSteps(rawConfig, panelId, user, rawFilters, false, dashboardName);
    return {
      ...run.merged!,
      durationMs: Date.now() - run.started,
      // From the cache, "updated" is when the source was actually asked, not now.
      ranAt: run.cachedAt ?? new Date().toISOString(),
      ...(run.cachedAt && { fromCache: true, cachedAt: run.cachedAt }),
      // The window the panel looked at, when its own query options changed it.
      ...(run.timeChanged && { time: run.time }),
    };
  }

  /**
   * The query inspector: each query as sent (filters and time filled in), its timing, row count and rows,
   * the expressions, and the merged result. Only for people who may run queries. A query on a data source
   * the caller may not use shows neither its text nor its rows.
   */
  async inspectPanel(id: string, panelId: string, user: AuthUser, rawFilters?: unknown): Promise<PanelInspectResult> {
    if (!can(user, 'datasources:query')) throw new ForbiddenException('Only people who may run queries can inspect a panel');
    const d = await this.load(id);
    if (!d || isTemplate(d) || !this.visible(d, user, undefined, await this.folderMap())) throw new NotFoundException('Dashboard not found');
    const run = await this.runPanelSteps(d.config, panelId, user, rawFilters, true, d.title);
    const steps: PanelInspectStep[] = [];
    for (const { datasourceId, ...step } of run.steps) {
      let usable = true;
      if (datasourceId) {
        try {
          await this.datasources.assertCanUse(datasourceId, user);
        } catch {
          usable = false;
        }
      }
      steps.push(usable
        ? { ...step, rows: step.rows.slice(0, INSPECT_ROWS) }
        : { ...step, compiled: undefined, params: undefined, rows: [], restricted: true });
    }
    return {
      steps,
      merged: run.merged ? { fields: run.merged.fields, rows: run.merged.rows.slice(0, INSPECT_ROWS), truncated: run.merged.truncated } : null,
      ...(run.error && { error: run.error }),
      time: run.time,
      durationMs: Date.now() - run.started,
      ranAt: new Date().toISOString(),
    };
  }

  /**
   * Runs every query of a panel (in parallel), then its expressions, then merges what is shown.
   * inspect: errors are recorded rather than thrown, so the inspector can show them.
   */
  private async runPanelSteps(rawConfig: unknown, panelId: string, user: AuthUser, rawFilters: unknown, inspect: boolean, dashboardName = '') {
    const cfg = upgradeDashboardConfig(rawConfig as DashboardConfig);
    const panel = cfg.panels.find((p) => p.id === panelId);
    const queries = panel && needsQuery(panel.viz.type) ? panelQueriesOf(panel) : [];
    if (!panel || !queries.length) throw new NotFoundException('Panel not found');
    const values = cleanFilterValues(rawFilters, cfg.filters);
    const started = Date.now();
    const opts = panel.queryOptions;
    const range = panelTimeRange(this.timeOf(rawFilters, cfg.time), opts);
    const timeChanged = !!(opts?.timeFrom || opts?.timeShift);
    const time: RunTime = {
      ...range,
      // Max data points sets how many points PromQL asks for (autoStepMs takes one point per 3 pixels).
      useCache: !panel.noCache,
      dashboardName,
      widthPx: opts?.maxDataPoints ? opts.maxDataPoints * 3 : Math.round((panel.w / DASHBOARD_COLUMNS) * 1200),
      minStepMs: opts?.minInterval ? durationMs(opts.minInterval) ?? undefined : undefined,
    };
    const steps: (PanelInspectStep & { datasourceId?: string })[] = [];
    const frames: Record<string, ExprFrame> = {};
    let firstError: { refId: string; error: unknown } | null = null;
    // The oldest cached answer among the queries: the panel's data is as old as that.
    let cachedAt: string | undefined;
    await Promise.all(queries.map(async (q, i) => {
      const t0 = Date.now();
      const base = { refId: q.refId, source: q.inline ? ('inline' as const) : ('saved' as const), ...(q.hide && { hidden: true }) };
      try {
        const r = await this.runPanelQuery(q, user, cfg.filters, values, time);
        frames[q.refId] = r.result;
        const cached = r.result.fromCache;
        if (cached && r.result.cachedAt && (!cachedAt || r.result.cachedAt < cachedAt)) cachedAt = r.result.cachedAt;
        steps[i] = {
          ...base, kind: r.kind, ...(r.name && { name: r.name }), datasource: r.datasource, datasourceId: r.datasourceId,
          compiled: r.compiled, ...(r.params?.length && { params: r.params }), durationMs: Date.now() - t0, rowCount: r.result.rows.length,
          ...(r.result.truncated && { truncated: true }), ...(typeof cached === 'boolean' && { cached }), fields: r.result.fields, rows: r.result.rows,
        };
      } catch (error) {
        if (!firstError || queries.findIndex((x) => x.refId === firstError!.refId) > i) firstError = { refId: q.refId, error };
        steps[i] = {
          ...base, kind: q.inline?.kind ?? 'saved', datasourceId: q.inline?.datasourceId, durationMs: Date.now() - t0, rowCount: 0,
          error: messageOf(error), fields: [], rows: [],
        };
      }
    }));
    const failure = firstError as { refId: string; error: unknown } | null;
    if (failure) {
      if (inspect) return { steps, merged: null, error: `Query ${failure.refId}: ${messageOf(failure.error)}`, time: range, timeChanged, started };
      if (queries.length === 1) throw failure.error;
      const status = failure.error instanceof HttpException ? failure.error.getStatus() : 500;
      throw new HttpException(`Query ${failure.refId}: ${messageOf(failure.error)}`, status);
    }

    const expressions = panel.expressions ?? [];
    let all: Record<string, ExprFrame>;
    const t0 = Date.now();
    try {
      all = runPanelExpressions(expressions, frames, range);
    } catch (e) {
      const message = e instanceof ExpressionError ? e.message : 'An expression failed';
      if (!inspect) throw new BadRequestException(message);
      return { steps, merged: null, error: message, time: range, timeChanged, started };
    }
    for (const e of expressions) {
      const f = all[e.refId];
      steps.push({
        refId: e.refId, source: 'expression', kind: e.type, compiled: describeExpression(e), durationMs: Date.now() - t0,
        rowCount: f.rows.length, ...(e.hide && { hidden: true }), fields: f.fields, rows: f.rows,
      });
    }
    const shown = [...queries.filter((q) => !q.hide).map((q) => q.refId), ...expressions.filter((e) => !e.hide).map((e) => e.refId)];
    const merged = mergePanelFrames(shown.map((refId) => ({ refId, frame: all[refId] })), panel.merge, panel.viz.type);
    merged.rows = thinRows(merged.rows, opts?.maxDataPoints);
    return { steps, merged, error: undefined, time: range, timeChanged, started, cachedAt };
  }

  /** One panel query: a saved one (loaded here, never sent by the viewer) or one written in the panel. */
  private async runPanelQuery(q: PanelQuery, user: AuthUser, filters: DashboardFilter[], values: FilterValues, time: RunTime) {
    if (q.queryId) {
      const saved = await this.prisma.query.findUnique({ where: { id: q.queryId }, include: { datasource: { select: { type: true, name: true, cacheTtlSeconds: true } } } });
      if (!saved) throw new NotFoundException('The saved query behind this panel was deleted');
      const r = await this.runSource(
        { datasourceId: saved.datasourceId, type: saved.datasource.type, cacheTtlSeconds: saved.datasource.cacheTtlSeconds, kind: saved.kind, sql: saved.sql, spec: saved.querySpec }, user, filters, values, time,
      );
      return { ...r, kind: saved.kind, name: saved.name, datasource: saved.datasource.name, datasourceId: saved.datasourceId };
    }
    const inline = q.inline!;
    const ds = await this.prisma.datasource.findUnique({ where: { id: inline.datasourceId }, select: { type: true, name: true, cacheTtlSeconds: true } });
    if (!ds) throw new NotFoundException('The data source behind this panel was removed');
    const r = await this.runSource(
      { datasourceId: inline.datasourceId, type: ds.type, cacheTtlSeconds: ds.cacheTtlSeconds, kind: inline.kind, sql: inline.sql ?? null, spec: inline.spec ?? {} }, user, filters, values, time,
    );
    return { ...r, kind: inline.kind, name: undefined, datasource: ds.name, datasourceId: inline.datasourceId };
  }

  async runFilterOptions(rawConfig: unknown, filterId: string, user: AuthUser, rawFilters?: unknown, dashboardName = '') {
    const cfg = upgradeDashboardConfig(rawConfig as DashboardConfig);
    const filter = cfg.filters.find((f) => f.id === filterId);
    if (!filter) throw new NotFoundException('Filter not found');
    if (filter.type === 'datasource') {
      // Names only, of the sources the author chose; the viewer needs no access of their own.
      const rows = await this.prisma.datasource.findMany({ where: { id: { in: filter.options ?? [] } }, select: { id: true, name: true } });
      const ids = (filter.options ?? []).filter((id) => rows.some((r) => r.id === id));
      return { options: ids, labels: Object.fromEntries(rows.map((r) => [r.id, r.name])) };
    }
    if (!filter.optionsQueryId) return { options: refineOptions(filter.options ?? [], undefined, filter.sort) };
    // Only the parents' values narrow the choices; the filter's own value and unrelated ones do not.
    const parents = cfg.filters.filter((f) => filter.dependsOn?.includes(f.id));
    const values = cleanFilterValues(rawFilters, parents);
    const result = await this.runSaved(filter.optionsQueryId, user, parents, values, { ...this.timeOf(rawFilters, cfg.time), widthPx: 1000, dashboardName });
    const first = result.fields[0];
    const seen = new Set<string>();
    for (const row of result.rows) {
      const v = row[first];
      if (v === null || v === undefined || v === '') continue;
      seen.add(v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
      if (seen.size >= MAX_FILTER_OPTIONS) break;
    }
    return { options: refineOptions([...seen], filter.regex, filter.sort) };
  }

  /** Every value reaches the database as a bound parameter, and row rules are added by the data source service. */
  /** The dashboard time range sent with a panel request (as filter key $time), else the dashboard's default, else the last hour. */
  private timeOf(rawFilters: unknown, time?: DashboardConfig['time']): { from: number; to: number } {
    const raw = rawFilters && typeof rawFilters === 'object' ? (rawFilters as Record<string, unknown>)[TIME_KEY] : undefined;
    const given = Array.isArray(raw) && typeof raw[0] === 'string' ? raw[0] : undefined;
    const opts = timeOptionsOf(time, rawFilters);
    const now = Date.now();
    if (given !== undefined && !resolveTimeRange(given, now, opts)) throw new BadRequestException('The time range is not valid');
    return resolveTimeRange(given, now, opts) ?? resolveTimeRange(time?.default, now, opts) ?? resolveTimeRange(DEFAULT_TIME_RANGE)!;
  }

  private async runSaved(queryId: string, user: AuthUser, filters: DashboardFilter[], values: FilterValues, time: RunTime) {
    const q = await this.prisma.query.findUnique({ where: { id: queryId }, include: { datasource: { select: { type: true, cacheTtlSeconds: true } } } });
    if (!q) throw new NotFoundException('The saved query behind this panel was deleted');
    const r = await this.runSource({ datasourceId: q.datasourceId, type: q.datasource.type, cacheTtlSeconds: q.datasource.cacheTtlSeconds, kind: q.kind, sql: q.sql, spec: q.querySpec }, user, filters, values, time);
    return r.result;
  }

  /** Runs one query with the caller's security context. Also returns the query as sent, for the inspector. */
  private async runSource(
    q: { datasourceId: string; type: string; cacheTtlSeconds: number; kind: string; sql: string | null; spec: unknown },
    user: AuthUser, filters: DashboardFilter[], values: FilterValues, rawTime: RunTime,
  ): Promise<{ result: QueryResult; compiled: string; params?: unknown[] }> {
    const ctx = toSecurityContext(user);
    // A data source picker of this query's type runs it on the chosen source. The choice was checked against the
    // author's list in cleanFilterValues, and that source's own row rules apply through the SecurityContext.
    const picker = filters.find((f) => f.type === 'datasource' && f.sourceType === q.type && values[f.id]?.length);
    const datasourceId = picker ? values[picker.id][0] : q.datasourceId;
    // The keep time belongs to the saved source; a picked source is always asked fresh.
    const ttl = rawTime.useCache === false || datasourceId !== q.datasourceId ? 0 : q.cacheTtlSeconds;
    const time = snapLiveRange(rawTime, ttl);
    const opts = { cache: ttl > 0 };
    const extras = { widthPx: time.widthPx, builtins: { dashboardName: time.dashboardName ?? '', userName: user.name, userLogin: user.email } };
    const range = { from: time.from, to: time.to };
    if (q.kind === 'promql') {
      const stepMs = Math.max(autoStepMs(time.to - time.from, time.widthPx), time.minStepMs ?? 0);
      const expr = bindPromFilters(q.sql ?? '', filters, values, stepMs, false, range, extras);
      const result = await this.datasources.promql(datasourceId, expr, q.spec, { from: time.from, to: time.to, stepMs }, ctx, opts);
      return { result, compiled: `${expr}\n# step ${Math.round(stepMs / 1000)}s` };
    }
    if (q.kind === 'sql') {
      const bound = bindSqlFilters(q.sql ?? '', filters, values, paramStyle(q.type), false, range, extras);
      return { result: await this.datasources.query(datasourceId, bound.sql, bound.values, ctx, opts), compiled: bound.sql, params: bound.values };
    }
    let spec = q.spec as unknown as QuerySpec;
    if (filters.some((f) => (f.column || f.type === 'adhoc') && values[f.id]?.length)) {
      const table = (await this.datasources.schema(datasourceId, ctx)).find((t) => t.name === spec.table);
      spec = applyFiltersToSpec(spec, filters, values, table?.columns.map((c) => c.name) ?? []);
    }
    // Row rules are added by the data source service, below this point.
    return { result: await this.datasources.data(datasourceId, spec, ctx, opts, { from: time.from, to: time.to, stepMs: autoStepMs(time.to - time.from, time.widthPx) }), compiled: JSON.stringify(spec, null, 2) };
  }
}

/** A folder_permissions row as a grant; rows that name nobody (never written by the API) are dropped. */
export function toGrant(r: { roleId: string | null; teamId: string | null; userId: string | null; level: string }): FolderGrant | null {
  const level = r.level === 'view' || r.level === 'edit' || r.level === 'admin' ? r.level : null;
  if (!level) return null;
  if (r.roleId) return { kind: 'role', id: r.roleId, level };
  if (r.teamId) return { kind: 'team', id: r.teamId, level };
  if (r.userId) return { kind: 'user', id: r.userId, level };
  return null;
}
