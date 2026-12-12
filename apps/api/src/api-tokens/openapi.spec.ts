/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildOpenApi, setupApiDocs } from './openapi';
import { SavedQueriesController, SearchController } from './public-api.controller';
import { WhoAmIController } from './api-tokens.controller';
import { ApiTokensService } from './api-tokens.service';
import { DashboardsService } from '../dashboards/dashboards.service';
import { FoldersService } from '../dashboards/folders.service';
import { QueriesService } from '../queries/queries.service';

describe('OpenAPI document', () => {
  it('lists public routes under /api/v1 with their permissions', async () => {
    const mod = await Test.createTestingModule({
      controllers: [SearchController, SavedQueriesController, WhoAmIController],
      providers: [
        { provide: ApiTokensService, useValue: {} },
        { provide: DashboardsService, useValue: {} },
        { provide: FoldersService, useValue: {} },
        { provide: QueriesService, useValue: {} },
      ],
    }).compile();
    const app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api');
    setupApiDocs(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const doc = buildOpenApi(app);
    const fastify = app.getHttpAdapter().getInstance();
    const page = await fastify.inject({ method: 'GET', url: '/api/docs' });
    const file = await fastify.inject({ method: 'GET', url: '/api/docs/openapi.json' });
    await app.close();

    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Paarvix API');
    expect(file.statusCode).toBe(200);
    expect(JSON.parse(file.body).paths['/search']).toBeDefined();

    expect(doc.servers?.[0]?.url).toBe('/api/v1');
    const run = doc.paths['/saved-queries/{id}/run']?.post as unknown as Record<string, unknown>;
    expect(run['x-paarvix-permissions']).toEqual(['datasources:query']);
    expect(run['x-paarvix-read-only-token']).toBe(true);
    expect((doc.paths['/search']?.get as unknown as Record<string, unknown>)['x-paarvix-permissions']).toEqual(['dashboards:read']);
    expect(doc.paths['/whoami']?.get?.description).toContain('Any valid token');
    // Internal routes that were not scanned here, and routes not in the public list, are left out.
    expect(Object.keys(doc.paths).every((p) => !p.startsWith('/api/'))).toBe(true);
  });
});
