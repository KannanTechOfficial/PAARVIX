/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit,
} from '@nestjs/common';
import {
  type DashboardConfig, type FilterValues, MAX_REPEATS, MAX_SNAPSHOTS_PER_DASHBOARD, SNAPSHOT_EXPIRY_MS, type SnapshotDocument,
  type SnapshotPanelData, type SnapshotSummary, type ShareLinkInput, TIME_KEY, snapshotInputSchema, upgradeDashboardConfig,
} from '@paarvix/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { type AuthUser, can } from '../access/auth-user';
import { DashboardsService } from '../dashboards/dashboards.service';
import { ShareService } from '../share/share.service';
import { SNAPSHOT_BUDGET, freezePanel, pack, snapshotDocument, stripConfig } from './snapshot-data';

const CLEAN_EVERY_MS = 15 * 60 * 1000;
const GONE = 'This snapshot does not exist or has ended';

const include = {
  creator: { select: { id: true, name: true } },
  dashboard: { select: { title: true } },
  _count: { select: { shareLinks: { where: { revokedAt: null } } } },
} as const;
type Row = Prisma.DashboardSnapshotGetPayload<{ include: typeof include }>;

/** Only the filter values a dashboard knows, plus its time range; the rest is dropped before anything runs or is stored. */
export function cleanSnapshotFilters(raw: FilterValues | undefined, cfg: DashboardConfig): FilterValues {
  if (!raw) return {};
  const keys = new Set([...(cfg.filters ?? []).map((f) => f.id), TIME_KEY]);
  const out: FilterValues = {};
  for (const [k, v] of Object.entries(raw)) if (keys.has(k)) out[k] = v;
  return out;
}

/**
 * Snapshots. Taking one runs every panel on the server as the person taking it, so their row rules are
 * applied before anything is kept; a snapshot can never hold rows its creator could not see. Opening one runs no query.
 * Outside viewers reach a snapshot only through a share link (see ShareService), so password, expiry and revoking are shared.
 */
