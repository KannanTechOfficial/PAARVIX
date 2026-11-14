/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { parseDuration, SessionsService } from './sessions.service';

function setup(env: Record<string, string> = {}) {
  const rows: any[] = [];
  const match = (r: any, where: any) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === 'id' && v && typeof v === 'object') return 'not' in v ? r.id !== v.not : v.in.includes(r.id);
      if (v && typeof v === 'object' && 'gt' in v) return r[k] > v.gt;
      return r[k] === v;
    });
  const prisma = {
    session: {
      create: jest.fn(async ({ data }: any) => {
        const r = { id: `s${rows.length + 1}`, revokedAt: null, previousHash: null, previousUntil: null, createdAt: new Date(), lastUsedAt: new Date(Date.now() + rows.length), ...data };
        rows.push(r);
        return r;
      }),
      findUnique: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null),
      findMany: jest.fn(async ({ where, skip }: any) => rows.filter((r) => match(r, where)).sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(skip ?? 0)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const hit = rows.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
  };
  const service = new SessionsService(prisma as any, { get: (k: string) => env[k] } as any);
  return { service, rows, prisma };
}

describe('parseDuration', () => {
  it.each([['15m', 900_000], ['7d', 604_800_000], ['12h', 43_200_000], ['3600s', 3_600_000], ['60', 60_000], ['', 5], ['0d', 5], ['1w', 5], [undefined, 5]])('%p', (v, ms) => {
    expect(parseDuration(v, 5)).toBe(ms);
  });
});

describe('SessionsService', () => {
  it('stores only a hash of the token id and rotates it', async () => {
    const { service, rows } = setup();
    const { sessionId, tokenId } = await service.create('u1', 'password', { ip: '1.2.3.4', userAgent: 'x'.repeat(400) });
    expect(rows[0].tokenHash).not.toBe(tokenId);
    expect(rows[0].userAgent).toHaveLength(300);
    const next = await service.rotate(sessionId, 'u1', tokenId);
    expect(next).not.toBe(tokenId);
    expect(await service.isActive(sessionId, 'u1')).toBe(true);
  });

  it('accepts the previous id briefly (two tabs), then a stale replay ends the session', async () => {
    const { service, rows } = setup();
    const { sessionId, tokenId } = await service.create('u1', 'password');
    const second = await service.rotate(sessionId, 'u1', tokenId);
    await expect(service.rotate(sessionId, 'u1', tokenId)).resolves.toBeDefined(); // within grace
    rows[0].previousUntil = new Date(Date.now() - 1);
    await expect(service.rotate(sessionId, 'u1', second)).rejects.toThrow(/sign in again/);
    expect(rows[0].revokedReason).toBe('reuse');
    expect(await service.isActive(sessionId, 'u1')).toBe(false);
  });

  it('refuses other users, ended and expired sessions', async () => {
    const { service, rows } = setup({ JWT_REFRESH_EXPIRY: '1d', SESSION_MAX_AGE: '2d' });
    const { sessionId, tokenId } = await service.create('u1', 'password');
    await expect(service.rotate(sessionId, 'u2', tokenId)).rejects.toThrow();
    await expect(service.rotate('nope', 'u1', tokenId)).rejects.toThrow();
    rows[0].expiresAt = new Date(Date.now() - 1);
    await expect(service.rotate(sessionId, 'u1', tokenId)).rejects.toThrow();
    expect(service.idleMs).toBe(86_400_000);
    expect(service.maxMs).toBe(2 * 86_400_000);
  });

  it('the idle end never passes the absolute end', async () => {
    const { service, rows } = setup();
    const { sessionId, tokenId } = await service.create('u1', 'password');
    const cap = new Date(Date.now() + 60_000);
    rows[0].maxExpiresAt = cap;
    await service.rotate(sessionId, 'u1', tokenId);
    expect(rows[0].expiresAt.getTime()).toBeLessThanOrEqual(cap.getTime());
  });

  it('revokes one, all but current, and only own sessions; lists active ones', async () => {
    const { service } = setup();
    const a = await service.create('u1', 'password');
    const b = await service.create('u1', 'google');
    await service.create('u2', 'password');
    expect((await service.listActive('u1', a.sessionId)).map((s) => [s.id, s.current])).toEqual([[b.sessionId, false], [a.sessionId, true]]);
    await expect(service.revokeOwn('u2', a.sessionId)).rejects.toThrow(/not found/);
    expect(await service.revokeAll('u1', 'password_reset', a.sessionId)).toBe(1);
    expect(await service.isActive(b.sessionId, 'u1')).toBe(false);
    await service.revokeOwn('u1', a.sessionId);
    expect(await service.isActive(a.sessionId, 'u1')).toBe(false);
  });

  it('ends the oldest sessions beyond twenty', async () => {
    const { service, rows } = setup();
    for (let i = 0; i < 21; i++) await service.create('u1', 'password');
    expect(rows.filter((r) => r.revokedReason === 'limit')).toHaveLength(1);
    expect(rows[0].revokedReason).toBe('limit');
  });

  it('prunes on start and survives a failed prune', async () => {
    const { service, prisma } = setup();
    prisma.session.deleteMany.mockRejectedValueOnce(new Error('db down'));
    await service.prune();
    service.onModuleInit();
    service.onModuleDestroy();
    expect(prisma.session.deleteMany).toHaveBeenCalled();
  });
});
