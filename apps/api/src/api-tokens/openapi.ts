/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { INestApplication } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { readOnlyAllows } from './token-routes';

/** Where the API documentation is served: the page, and the OpenAPI file itself. */
export const API_DOCS_PATH = 'api/docs';
export const API_SPEC_PATH = 'api/docs/openapi.json';

type Schema = Record<string, unknown>;
interface PublicOperation {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** Path under /api/v1, with {params}. */
  path: string;
  tag: string;
  summary: string;
  body?: Schema;
}

const str = { type: 'string' };
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const filters = { type: 'object', description: 'Dashboard filter values by filter id, as the dashboard page sends them.', additionalProperties: true };

/**
 * The stable, documented API (version 1). Other routes work with a token too, but may change between releases.
 * Adding a route here is a promise to keep it working; change it only with a new version.
 */
const PUBLIC_OPERATIONS: PublicOperation[] = [
  { method: 'get', path: '/health', tag: 'Health', summary: 'Whether the server and its database are up. No sign-in needed.' },
  { method: 'get', path: '/whoami', tag: 'Health', summary: 'Who the token acts as: name, role and permissions.' },
  { method: 'get', path: '/search', tag: 'Search', summary: 'Search dashboards, folders and saved queries by text (?q=) or dashboards by tag (?tag=).' },
  { method: 'get', path: '/dashboards', tag: 'Dashboards', summary: 'List dashboards you may see. Optional ?folder=, ?tag=, ?q=, ?starred=1.' },
  {
    method: 'post', path: '/dashboards', tag: 'Dashboards', summary: 'Create a dashboard.',
    body: obj({ title: str, description: str, config: { type: 'object', description: 'Panels, sections and filters. See the dashboards-as-code guide.' }, folderId: str, tags: { type: 'array', items: str }, roleIds: { type: 'array', items: str } }, ['title']),
  },
  { method: 'get', path: '/dashboards/{id}', tag: 'Dashboards', summary: 'Get one dashboard with its layout and panels.' },
  {
    method: 'put', path: '/dashboards/{id}', tag: 'Dashboards', summary: 'Update a dashboard. Send the version you read; an older version is refused so edits are never lost.',
    body: obj({ title: str, description: str, config: { type: 'object' }, version: { type: 'integer' }, folderId: str, tags: { type: 'array', items: str } }),
  },
  { method: 'delete', path: '/dashboards/{id}', tag: 'Dashboards', summary: 'Delete a dashboard.' },
  { method: 'post', path: '/dashboards/{id}/panels/{panelId}/data', tag: 'Dashboards', summary: "A panel's data, with your row rules applied.", body: obj({ filters }) },
  {
    method: 'post', path: '/dashboards/io/export', tag: 'Dashboards as code', summary: 'Export dashboards as a JSON file (never connection details or secrets).',
    body: obj({ ids: { type: 'array', items: str }, all: { type: 'boolean' }, includeQueries: { type: 'boolean' } }),
  },
  { method: 'post', path: '/dashboards/io/preview', tag: 'Dashboards as code', summary: 'Check a file before importing: what it holds and which data sources it needs.', body: obj({ text: str }, ['text']) },
  {
    method: 'post', path: '/dashboards/io/import', tag: 'Dashboards as code', summary: 'Import a dashboards file, mapping each data source placeholder to a data source here.',
    body: obj({ text: str, datasourceMap: { type: 'object', additionalProperties: str }, onClash: { type: 'string', enum: ['overwrite', 'copy'] } }, ['text', 'datasourceMap', 'onClash']),
  },
  { method: 'get', path: '/folders', tag: 'Folders', summary: 'List folders you may see.' },
  { method: 'post', path: '/folders', tag: 'Folders', summary: 'Create a folder.', body: obj({ name: str, parentId: str, roleIds: { type: 'array', items: str } }, ['name']) },
  { method: 'patch', path: '/folders/{id}', tag: 'Folders', summary: 'Rename or move a folder, or change who may view it.', body: obj({ name: str, parentId: str, roleIds: { type: 'array', items: str } }) },
  { method: 'delete', path: '/folders/{id}', tag: 'Folders', summary: 'Delete an empty folder.' },
  { method: 'get', path: '/datasources', tag: 'Data sources', summary: 'List data sources you may use. Passwords and keys are never returned, only whether one is set.' },
  { method: 'get', path: '/datasources/{id}/schema', tag: 'Data sources', summary: 'Tables and columns of a data source.' },
  { method: 'post', path: '/datasources/{id}/test', tag: 'Data sources', summary: 'Test the connection to a data source.' },
  { method: 'get', path: '/queries', tag: 'Saved queries', summary: 'List saved queries you may run: your own and shared ones.' },
  { method: 'post', path: '/saved-queries/{id}/run', tag: 'Saved queries', summary: 'Run a saved query, with your row rules applied.', body: obj({ time: { type: 'string', description: 'Time range for PromQL and {{range}} queries, e.g. "1h".' } }) },
  {
    method: 'post', path: '/queries/run', tag: 'Saved queries', summary: 'Run a query without saving it: builder, SELECT-only SQL, or PromQL.',
    body: obj({ datasourceId: str, kind: { type: 'string', enum: ['builder', 'sql', 'promql'] }, sql: str, spec: { type: 'object' }, time: str }, ['datasourceId', 'kind']),
  },
];

