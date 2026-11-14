/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { generate } from 'otplib';
import type { AuthUser } from '../access/auth-user';
import { decryptSecret, encryptSecret } from '../datasources/secret.util';
import { TwoFactorService } from './two-factor.service';

jest.setTimeout(30_000);
process.env.PAARVIX_ENCRYPTION_KEY = 'test-key-for-unit-tests-only-0123456789';

const me = { id: 'u1', email: 'a@x.in', isSuperAdmin: false } as AuthUser;

function setup() {
  const row: any = { id: 'u1', email: 'a@x.in', totpEnabled: false, totpSecret: null, totpLastStep: null, totpEnabledAt: null, passwordHash: '', assignedRole: { key: 'editor' } };
  let codes: { id: string; codeHash: string; usedAt: Date | null }[] = [];
  const prisma: any = {
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    user: {
      findUnique: jest.fn(async ({ where }: any) => (where.id === 'u1' ? { ...row } : null)),
      update: jest.fn(async ({ data }: any) => Object.assign(row, data)),
      updateMany: jest.fn(async ({ data }: any) => {
        if (row.totpLastStep !== null && row.totpLastStep >= data.totpLastStep) return { count: 0 };
        row.totpLastStep = data.totpLastStep;
        return { count: 1 };
      }),
    },
    recoveryCode: {
      deleteMany: jest.fn(async () => (codes = [])),
      createMany: jest.fn(async ({ data }: any) => (codes = data.map((d: any, i: number) => ({ id: `c${i}`, codeHash: d.codeHash, usedAt: null })))),
      findMany: jest.fn(async () => codes.filter((c) => !c.usedAt)),
      count: jest.fn(async () => codes.filter((c) => !c.usedAt).length),
      updateMany: jest.fn(async ({ where }: any) => {
        const c = codes.find((x) => x.id === where.id && !x.usedAt);
        if (c) c.usedAt = new Date();
        return { count: c ? 1 : 0 };
      }),
    },
  };
  const config = { get: () => 'j'.repeat(48) };
  const service = new TwoFactorService(prisma, new JwtService({}), config as any);
  return { service, row, prisma };
}

async function enrol(s: ReturnType<typeof setup>) {
  const start = await s.service.startEnrolment(me);
  expect(start.qr).toMatch(/^data:image\/png;base64,/);
  const secret = decryptSecret(s.row.totpSecret);
  expect(start.secret.replace(/ /g, '')).toBe(secret);
  const { recoveryCodes } = await s.service.confirmEnrolment(me, await generate({ secret }));
  return { secret, recoveryCodes };
}

describe('TwoFactorService', () => {
  it('enrols with a current code and returns ten readable recovery codes', async () => {
    const s = setup();
    const { recoveryCodes } = await enrol(s);
    expect(s.row.totpEnabled).toBe(true);
    expect(recoveryCodes).toHaveLength(10);
    for (const c of recoveryCodes) expect(c).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
    expect(await s.service.status('u1')).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
    await expect(s.service.startEnrolment(me)).rejects.toThrow(/already on/);
  });

  it('refuses a wrong code during enrolment', async () => {
    const s = setup();
    await s.service.startEnrolment(me);
    await expect(s.service.confirmEnrolment(me, '000000x')).rejects.toThrow(/not right/);
    expect(s.row.totpEnabled).toBe(false);
  });

  it('accepts a fresh code once and refuses its replay', async () => {
    const s = setup();
    const { secret } = await enrol(s);
    s.row.totpLastStep -= 1;
    const code = await generate({ secret });
    await expect(s.service.verifyCode('u1', code.slice(0, 3) + ' ' + code.slice(3))).resolves.toBe('app');
    await expect(s.service.verifyCode('u1', code)).rejects.toThrow(/not right/);
  });

  it('a recovery code works once, in any case and spacing', async () => {
    const s = setup();
    const { recoveryCodes } = await enrol(s);
    await expect(s.service.verifyCode('u1', recoveryCodes[3].toLowerCase().replace('-', ' '))).resolves.toBe('recovery');
    await expect(s.service.verifyCode('u1', recoveryCodes[3])).rejects.toThrow(/not right/);
    expect((await s.service.status('u1')).recoveryCodesLeft).toBe(9);
  });

  it('pauses after five wrong codes, even for the right one', async () => {
    const s = setup();
    const { secret } = await enrol(s);
    for (let i = 0; i < 5; i++) await expect(s.service.verifyCode('u1', '123456')).rejects.toThrow(/not right/);
    s.row.totpLastStep -= 1;
    await expect(s.service.verifyCode('u1', await generate({ secret }))).rejects.toThrow(/Too many wrong codes/);
  });

  it('refuses when two-step is off', async () => {
    const s = setup();
    await expect(s.service.verifyCode('u1', '123456')).rejects.toThrow(/not on/);
    await expect(s.service.disable(me, 'x', 'y')).rejects.toThrow(/not on/);
    await expect(s.service.confirmEnrolment(me, '123456')).rejects.toThrow(/Start the setup/);
  });

  it('disable needs the password and a code; regenerate replaces codes', async () => {
    const s = setup();
    const { secret, recoveryCodes } = await enrol(s);
    s.row.passwordHash = await argon2.hash('pw-123456');
    await expect(s.service.disable(me, 'wrong', '123456')).rejects.toThrow(/password is not right/);
    s.row.totpLastStep -= 1;
    const fresh = await s.service.regenerateRecoveryCodes(me, await generate({ secret }));
    expect(fresh.recoveryCodes).not.toEqual(recoveryCodes);
    await expect(s.service.verifyCode('u1', recoveryCodes[0])).rejects.toThrow(/not right/);
    await expect(s.service.disable(me, 'pw-123456', fresh.recoveryCodes[0])).resolves.toEqual({ enabled: false });
    expect(s.row).toMatchObject({ totpEnabled: false, totpSecret: null });
  });

  it('challenge tokens round-trip and cannot be forged', () => {
    const s = setup();
    const t = s.service.challenge('u1', 'password' as never);
    expect(s.service.readChallenge(t)).toMatchObject({ sub: 'u1', typ: 'mfa' });
    const other = new JwtService({}).sign({ sub: 'u1', typ: 'mfa' }, { secret: 'j'.repeat(48) });
    expect(() => s.service.readChallenge(other)).toThrow(/took too long/);
    expect(() => s.service.readChallenge(undefined)).toThrow(/took too long/);
  });

  it('admin reset: only a Super Admin can reset a Super Admin', async () => {
    const s = setup();
    await enrol(s);
    s.row.assignedRole = { key: 'super_admin' };
    await expect(s.service.adminReset('u1', me)).rejects.toThrow(/Only a Super Admin/);
    await expect(s.service.adminReset('u1', { ...me, isSuperAdmin: true })).resolves.toEqual({ reset: 'u1' });
    await expect(s.service.adminReset('nobody', me)).rejects.toThrow(/not found/);
    expect(await s.service.isEnabled('u1')).toBe(false);
  });

  it('secrets are stored encrypted', () => {
    const enc = encryptSecret('ABC');
    expect(enc).not.toContain('ABC');
    expect(decryptSecret(enc)).toBe('ABC');
  });
});
