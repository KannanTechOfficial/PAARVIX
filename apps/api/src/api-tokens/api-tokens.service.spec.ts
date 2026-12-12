/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ApiTokensService } from './api-tokens.service';
import { bearerApiToken, generateToken, hashToken, isWellFormedToken } from './token-format';
import { readOnlyAllows, rewriteApiV1 } from './token-routes';

const owner = {
  id: 'u1', email: 'a@b.c', name: 'A', language: 'en', department: null, roleId: 'r1', role: 'editor', roleName: 'Editor',
  permissions: ['dashboards:read', 'dashboards:write'], isSuperAdmin: false, homeDashboardId: null, attributes: {}, locked: false, twoFactorEnabled: false,
};

function setup() {
  const rows: any[] = [];
  const prisma = {
    apiToken: {
      count: jest.fn(async () => rows.filter((r) => !r.revokedAt).length),
      create: jest.fn(async ({ data }: any) => {
        const r = { id: `t${rows.length + 1}`, createdAt: new Date(), lastUsedAt: null, lastUsedIp: null, revokedAt: null, ...data };
        rows.push(r);
        return r;
      }),
      findUnique: jest.fn(async ({ where }: any) => rows.find((r) => (where.id ? r.id === where.id : r.tokenHash === where.tokenHash)) ?? null),
      update: jest.fn(async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id), data)),
    },
  };
  let active = true;
  const roles = { resolve: jest.fn(async () => (active ? { ...owner } : null)) };
  const service = new ApiTokensService(prisma as any, roles as any);
  return { service, rows, deactivate: () => (active = false) };
}

describe('token format', () => {
  it('makes pvx_ tokens that pass their own check', () => {
    const t = generateToken();
    expect(t).toMatch(/^pvx_[A-Za-z0-9]{46}$/);
    expect(isWellFormedToken(t)).toBe(true);
    expect(generateToken()).not.toBe(t);
  });

  it('refuses a token with one character changed', () => {
    const t = generateToken();
    const changed = t.slice(0, 10) + (t[10] === 'a' ? 'b' : 'a') + t.slice(11);
    expect(isWellFormedToken(changed)).toBe(false);
    expect(isWellFormedToken('pvx_short')).toBe(false);
  });

  it('reads only pvx_ bearer tokens', () => {
    expect(bearerApiToken('Bearer pvx_abc')).toBe('pvx_abc');
    expect(bearerApiToken('Bearer eyJhbGciOi')).toBeNull();
    expect(bearerApiToken(undefined)).toBeNull();
  });
});

describe('ApiTokensService', () => {
  it('stores only the hash and shows the token once', async () => {
    const { service, rows } = setup();
    const made = await service.create('u1', { name: 'Backup script' }, owner as any);
    expect(made.token).toMatch(/^pvx_/);
    expect(rows[0].tokenHash).toBe(hashToken(made.token));
    expect(JSON.stringify(rows[0])).not.toContain(made.token);
    expect(rows[0].prefix).toBe(made.token.slice(0, 10));
  });

  it('signs in as the owner with the owner’s current role', async () => {
    const { service } = setup();
    const made = await service.create('u1', { name: 'CI', readOnly: true }, owner as any);
    const user = await service.authenticate(made.token, '10.0.0.1');
    expect(user.id).toBe('u1');
    expect(user.permissions).toEqual(owner.permissions);
    expect(user.apiToken).toEqual({ id: made.id, readOnly: true });
  });

  it('refuses revoked, expired and unknown tokens, and tokens of deactivated owners', async () => {
    const { service, rows, deactivate } = setup();
    const a = await service.create('u1', { name: 'one' }, owner as any);
    await service.revoke('u1', a.id);
    await expect(service.authenticate(a.token)).rejects.toThrow('not valid');

    const b = await service.create('u1', { name: 'two', expiresInDays: 7 }, owner as any);
    rows[1].expiresAt = new Date(Date.now() - 1000);
    await expect(service.authenticate(b.token)).rejects.toThrow('not valid');

    await expect(service.authenticate(generateToken())).rejects.toThrow('not valid');

    const c = await service.create('u1', { name: 'three' }, owner as any);
    deactivate();
    await expect(service.authenticate(c.token)).rejects.toThrow('not valid');
  });

  it('pauses an address after many wrong tokens', async () => {
    const { service } = setup();
    for (let i = 0; i < 20; i++) await expect(service.authenticate('pvx_wrong', '1.2.3.4')).rejects.toThrow('not valid');
    await expect(service.authenticate('pvx_wrong', '1.2.3.4')).rejects.toThrow('Too many');
    await expect(service.authenticate('pvx_wrong', '5.6.7.8')).rejects.toThrow('not valid');
  });

  it('validates the name and expiry', async () => {
    const { service } = setup();
    await expect(service.create('u1', { name: 'x' }, owner as any)).rejects.toThrow('name');
    await expect(service.create('u1', { name: 'ok name', expiresInDays: 5000 }, owner as any)).rejects.toThrow();
  });

  it('only lets the owner revoke a token', async () => {
    const { service } = setup();
    const a = await service.create('u1', { name: 'mine' }, owner as any);
    await expect(service.revoke('someone-else', a.id)).rejects.toThrow('not found');
  });
});

describe('read-only tokens and v1 addresses', () => {
  it('allows reads and the listed read-only POST routes only', () => {
    expect(readOnlyAllows('GET', '/api/dashboards')).toBe(true);
    expect(readOnlyAllows('POST', '/api/dashboards/:id/panels/:panelId/data')).toBe(true);
    expect(readOnlyAllows('POST', '/api/dashboards')).toBe(false);
    expect(readOnlyAllows('DELETE', '/api/dashboards/:id')).toBe(false);
    expect(readOnlyAllows('POST', undefined)).toBe(false);
  });

  it('maps /api/v1 to /api', () => {
    expect(rewriteApiV1('/api/v1/dashboards?q=x')).toBe('/api/dashboards?q=x');
    expect(rewriteApiV1('/api/v1')).toBe('/api');
    expect(rewriteApiV1('/api/v10/x')).toBe('/api/v10/x');
    expect(rewriteApiV1('/api/dashboards')).toBe('/api/dashboards');
  });
});
