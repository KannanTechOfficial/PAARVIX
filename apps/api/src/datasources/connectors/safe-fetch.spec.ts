/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const fakeDns: Record<string, { address: string; family: number }[]> = {};
jest.mock('node:dns', () => {
  const real = jest.requireActual('node:dns');
  return {
    ...real,
    lookup: (host: string, opts: unknown, cb: (e: unknown, a?: unknown) => void) => {
      if (fakeDns[host]) return cb(null, fakeDns[host]);
      if (host.endsWith('.invalid')) return cb(Object.assign(new Error('nf'), { code: 'ENOTFOUND' }));
      return real.lookup(host, opts, cb);
    },
  };
});

import { allowedHosts, isPrivateAddress, safeFetch } from './safe-fetch';

const opts = { method: 'GET' as const, headers: {}, maxBytes: 1024, timeoutMs: 2000 };

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::1',
    'not-an-ip', 'example.com',
  ])('%s is private', (a) => expect(isPrivateAddress(a)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s is public', (a) => expect(isPrivateAddress(a)).toBe(false));
});

describe('safeFetch address checks', () => {
  afterEach(() => delete process.env.PAARVIX_REST_ALLOWED_HOSTS);

  it.each([
    'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'http://localhost/', 'http://api.localhost/',
    'http://[::ffff:127.0.0.1]/', 'http://0x7f000001/', 'http://2130706433/', 'http://10.0.0.1:8080/',
  ])('refuses %s', async (url) => {
    await expect(safeFetch(url, opts)).rejects.toThrow(/private or local network/);
  });

  it.each(['ftp://example.com/', 'file:///etc/passwd', 'gopher://x/', 'not a url'])('refuses scheme or junk %s', async (url) => {
    await expect(safeFetch(url, opts)).rejects.toThrow(/http/);
  });

  it('refuses credentials in the address', async () => {
    await expect(safeFetch('https://u:p@example.com/', opts)).rejects.toThrow(/sign-in details/);
  });

  it('refuses a host name whose DNS answer is private (rebinding)', async () => {
    fakeDns['rebind.test'] = [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }];
    await expect(safeFetch('http://rebind.test/', opts)).rejects.toThrow(/private or local network/);
    fakeDns['meta.test'] = [{ address: '::ffff:169.254.169.254', family: 6 }];
    await expect(safeFetch('http://meta.test/', opts)).rejects.toThrow(/private or local network/);
  });

  it('reports unknown hosts', async () => {
    await expect(safeFetch('http://nothing.invalid/', opts)).rejects.toThrow(/could not be found/);
  });

  it('allowedHosts reads the environment', () => {
    process.env.PAARVIX_REST_ALLOWED_HOSTS = ' Intranet.Local , 10.0.0.5,,';
    expect([...allowedHosts()]).toEqual(['intranet.local', '10.0.0.5']);
  });
});

describe('safeFetch against an allowed local server', () => {
  let server: Server;
  let base: string;
  const seen: { method?: string; body: string; url?: string }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', (): void => {
        seen.push({ method: req.method, body, url: req.url });
        const port = (server.address() as AddressInfo).port;
        if (req.url === '/big') { res.end('x'.repeat(5000)); return; }
        if (req.url === '/hop') { res.writeHead(302, { location: '/ok' }).end(); return; }
        if (req.url === '/see-other') { res.writeHead(303, { location: '/ok' }).end(); return; }
        if (req.url === '/loop') { res.writeHead(302, { location: '/loop' }).end(); return; }
        if (req.url === '/away') { res.writeHead(302, { location: `http://localhost:${port}/ok` }).end(); return; }
        if (req.url === '/meta') { res.writeHead(302, { location: 'http://169.254.169.254/' }).end(); return; }
        if (req.url === '/slow') { setTimeout(() => res.end('late'), 1500); return; }
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(() => {
    process.env.PAARVIX_REST_ALLOWED_HOSTS = '127.0.0.1';
    seen.length = 0;
  });
  afterAll(() => {
    delete process.env.PAARVIX_REST_ALLOWED_HOSTS;
    server.close();
  });

  it('fetches', async () => {
    const r = await safeFetch(`${base}/ok`, opts);
    expect(r.status).toBe(200);
    expect(r.contentType).toContain('json');
    expect(JSON.parse(r.body.toString())).toEqual({ ok: true });
  });

  it('stops at the size limit', async () => {
    await expect(safeFetch(`${base}/big`, opts)).rejects.toThrow(/larger than/);
  });

  it('follows same-host redirects; POST becomes GET on 302 and 303', async () => {
    expect((await safeFetch(`${base}/hop`, { ...opts, method: 'POST', body: 'x' })).status).toBe(200);
    expect(seen.map((s) => s.method)).toEqual(['POST', 'GET']);
    expect(seen[1].body).toBe('');
    expect((await safeFetch(`${base}/see-other`, opts)).status).toBe(200);
  });

  it('refuses redirect loops, other hosts and private targets', async () => {
    await expect(safeFetch(`${base}/loop`, opts)).rejects.toThrow(/Too many redirects/);
    process.env.PAARVIX_REST_ALLOWED_HOSTS = '127.0.0.1,localhost';
    await expect(safeFetch(`${base}/away`, opts)).rejects.toThrow(/another site/);
    await expect(safeFetch(`${base}/meta`, opts)).rejects.toThrow(/private or local network/);
  });

  it('times out', async () => {
    await expect(safeFetch(`${base}/slow`, { ...opts, timeoutMs: 200 })).rejects.toThrow(/did not answer/);
  });

  it('reports refused connections', async () => {
    const s = createServer();
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
    const port = (s.address() as AddressInfo).port;
    await new Promise((r) => s.close(r));
    await expect(safeFetch(`http://127.0.0.1:${port}/`, opts)).rejects.toThrow(/Nothing is answering/);
  });
});
