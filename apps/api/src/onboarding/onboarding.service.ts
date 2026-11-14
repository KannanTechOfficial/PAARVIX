/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { upgradeDashboardConfig } from '@paarvix/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DatasourcesService } from '../datasources/datasources.service';
import type { AuthUser } from '../access/auth-user';
import { SAMPLE_QUERIES, sampleDashboardConfig, writeSampleWorkbook } from './sample-college';

const SAMPLE_KEY = 'onboarding.sample';
const SAMPLE_NAME = 'Sample College (fake data)';

/** First-run help: what exists yet, and the one-click sample College dashboard. */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly datasources: DatasourcesService,
  ) {}

  private async existingSample(): Promise<string | null> {
    const s = await this.prisma.setting.findUnique({ where: { key: SAMPLE_KEY } });
    const id = (s?.value as { dashboardId?: string } | null)?.dashboardId;
    if (!id) return null;
    return (await this.prisma.dashboard.findUnique({ where: { id }, select: { id: true } }))?.id ?? null;
  }

  async status() {
    const [datasources, dashboards, sample] = await Promise.all([
      this.prisma.datasource.count(),
      this.prisma.dashboard.count(),
      this.existingSample(),
    ]);
    return { datasources, dashboards, sampleDashboardId: sample };
  }

  /**
   * Makes the sample data source (an uploaded workbook, so it behaves exactly like the person's own files),
   * its saved queries and a ready dashboard with filters. Running it again opens the same dashboard.
   */
  async createSample(user: AuthUser): Promise<{ dashboardId: string; created: boolean }> {
    const existing = await this.existingSample();
    if (existing) return { dashboardId: existing, created: false };

    const dir = await mkdtemp(join(tmpdir(), 'paarvix-sample-'));
    let datasourceId: string | null = null;
    try {
      const file = join(dir, 'sample-college.xlsx');
      await writeSampleWorkbook(file);
      datasourceId = (await this.datasources.createFromUpload(SAMPLE_NAME, file, user.id)).id;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    const ids: Record<string, string> = {};
    for (const q of SAMPLE_QUERIES) {
      const saved = await this.prisma.query.create({
        data: {
          name: q.name,
          description: 'Made by the first-run wizard from invented sample data.',
          kind: 'builder',
          datasourceId,
          querySpec: q.spec as unknown as Prisma.InputJsonValue,
          visibility: 'shared',
          createdBy: user.id,
        },
      });
      ids[q.key] = saved.id;
    }
    const d = await this.prisma.dashboard.create({
      data: {
        title: 'Sample College',
        description: 'Results, attendance and fees, made from invented sample data.',
        slug: `d-${randomBytes(6).toString('hex')}`,
        config: upgradeDashboardConfig(sampleDashboardConfig(ids)) as unknown as Prisma.InputJsonValue,
        createdBy: user.id,
      },
    });
    await this.prisma.setting.upsert({
      where: { key: SAMPLE_KEY },
      update: { value: { dashboardId: d.id, datasourceId } },
      create: { key: SAMPLE_KEY, value: { dashboardId: d.id, datasourceId } },
    });
    return { dashboardId: d.id, created: true };
  }
}