/** Controller + method name to the permissions it needs, read from the same decorators the guard reads. */
function permissionIndex(app: INestApplication): Map<string, { permissions: string[]; anyUser: boolean }> {
  const out = new Map<string, { permissions: string[]; anyUser: boolean }>();
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const type = wrapper.metatype as (new (...args: unknown[]) => unknown) | undefined;
      if (!type?.prototype) continue;
      for (const key of Object.getOwnPropertyNames(type.prototype)) {
        if (key === 'constructor') continue;
        const fn = (type.prototype as Record<string, unknown>)[key];
        if (typeof fn !== 'function') continue;
        const permissions = (Reflect.getMetadata('pvx:permissions', fn) ?? Reflect.getMetadata('pvx:permissions', type) ?? []) as string[];
        const anyUser = !!(Reflect.getMetadata('pvx:any-user', fn) ?? Reflect.getMetadata('pvx:any-user', type));
        out.set(`${type.name}_${key}`, { permissions, anyUser });
      }
    }
  }
  return out;
}

/** The OpenAPI document of the public API, built from the running routes and their permission decorators. */
export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Paarvix API')
    .setDescription([
      'The Paarvix REST API, version 1. Every request acts as the owner of the token, with their current role,',
      'data-source access and row rules, so a token can never do more than its owner.',
      '',
      'Send a token as `Authorization: Bearer pvx_...`. Make one under Your account → API tokens, or for a',
      'service account under Administration → Service accounts. Read-only tokens may call GET routes and the',
      'POST routes marked read-only below.',
    ].join('\n'))
    .setVersion('1')
    .setLicense('AGPL-3.0', 'https://www.gnu.org/licenses/agpl-3.0.html')
    .addServer('/api/v1')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'pvx_ token', description: 'A Paarvix API token' }, 'token')
    .build();

  const scanned = SwaggerModule.createDocument(app, config, { operationIdFactory: (controller, method) => `${controller}_${method}` });
  const perms = permissionIndex(app);
  const paths: OpenAPIObject['paths'] = {};

  for (const op of PUBLIC_OPERATIONS) {
    const found = scanned.paths[`/api${op.path}`]?.[op.method];
    if (!found) continue;
    const need = perms.get(found.operationId ?? '');
    const pattern = `/api${op.path.replace(/\{(\w+)\}/g, ':$1')}`;
    const readOnly = readOnlyAllows(op.method, pattern);
    const notes = [
      need?.permissions.length ? `Needs permission: ${need.permissions.map((p) => `\`${p}\``).join(', ')}.` : need?.anyUser ? 'Any valid token.' : 'No sign-in needed.',
      readOnly ? 'Read-only tokens may call this.' : 'Needs a token that is not read-only.',
    ];
    const operation = {
      ...found,
      tags: [op.tag],
      summary: op.summary,
      description: notes.join(' '),
      security: op.path === '/health' ? [] : [{ token: [] }],
      'x-paarvix-permissions': need?.permissions ?? [],
      'x-paarvix-read-only-token': readOnly,
      ...(op.body ? { requestBody: { required: true, content: { 'application/json': { schema: op.body } } } } : {}),
      responses: {
        ...(found.responses ?? {}),
        '401': { description: 'No token, or the token is not valid, expired or revoked.' },
        '403': { description: 'The token owner lacks the permission, or the token is read-only.' },
        '429': { description: 'Too many requests for this token. Wait a minute.' },
      },
    };
    paths[op.path] = { ...(paths[op.path] ?? {}), [op.method]: operation };
  }
  return { ...scanned, paths, components: { ...scanned.components, schemas: {} } };
}

/**
 * Serves the documentation page at /api/docs and the OpenAPI file at /api/docs/openapi.json.
 * Set PAARVIX_API_DOCS=off to turn both off. The document lists routes only; it holds no data.
 */
export function setupApiDocs(app: INestApplication): boolean {
  if (/^(off|false|0|no)$/i.test(process.env.PAARVIX_API_DOCS ?? '')) return false;
  SwaggerModule.setup(API_DOCS_PATH, app, () => buildOpenApi(app), {
    jsonDocumentUrl: API_SPEC_PATH,
    raw: ['json'],
    customSiteTitle: 'Paarvix API',
    swaggerOptions: { persistAuthorization: false, defaultModelsExpandDepth: -1 },
  });
  return true;
}
