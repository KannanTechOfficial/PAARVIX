/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { generateKeyPairSync, sign } from 'node:crypto';
import { LicenseService } from './license.service';
import { verifyLicense } from './verify-license';
import { LoginThrottleService } from '../auth/login-throttle.service';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const DAY = 86_400_000;

function key(payload: object, signer = privateKey): string {
  const body = `PVX1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${body}.${sign(null, Buffer.from(body), signer).toString('base64url')}`;
}
const payload = (over: object = {}) => ({
  id: 'L1', customer: 'College', edition: 'pro', issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 100 * DAY).toISOString(), ...over,
});

describe('verifyLicense', () => {
  it('accepts a signed key and drops unknown features', () => {
    const r = verifyLicense(key(payload({ features: ['auth.saml', 'teleport'] })), publicKey);
    expect(r).toMatchObject({ ok: true, payload: { edition: 'pro', features: ['auth.saml'] } });
  });
  it.each([
    ['empty', ''],
    ['wrong prefix', 'ABC.x.y'],
    ['incomplete', 'PVX1.'],
    ['foreign signer', key(payload(), other.privateKey)],
    ['tampered', key(payload()).replace(/^PVX1\.(.)/, (_m, c) => `PVX1.${c === 'A' ? 'B' : 'A'}`)],
    ['community edition', key(payload({ edition: 'community' }))],
    ['bad dates', key(payload({ expiresAt: 'never' }))],
    ['not JSON', (() => { const b = `PVX1.${Buffer.from('nope').toString('base64url')}`; return `${b}.${sign(null, Buffer.from(b), privateKey).toString('base64url')}`; })()],
    ['too long', `PVX1.${'a'.repeat(9000)}.x`],
  ])('refuses %s', (_n, k) => expect(verifyLicense(k, publicKey).ok).toBe(false));
});

describe('LicenseService', () => {
  const make = async (stored?: string) => {
    const settings = new Map<string, unknown>();
    if (stored) settings.set('license', { key: stored });
    const prisma = {
      setting: {
        findUnique: jest.fn(async ({ where }: any) => (settings.has(where.key) ? { value: settings.get(where.key) } : null)),
        upsert: jest.fn(async ({ where, create }: any) => settings.set(where.key, create.value)),
        deleteMany: jest.fn(async ({ where }: any) => settings.delete(where.key)),
      },
    };
    const s = new LicenseService(prisma as any);
    (s as any).publicKey = publicKey;
    await s.onModuleInit();
    return { s, settings };
  };
  afterEach(() => delete process.env.PAARVIX_LICENSE);

  it('is Community without a licence; Community features still work', async () => {
    const { s, settings } = await make();
    expect(s.status()).toMatchObject({ state: 'community', edition: 'community' });
    expect(s.allows('rows.rules')).toBe(true);
    expect(s.allows('audit.log')).toBe(false);
    expect(typeof (settings.get('instance_id') as { id: string }).id).toBe('string');
  });

  it('activates, then moves through grace to expired by date alone', async () => {
    const { s } = await make();
    const p = payload({ features: ['auth.saml'] });
    await s.activate(key(p));
    expect(s.edition()).toBe('pro');
    expect(s.allows('audit.log')).toBe(true);
    expect(s.allows('auth.saml')).toBe(true);
    const exp = Date.parse(p.expiresAt);
    expect(s.status(exp + DAY)).toMatchObject({ state: 'grace', edition: 'pro' });
    expect(s.status(exp + 31 * DAY)).toMatchObject({ state: 'expired', edition: 'community' });
    await s.remove();
    expect(s.status().state).toBe('community');
  });

  it('refuses bad, expired and other-server keys; a bad stored key is invalid, not fatal', async () => {
    const { s } = await make();
    await expect(s.activate('junk')).rejects.toThrow(/not a Paarvix licence/);
    await expect(s.activate(key(payload({ expiresAt: new Date(Date.now() - 40 * DAY).toISOString() })))).rejects.toThrow(/expired/);
    await expect(s.activate(key(payload({ instanceId: 'elsewhere' })))).rejects.toThrow(/another server/);
    const bad = await make('PVX1.x.y');
    expect(bad.s.status()).toMatchObject({ state: 'invalid', edition: 'community' });
  });

  it('a licence from the environment wins and cannot be changed from the screen', async () => {
    process.env.PAARVIX_LICENSE = key(payload({ edition: 'enterprise' }));
    const { s } = await make();
    expect(s.status()).toMatchObject({ state: 'active', edition: 'enterprise', fromEnvironment: true });
    await expect(s.activate('x')).rejects.toThrow(/PAARVIX_LICENSE/);
    await expect(s.remove()).rejects.toThrow(/PAARVIX_LICENSE/);
  });
});

describe('LoginThrottleService', () => {
  it('pauses one account from one address after five failures, without locking others out', () => {
    const t = new LoginThrottleService();
    for (let i = 0; i < 5; i++) t.recordFailure('A@x.in', '1.1.1.1');
    expect(() => t.assertAllowed('a@x.in ', '1.1.1.1')).toThrow(/Too many wrong passwords/);
    expect(() => t.assertAllowed('a@x.in', '2.2.2.2')).not.toThrow();
    expect(() => t.assertAllowed('b@x.in', '1.1.1.1')).not.toThrow();
  });
  it('a success clears the account count; an address is paused after thirty failures', () => {
    const t = new LoginThrottleService();
    for (let i = 0; i < 4; i++) t.recordFailure('a@x.in', 'ip');
    t.recordSuccess('a@x.in', 'ip');
    t.recordFailure('a@x.in', 'ip');
    expect(() => t.assertAllowed('a@x.in', 'ip')).not.toThrow();
    for (let i = 0; i < 30; i++) t.recordFailure(`u${i}@x.in`, 'spray');
    expect(() => t.assertAllowed('new@x.in', 'spray')).toThrow(/Too many/);
  });
});
