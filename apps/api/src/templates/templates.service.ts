/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { upgradeDashboardConfig } from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import { MONITORING } from './monitoring-templates';

/** What a monitoring template made, so applying it again or removing it touches exactly those. */
interface MadeByTemplate { datasourceId: string; queryIds: string[]; dashboardIds: string[]; alertIds: string[] }
const madeKey = (key: string) => `template.${key}`;

interface TemplateDashboard {
  slug: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
}

const TEMPLATES: Record<string, TemplateDashboard[]> = {
  college: [
    {
      slug: 'student-portfolio',
      title: 'Student Portfolio',
      description:
        'Student record with biometric feed, attendance log, timetable, grades, and internals.',
      category: 'Education',
      tags: ['Education', 'Student', 'Attendance', 'Grades'],
    },
    {
      slug: 'college-analytics',
      title: 'College & Department Analytics',
      description:
        'Executive and HOD view of department attendance, pass percentage, grades, and defaulters.',
      category: 'Education',
      tags: ['Education', 'Departments', 'Defaulters', 'Analytics'],
    },
  ],
};

@Injectable()
export class TemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  private dashboardsFor(key: string): TemplateDashboard[] {
    const dashboards = TEMPLATES[key];
    if (!dashboards) {
      throw new NotFoundException('Unknown template');
    }
    return dashboards;
  }

  /** Creates the template's dashboards. Safe to repeat. */
  async apply(key: string, datasourceId: string, user: { id: string; email?: string }) {
    if (MONITORING[key]) return this.applyMonitoring(key, datasourceId, user);
    const datasource = datasourceId
      ? await this.prisma.datasource.findUnique({ where: { id: datasourceId } })
      : null;
    if (!datasource) {
      throw new BadRequestException('Choose a connected data source');
    }
    for (const { slug, title, description, category, tags } of this.dashboardsFor(key)) {
      await this.prisma.dashboard.upsert({
        where: { slug },
        update: { config: { category, tags, template: key, datasourceId } },
        create: {
          slug,
          title,
          description,
          isPublic: false,
          createdBy: user.id,
          config: { category, tags, template: key, datasourceId },
        },
      });
    }
    return { applied: key };
  }

  /** Removes the template's dashboards, returning the workspace to empty. */
  async remove(key: string, _user: { id: string }) {
    if (MONITORING[key]) {
      await this.removeMonitoring(key);
      return { removed: key };
    }
    const slugs = this.dashboardsFor(key).map((d) => d.slug);
    await this.prisma.dashboard.deleteMany({ where: { slug: { in: slugs } } });
    return { removed: key };
  }

  /**
   * Monitoring templates make real saved queries (shared), dashboards with fixed slugs, and ready alert rules.
   * The alerts start switched off, addressed to the person who applied the template, so nothing is emailed until they turn them on.
   */
  private async applyMonitoring(key: string, datasourceId: string, user: { id: string; email?: string }) {
    const t = MONITORING[key];
    let source = datasourceId ? await this.prisma.datasource.findUnique({ where: { id: datasourceId } }) : null;
    if (t.sourceType === 'uptime' && source?.type !== 'uptime') {
      source = (await this.prisma.datasource.findFirst({ where: { type: 'uptime' } }))
        ?? (await this.prisma.datasource.create({ data: { name: 'Website checks', type: 'uptime', config: {}, createdBy: user.id } }));
    }
    // Demo data needs no setup: the first demo source is used, or one is made with the default seed.
    if (t.sourceType === 'demo' && source?.type !== 'demo') {
      source = (await this.prisma.datasource.findFirst({ where: { type: 'demo' }, orderBy: { createdAt: 'asc' } }))
        ?? (await this.prisma.datasource.create({ data: { name: 'Demo data', type: 'demo', config: { seed: 1, series: 3 }, createdBy: user.id } }));
    }
    if (!source || source.type !== t.sourceType) throw new BadRequestException(t.sourceType === 'prometheus' ? 'Choose a Prometheus data source' : 'Choose a data source');
    await this.removeMonitoring(key);

    const made: MadeByTemplate = { datasourceId: source.id, queryIds: [], dashboardIds: [], alertIds: [] };
    const q: Record<string, string> = {};
    for (const tq of t.queries) {
      const saved = await this.prisma.query.create({
        data: {
          name: tq.name,
          description: 'Made by a monitoring template.',
          kind: tq.kind,
          datasourceId: source.id,
          querySpec: (tq.kind === 'promql' ? tq.prom : tq.spec) as unknown as Prisma.InputJsonValue,
          sql: tq.kind === 'promql' ? tq.expr : null,
          visibility: 'shared',
          createdBy: user.id,
        },
      });
      q[tq.key] = saved.id;
      made.queryIds.push(saved.id);
    }
    const dashboards: Record<string, string> = {};
    for (const td of t.dashboards) {
      const config = upgradeDashboardConfig(td.config(q, dashboards)) as unknown as Prisma.InputJsonValue;
      const d = await this.prisma.dashboard.upsert({
        where: { slug: td.slug },
        update: { title: td.title, description: td.description, config },
        create: { slug: td.slug, title: td.title, description: td.description, config, createdBy: user.id },
      });
      dashboards[td.slug] = d.id;
      made.dashboardIds.push(d.id);
    }
    for (const a of t.alerts) {
      const rule = await this.prisma.alertRule.create({
        data: {
          name: a.name, queryId: q[a.query], condition: 'threshold', column: a.column, operator: a.operator, threshold: a.threshold,
          forMinutes: a.forMinutes, intervalMinutes: a.intervalMinutes, recipients: user.email ? [user.email] : [], cooldownMinutes: 60,
          enabled: false, createdBy: user.id,
        },
      });
      made.alertIds.push(rule.id);
    }
    await this.prisma.setting.upsert({
      where: { key: madeKey(key) },
      update: { value: made as unknown as Prisma.InputJsonValue },
      create: { key: madeKey(key), value: made as unknown as Prisma.InputJsonValue },
    });
    return { applied: key, dashboards, datasourceId: source.id };
  }

  private async removeMonitoring(key: string) {
    const row = await this.prisma.setting.findUnique({ where: { key: madeKey(key) } });
    const made = row?.value as unknown as MadeByTemplate | undefined;
    const slugs = MONITORING[key].dashboards.map((d) => d.slug);
    await this.prisma.dashboard.deleteMany({ where: { OR: [{ slug: { in: slugs } }, { id: { in: made?.dashboardIds ?? [] } }] } });
    if (made) {
      await this.prisma.alertRule.deleteMany({ where: { id: { in: made.alertIds } } });
      await this.prisma.query.deleteMany({ where: { id: { in: made.queryIds } } });
      await this.prisma.setting.delete({ where: { key: madeKey(key) } });
    }
  }

  /** Which monitoring templates are applied, and their dashboards, for the Templates page. */
  async status() {
    const out: Record<string, { dashboards: Record<string, string> } | null> = {};
    for (const key of Object.keys(MONITORING)) {
      const row = await this.prisma.setting.findUnique({ where: { key: madeKey(key) } });
      if (!row) {
        out[key] = null;
        continue;
      }
      const list = await this.prisma.dashboard.findMany({ where: { slug: { in: MONITORING[key].dashboards.map((d) => d.slug) } }, select: { id: true, slug: true } });
      out[key] = { dashboards: Object.fromEntries(list.map((d) => [d.slug, d.id])) };
    }
    return out;
  }
}
