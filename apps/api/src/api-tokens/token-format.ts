/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { createHash, randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { API_TOKEN_CHECK_LENGTH, API_TOKEN_PATTERN, API_TOKEN_PREFIX, API_TOKEN_RANDOM_LENGTH, API_TOKEN_SHOWN_CHARS } from '@paarvix/shared';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Uniform base-62 characters from the system's secure random source (bytes 248-255 are skipped to avoid bias). */
function randomBase62(length: number): string {
  let out = '';
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      if (b < 248) out += ALPHABET[b % 62];
      if (out.length === length) break;
    }
  }
  return out;
}

function base62(n: number, width: number): string {
  let out = '';
  for (let i = 0; i < width; i++) {
    out = ALPHABET[n % 62] + out;
    n = Math.floor(n / 62);
  }
  return out;
}

function checkOf(random: string): string {
  return base62(crc32(random), API_TOKEN_CHECK_LENGTH);
}

/** A new token: "pvx_" + 40 random characters + 6 check characters. */
export function generateToken(): string {
  const random = randomBase62(API_TOKEN_RANDOM_LENGTH);
  return `${API_TOKEN_PREFIX}${random}${checkOf(random)}`;
}

/** True when the text has the shape of a Paarvix token and its check characters match. Cheap; no database. */
export function isWellFormedToken(value: string): boolean {
  if (!API_TOKEN_PATTERN.test(value)) return false;
  const body = value.slice(API_TOKEN_PREFIX.length);
  const random = body.slice(0, API_TOKEN_RANDOM_LENGTH);
  return checkOf(random) === body.slice(API_TOKEN_RANDOM_LENGTH);
}

/**
 * What is stored. The token has about 238 bits of randomness, so a fast hash is safe here:
 * guessing is hopeless and a slow password hash would cost every API request.
 */
export function hashToken(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** The part kept in plain text, e.g. "pvx_Ab3dE6". */
export function shownPart(value: string): string {
  return value.slice(0, API_TOKEN_SHOWN_CHARS);
}

/** The token from an Authorization header, when it carries a Paarvix token rather than a sign-in token. */
export function bearerApiToken(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer\s+(pvx_\S*)$/i.exec(header.trim());
  return m ? m[1] : null;
}