@Injectable()
export class SnapshotsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Snapshots');
  private timer: NodeJS.Timeout | null = null;
  /** One capture at a time per person: each one runs every panel of a dashboard. */
  private readonly capturing = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboards: DashboardsService,
    private readonly share: ShareService,
  ) {}

  onModuleInit() {
    void this.cleanup();
    this.timer = setInterval(() => void this.cleanup(), CLEAN_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Removes snapshots past their end time. Their share links go with them. */
  async cleanup(now = new Date()) {
    try {
      const r = await this.prisma.dashboardSnapshot.deleteMany({ where: { expiresAt: { lte: now } } });
      if (r.count) this.log.log(`Removed ${r.count} ended snapshot(s)`);
      return r.count;
    } catch (e) {
      this.log.warn(`Snapshot cleanup failed: ${(e as Error).message}`);
      return 0;
    }
  }

  private summary(s: Row, user: AuthUser): SnapshotSummary {
    return {
      id: s.id,
      dashboardId: s.dashboardId,
      dashboardTitle: s.dashboard.title,
      name: s.name,
      createdAt: s.createdAt.toISOString(),
      expiresAt: s.expiresAt?.toISOString() ?? null,
      creator: s.creator,
      warnings: s.warnings,
      sizeBytes: s.sizeBytes,
      activeLinks: s._count.shareLinks,
      canDelete: this.mayManage(s, user),
    };
  }

  private mayManage(s: { createdBy: string }, user: AuthUser) {
    return s.createdBy === user.id || can(user, 'dashboards:delete');
  }

  private ended(s: { expiresAt: Date | null }) {
    return !!s.expiresAt && s.expiresAt.getTime() <= Date.now();
  }

  async create(dashboardId: string, raw: unknown, user: AuthUser): Promise<SnapshotSummary> {
    const parsed = snapshotInputSchema.safeParse(raw ?? {});
    if (!parsed.success) throw new BadRequestException('The snapshot settings are not valid');
    const input = parsed.data;
    // The same check as opening the dashboard: hidden dashboards answer "not found".
    const d = await this.dashboards.findById(dashboardId, user);
    if (!d.config) throw new BadRequestException('Template screens cannot be saved as a snapshot');
    if ((await this.prisma.dashboardSnapshot.count({ where: { dashboardId } })) >= MAX_SNAPSHOTS_PER_DASHBOARD) {
      throw new BadRequestException(`A dashboard can have at most ${MAX_SNAPSHOTS_PER_DASHBOARD} snapshots. Delete one first.`);
    }
    if (this.capturing.has(user.id)) throw new ConflictException('A snapshot is already being taken. Wait for it to finish.');
    this.capturing.add(user.id);
    try {
      const ms = SNAPSHOT_EXPIRY_MS[input.expires ?? 'never'];
      const cfg = upgradeDashboardConfig(d.config as DashboardConfig);
      const filters = cleanSnapshotFilters(input.filters, cfg);
      const { panels, warnings } = await this.capture(d.config, cfg, filters, user);
      const data = pack(panels);
      const saved = await this.prisma.dashboardSnapshot.create({
        data: {
          dashboardId,
          name: (input.name ?? '').replace(/\s+/g, ' '),
          title: d.title,
          description: d.description ?? null,
          config: stripConfig(cfg) as unknown as Prisma.InputJsonValue,
          filters: filters as unknown as Prisma.InputJsonValue,
          data: new Uint8Array(data),
          sizeBytes: data.length,
          warnings,
          expiresAt: ms === null ? null : new Date(Date.now() + ms),
          createdBy: user.id,
        },
        include,
      });
      return this.summary(saved, user);
    } finally {
      this.capturing.delete(user.id);
    }
  }

  /** Runs each panel as `user` (their security context and row rules; never a preview role) and keeps the rows within the limits. */
  private async capture(rawConfig: unknown, cfg: DashboardConfig, filters: FilterValues, user: AuthUser) {
    const panels: Record<string, SnapshotPanelData> = {};
    let budget = SNAPSHOT_BUDGET;
    let warnings = 0;
    for (const p of cfg.panels) {
      if (!p.queryId) continue;
      // A repeating panel is kept once per chosen value, as the dashboard drew it.
      const repeat = p.viz.repeat;
      const chosen = repeat ? (filters[repeat] ?? []).slice(0, MAX_REPEATS) : [];
      const runs = chosen.length ? chosen.map((v) => ({ key: `${p.id}::${v}`, f: { ...filters, [repeat!]: [v] } })) : [{ key: p.id, f: filters }];
      for (const run of runs) {
        let frozen: { data: SnapshotPanelData; bytes: number };
        try {
          frozen = freezePanel(await this.dashboards.runPanel(rawConfig, p.id, user, run.f), budget);
        } catch (e) {
          const data: SnapshotPanelData = {
            fields: [], rows: [], truncated: true, ranAt: new Date().toISOString(), durationMs: 0, warning: 'error',
            error: String((e as Error).message ?? 'The panel could not be loaded').slice(0, 300),
          };
          frozen = { data, bytes: 400 };
        }
        panels[run.key] = frozen.data;
        budget = Math.max(0, budget - frozen.bytes);
        if (frozen.data.warning) warnings++;
      }
    }
    return { panels, warnings };
  }

  /** Snapshots the caller may open: those of dashboards they may open. `dashboardId` narrows to one dashboard. */
  async list(user: AuthUser, dashboardId?: string): Promise<SnapshotSummary[]> {
    let ids: string[];
    if (dashboardId) {
      await this.dashboards.findById(dashboardId, user);
      ids = [dashboardId];
    } else {
      ids = (await this.dashboards.findAll(user)).map((d) => d.id);
    }
    const rows = await this.prisma.dashboardSnapshot.findMany({
      where: { dashboardId: { in: ids }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      include,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows.map((s) => this.summary(s, user));
  }

  private async loadFor(id: string, user: AuthUser) {
    const s = await this.prisma.dashboardSnapshot.findUnique({ where: { id }, include });
    if (!s || this.ended(s)) throw new NotFoundException(GONE);
    // Visible to people who may open the dashboard it was taken from, checked again on every request.
    try {
      await this.dashboards.findById(s.dashboardId, user);
    } catch {
      throw new NotFoundException(GONE);
    }
    return s;
  }

  async get(id: string, user: AuthUser): Promise<SnapshotDocument & { summary: SnapshotSummary }> {
    const s = await this.loadFor(id, user);
    return { ...snapshotDocument(s), summary: this.summary(s, user) };
  }

  async remove(id: string, user: AuthUser) {
    const s = await this.loadFor(id, user);
    if (!this.mayManage(s, user)) throw new ForbiddenException('Only the person who took it, or someone who may delete dashboards, can delete this snapshot');
    await this.prisma.dashboardSnapshot.delete({ where: { id } });
    return { removed: id };
  }

  // ---------- share links that open a snapshot ----------

  async links(id: string, user: AuthUser) {
    const s = await this.loadFor(id, user);
    return this.share.listForSnapshot(s.dashboardId, s.id);
  }

  async createLink(id: string, input: ShareLinkInput, user: AuthUser) {
    const s = await this.loadFor(id, user);
    return this.share.create(s.dashboardId, input, user, { id: s.id, expiresAt: s.expiresAt });
  }

  async revokeLink(id: string, linkId: string, user: AuthUser) {
    const s = await this.loadFor(id, user);
    return this.share.revoke(s.dashboardId, linkId, s.id);
  }
}
