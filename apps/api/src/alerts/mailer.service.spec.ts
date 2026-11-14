/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

const sendMail = jest.fn();
const createTransport = jest.fn((_opts: unknown) => ({ sendMail, close: jest.fn() }));
jest.mock('nodemailer', () => ({ createTransport: (o: unknown) => createTransport(o) }));

import { MailerService } from './mailer.service';

process.env.PAARVIX_ENCRYPTION_KEY = 'test-key-for-unit-tests-only-0123456789';

function setup() {
  const rows = new Map<string, any>();
  const prisma = {
    setting: {
      findUnique: jest.fn(async ({ where }: any) => (rows.has(where.key) ? { value: rows.get(where.key) } : null)),
      upsert: jest.fn(async ({ where, create }: any) => rows.set(where.key, create.value)),
    },
  };
  return { service: new MailerService(prisma as any), rows };
}
const mail = { to: ['a@x.in'], subject: 'S', text: 't', html: '<p>t</p>' };

describe('MailerService', () => {
  afterEach(() => {
    delete process.env.SMTP_HOST;
    jest.clearAllMocks();
  });

  it('is not set up by default, then falls back to SMTP_* variables', async () => {
    const s = setup();
    expect((await s.service.get()).source).toBe('none');
    await expect(s.service.send(mail)).rejects.toThrow(/not set up/);
    Object.assign(process.env, { SMTP_HOST: 'smtp.x.in', SMTP_PORT: '465', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'alerts@x.in' });
    expect(await s.service.get()).toMatchObject({ source: 'env', secure: true, hasPassword: true });
  });

  it('stores the password encrypted, never returns it, keeps or clears it', async () => {
    const s = setup();
    const pub = await s.service.save({ host: 'smtp.x.in', port: 587, user: 'u', from: 'Paarvix <alerts@x.in>', password: 'hunter22' });
    expect(pub).toEqual({ host: 'smtp.x.in', port: 587, secure: false, user: 'u', from: 'Paarvix <alerts@x.in>', hasPassword: true, source: 'settings' });
    expect(JSON.stringify(s.rows.get('smtp'))).not.toContain('hunter22');
    expect((await s.service.save({ host: 'smtp.x.in', port: 587, from: 'alerts@x.in' })).hasPassword).toBe(true);
    expect((await s.service.save({ host: 'smtp.x.in', port: 587, from: 'alerts@x.in', clearPassword: true })).hasPassword).toBe(false);
  });

  it.each([
    [{ host: 'bad host!' }, /host/],
    [{ port: 70000 }, /Port/],
    [{ from: 'nobody' }, /sent from/],
    [{ user: 'u\r\nBcc: x@y.in' }, /Line breaks/],
  ])('refuses %p', async (over, msg) => {
    await expect(setup().service.save({ host: 'smtp.x.in', port: 587, from: 'a@x.in', ...over })).rejects.toThrow(msg);
  });

  it('sends with TLS required on 587 and maps server errors to plain messages', async () => {
    const s = setup();
    await s.service.save({ host: 'smtp.x.in', port: 587, user: 'u', from: 'alerts@x.in', password: 'pw' });
    await s.service.send(mail);
    expect(createTransport.mock.calls[0][0]).toMatchObject({ requireTLS: true, auth: { user: 'u', pass: 'pw' } });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: 'alerts@x.in', to: ['a@x.in'] }));
    for (const [err, msg] of [[{ code: 'EAUTH' }, /user name or password/], [{ code: 'ETIMEDOUT' }, /Could not reach/], [{ responseCode: 550 }, /\(550\)/]] as const) {
      sendMail.mockRejectedValueOnce(err);
      await expect(s.service.send(mail)).rejects.toThrow(msg);
    }
  });
});
