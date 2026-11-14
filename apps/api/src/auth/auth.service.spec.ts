/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';
import { LoginThrottleService } from './login-throttle.service';

jest.setTimeout(30_000);

const ACCESS = 'a'.repeat(48);
const REFRESH = 'r'.repeat(48);

async function setup(opts: { users?: number; totp?: boolean; active?: boolean } = {}) {
  const hash = await argon2.hash('correct-horse', { type: argon2.argon2id });
  const row = { id: 'u1', email: 'Asha@x.in', passwordHash: hash, isActive: opts.active ?? true, totpEnabled: !!opts.totp };
  const prisma: any = {
    user: {
      count: jest.fn(async () => opts.users ?? 1),
      findFirst: jest.fn(async ({ where }: any) => (where.email.equals.toLowerCase() === 'asha@x.in' ? row : null)),
      create: jest.fn(async ({ data }: any) => ({ id: 'u1', ...data })),
    },
  };
  const jwt = new JwtService({ secret: ACCESS, signOptions: { expiresIn: '15m' } });
  const config = { get: (k: string) => (k === 'JWT_REFRESH_SECRET' ? REFRESH : ACCESS) };
  let resolved: any = { id: 'u1', email: 'asha@x.in', isSuperAdmin: false, permissions: [], twoFactorEnabled: false };
  const roles = { resolve: jest.fn(async () => resolved), idFor: jest.fn(async () => 'r-super') };
  const sessions = { idleMs: 60_000, create: jest.fn(async () => ({ sessionId: 's1', tokenId: 't1' })), rotate: jest.fn(async () => 't2'), revoke: jest.fn() };
  const twoFactor = { challenge: jest.fn(() => 'chal'), readChallenge: jest.fn(() => ({ sub: 'u1', method: 'password' })), verifyCode: jest.fn(async () => 'recovery') };
  const throttle = new LoginThrottleService();
  const service = new AuthService(prisma, jwt, config as any, roles as any, throttle, sessions as any, twoFactor as any);
  return { service, jwt, sessions, roles, prisma, setResolved: (u: unknown) => (resolved = u) };
}

describe('AuthService', () => {
  it('signs in by email without case, with a session-bound token pair', async () => {
    const s = await setup();
    const r: any = await s.service.login({ email: ' ASHA@x.in ', password: 'correct-horse' }, '1.1.1.1', 'UA');
    expect(s.sessions.create).toHaveBeenCalledWith('u1', 'password', { ip: '1.1.1.1', userAgent: 'UA' });
    expect(s.jwt.verify(r.accessToken)).toMatchObject({ sub: 'u1', sid: 's1' });
    expect(s.jwt.verify(r.refreshToken, { secret: REFRESH })).toMatchObject({ sid: 's1', jti: 't1', typ: 'refresh' });
    expect(() => s.jwt.verify(r.refreshToken)).toThrow(); // a refresh token is not an access token
  });

  it('the same answer for a wrong password, a missing account and an inactive one; then a pause', async () => {
    const s = await setup();
    await expect(s.service.login({ email: 'asha@x.in', password: 'nope' }, 'ip')).rejects.toThrow('Invalid credentials');
    await expect(s.service.login({ email: 'ghost@x.in', password: 'nope' }, 'ip')).rejects.toThrow('Invalid credentials');
    const inactive = await setup({ active: false });
    await expect(inactive.service.login({ email: 'asha@x.in', password: 'correct-horse' }, 'ip')).rejects.toThrow('Invalid credentials');
    for (let i = 0; i < 4; i++) await s.service.login({ email: 'asha@x.in', password: 'nope' }, 'ip').catch(() => undefined);
    await expect(s.service.login({ email: 'asha@x.in', password: 'correct-horse' }, 'ip')).rejects.toThrow(/Too many/);
  });

  it('asks for a code when two-step is on, then signs in', async () => {
    const s = await setup({ totp: true });
    expect(await s.service.login({ email: 'asha@x.in', password: 'correct-horse' }, 'ip')).toEqual({ twoFactorRequired: true, challenge: 'chal' });
    expect(s.sessions.create).not.toHaveBeenCalled();
    expect(await s.service.completeTwoStep('chal', 'CODE')).toMatchObject({ usedRecoveryCode: true });
  });

  it('setup runs once', async () => {
    await expect((await setup({ users: 1 })).service.setup({ email: 'a@x.in', name: 'A', password: 'longenough' } as never)).rejects.toThrow(/already completed/);
    const s = await setup({ users: 0 });
    expect(await s.service.isSetupRequired()).toBe(true);
    await s.service.setup({ email: 'a@x.in', name: 'A', password: 'longenough' } as never);
    expect(s.prisma.user.create.mock.calls[0][0].data).toMatchObject({ roleId: 'r-super', language: 'en' });
  });

  it('refresh rotates within the session; bad, old-style and access tokens are refused', async () => {
    const s = await setup();
    const { refreshToken, accessToken } = (await s.service.issue('u1', 'password')) as any;
    const next: any = await s.service.refresh(refreshToken);
    expect(s.sessions.rotate).toHaveBeenCalledWith('s1', 'u1', 't1', {});
    expect(s.jwt.verify(next.refreshToken, { secret: REFRESH }).jti).toBe('t2');
    await expect(s.service.refresh(accessToken)).rejects.toThrow(/sign in again/);
    await expect(s.service.refresh(undefined)).rejects.toThrow(/sign in again/);
    const legacy = s.jwt.sign({ sub: 'u1', typ: 'refresh' }, { secret: REFRESH });
    await expect(s.service.refresh(legacy)).rejects.toThrow(/sign in again/);
  });

  it('refresh for a removed user ends the session; logout ends it even with an expired token', async () => {
    const s = await setup();
    const { refreshToken } = (await s.service.issue('u1', 'password')) as any;
    s.setResolved(null);
    await expect(s.service.refresh(refreshToken)).rejects.toThrow(/sign in again/);
    expect(s.sessions.revoke).toHaveBeenCalledWith('s1', 'deactivated');
    const expired = s.jwt.sign({ sub: 'u1', sid: 's9', jti: 'x', typ: 'refresh' }, { secret: REFRESH, expiresIn: -10 });
    await s.service.logout(expired);
    expect(s.sessions.revoke).toHaveBeenCalledWith('s9', 'signed_out');
    const forged = new JwtService({}).sign({ sub: 'u1', sid: 's8', typ: 'refresh' }, { secret: 'x'.repeat(48) });
    await s.service.logout(forged);
    expect(s.sessions.revoke).not.toHaveBeenCalledWith('s8', expect.anything());
    await expect(s.service.issue('u1', 'password')).rejects.toThrow('Invalid credentials');
    await expect(s.service.me('u1')).rejects.toThrow();
  });
});
