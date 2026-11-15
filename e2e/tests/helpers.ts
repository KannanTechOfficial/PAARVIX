/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { test as base, expect, request, type APIRequestContext, type Page } from '@playwright/test';

export { expect };

/** The first account, made by the setup test. Throwaway values for a throwaway database. */
export const ADMIN = { name: 'Test Admin', email: 'admin@e2e.test', password: 'e2e-admin-password-1' };

const STATE = '.auth/state.json';

/** Ids the setup test leaves behind for the other tests. */
export interface SharedState { dashboardId: string }

export function saveState(s: SharedState) {
  mkdirSync('.auth', { recursive: true });
  writeFileSync(STATE, JSON.stringify(s));
}

export function loadState(): SharedState {
  return JSON.parse(readFileSync(STATE, 'utf8')) as SharedState;
}

/** Opens the sample dashboard and waits until its headline numbers are filled in. */
export async function openSample(page: Page, query = '') {
  await page.goto(`/d/${loadState().dashboardId}${query}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Students', { exact: true }).first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

/** A signed-in API client, for arranging data a test is not about (users, rules). */
export async function apiAs(baseURL: string, email: string, password: string): Promise<APIRequestContext> {
  const anon = await request.newContext({ baseURL });
  const res = await anon.post('/api/auth/login', { data: { email, password } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const { accessToken } = (await res.json()) as { accessToken: string };
  await anon.dispose();
  return request.newContext({ baseURL, extraHTTPHeaders: { authorization: `Bearer ${accessToken}` } });
}

/** Signs in through the login page. */
export async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
}

// ---- A tiny TOTP (RFC 6238: SHA-1, 30 seconds, 6 digits), enough to act as an authenticator app ----

function base32(secret: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/[\s=-]/g, '').toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v < 0) throw new Error(`Not base32: ${ch}`);
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totp(secret: string, at = Date.now()): string {
  const counter = Math.floor(at / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', base32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

/**
 * Every test starts signed in as the admin, with its own fresh session. (A saved session cannot be shared:
 * refresh tokens rotate, so a second browser reusing one would be treated as a stolen token.)
 * `test.use({ signedIn: false })` starts signed out instead.
 */
export const test = base.extend<{ signedIn: boolean; autoSignIn: void }>({
  signedIn: [true, { option: true }],
  autoSignIn: [
    async ({ context, signedIn }, use) => {
      if (signedIn) {
        const res = await context.request.post('/api/auth/login', { data: { email: ADMIN.email, password: ADMIN.password } });
        expect(res.ok(), await res.text()).toBeTruthy();
      }
      await use();
    },
    { auto: true },
  ],
});
