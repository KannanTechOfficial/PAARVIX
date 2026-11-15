/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * Server-side request forgery protection for connectors that call URLs people type in.
 * Every address a host name resolves to is checked, and the connection is made to the checked address
 * (the check runs inside the socket's own lookup), so a DNS answer cannot change between check and connect.
 * Redirects are followed by hand and checked again.
 */

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including cloud metadata at 169.254.169.254
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
] as const) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
  ['64:ff9b::', 96], // NAT64 can reach IPv4 private ranges
  ['2002::', 16], // 6to4 likewise
] as const) blocked.addSubnet(net, bits, 'ipv6');

/** Hosts or IP addresses an administrator allows even though they are private, from PAARVIX_REST_ALLOWED_HOSTS. */
export function allowedHosts(extraVar?: string): Set<string> {
  return new Set(
    [process.env.PAARVIX_REST_ALLOWED_HOSTS ?? '', extraVar ? process.env[extraVar] ?? '' : '']
      .join(',')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** True for loopback, private, link-local and other addresses that are not on the public internet. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, 'ipv4');
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return blocked.check(mapped[1], 'ipv4');
    return blocked.check(address, 'ipv6');
  }
  return true; // not an address at all: refuse
}

class BlockedAddress extends Error {}

/** A socket lookup that refuses private answers unless the host or the address is on the allow-list. */
function guardedLookup(host: string, extraVar?: string): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const list = addresses as LookupAddress[];
      const allow = allowedHosts(extraVar);
      const bad = list.find((a) => isPrivateAddress(a.address) && !allow.has(host) && !allow.has(a.address));
      if (bad || !list.length) return callback(new BlockedAddress('blocked'), '', 0);
      if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}

export interface SafeFetchOptions {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  maxBytes: number;
  timeoutMs: number;
  maxRedirects?: number;
  /** A second environment variable of allowed private hosts, added to PAARVIX_REST_ALLOWED_HOSTS. */
  allowHostsVar?: string;
  /** Stop after the status line and headers; the body is not read (website checks). */
  headersOnly?: boolean;
}

export interface SafeResponse {
  status: number;
  contentType: string;
  body: Buffer;
  /** https only: when the server's certificate expires, as the certificate states it. */
  certValidTo?: string;
}

function checkUrl(raw: string, extraVar?: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('Enter a full address starting with https:// or http://');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BadRequestException('Only http and https addresses are allowed');
  if (url.username || url.password) throw new BadRequestException('Put sign-in details in the authentication fields, not the address');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  // Literal addresses skip DNS, so they are checked here.
  if (isIP(host) && isPrivateAddress(host) && !allowedHosts(extraVar).has(host)) throw blockedError(extraVar);
  if (host === 'localhost' || host.endsWith('.localhost')) {
    if (!allowedHosts(extraVar).has(host)) throw blockedError(extraVar);
  }
  return url;
}

const blockedError = (extraVar?: string) =>
  new BadRequestException(`This address is on a private or local network, so Paarvix will not call it. An administrator can allow it with ${extraVar ?? 'PAARVIX_REST_ALLOWED_HOSTS'}.`);

function once(url: URL, opts: SafeFetchOptions): Promise<{ res: IncomingMessage; body: Buffer }> {
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method: opts.method,
        headers: { 'user-agent': 'Paarvix', accept: 'application/json', ...opts.headers },
        lookup: guardedLookup(host, opts.allowHostsVar),
        timeout: opts.timeoutMs,
      },
      (res) => {
        const sock = res.socket as unknown as { getPeerCertificate?: () => { valid_to?: string } };
        const cert = sock?.getPeerCertificate?.()?.valid_to;
        if (cert) (res as IncomingMessage & { certValidTo?: string }).certValidTo = cert;
        if (opts.headersOnly) {
          resolve({ res, body: Buffer.alloc(0) });
          res.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) {
            req.destroy();
            reject(new BadRequestException(`The response is larger than ${Math.round(opts.maxBytes / 1024 / 1024)} MB`));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
        res.on('error', () => reject(new BadRequestException('The connection was closed before the response finished')));
      },
    );
    const deadline = setTimeout(() => req.destroy(new Error('deadline')), opts.timeoutMs);
    req.on('close', () => clearTimeout(deadline));
    req.on('timeout', () => req.destroy(new Error('deadline')));
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e instanceof BlockedAddress) return reject(blockedError(opts.allowHostsVar));
      if (e.message === 'deadline') return reject(new BadRequestException(`The address did not answer within ${opts.timeoutMs / 1000} seconds`));
      if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') return reject(new BadRequestException('That host name could not be found'));
      if (e.code === 'ECONNREFUSED') return reject(new BadRequestException('Nothing is answering at that address'));
      if (/certificate|SSL|TLS/i.test(e.message)) return reject(new BadRequestException('The secure connection failed: the certificate is not trusted'));
      reject(new BadRequestException(`The request failed (${e.code ?? 'network error'})`));
    });
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

export async function safeFetch(raw: string, opts: SafeFetchOptions): Promise<SafeResponse> {
  let url = checkUrl(raw, opts.allowHostsVar);
  let method = opts.method;
  let body = opts.body;
  for (let hops = 0; ; hops++) {
    const { res, body: data } = await once(url, { ...opts, method, body });
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      if (hops >= (opts.maxRedirects ?? 3)) throw new BadRequestException('Too many redirects');
      const next = checkUrl(new URL(res.headers.location, url).toString(), opts.allowHostsVar);
      // Credentials are never sent to another host.
      if (next.host !== url.host) throw new BadRequestException('The address redirects to another site, which Paarvix does not follow. Use the final address.');
      url = next;
      if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    const certValidTo = (res as IncomingMessage & { certValidTo?: string }).certValidTo;
    return { status, contentType: String(res.headers['content-type'] ?? ''), body: data, ...(certValidTo && { certValidTo }) };
  }
}
