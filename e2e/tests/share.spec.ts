/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { test, expect, openSample } from './helpers';

// Flow 3: a password-protected link opens without signing in, and stops working once revoked.
test('share link with a password; revoking it kills the link', async ({ page, browser }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const share = page.getByRole('region', { name: 'Share' });
  await share.getByLabel('Name').fill('Notice board');
  await share.getByLabel('Password').fill('board-secret');
  await share.getByRole('button', { name: 'Make link' }).click();
  await expect(share.getByText('Link ready')).toBeVisible();
  const link = await share.getByRole('textbox', { name: /^Link/ }).inputValue();
  expect(link).toMatch(/\/s\/[^/]+$/);

  // A stranger: a fresh browser with no session.
  const stranger = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const guest = await stranger.newPage();
  await guest.goto(link);
  await expect(guest.getByRole('heading', { name: 'This dashboard needs a password' })).toBeVisible();
  await guest.getByLabel('Password').fill('not-the-password');
  await guest.getByRole('button', { name: 'Open' }).click();
  await expect(guest.getByRole('alert')).toBeVisible();
  await guest.getByLabel('Password').fill('board-secret');
  await guest.getByRole('button', { name: 'Open' }).click();
  await expect(guest.getByRole('heading', { name: 'Sample College' })).toBeVisible();
  await expect(guest.getByText('Students', { exact: true }).first()).toBeVisible();
  await expect(guest.getByText('Read-only view, shared from Paarvix.')).toBeVisible();

  page.once('dialog', (d) => d.accept());
  await share.getByRole('listitem').filter({ hasText: 'Notice board' }).getByRole('button', { name: 'Revoke' }).click();
  await expect(share.getByRole('listitem').filter({ hasText: 'Notice board' }).getByText('Revoked')).toBeVisible();

  const later = await stranger.newPage();
  await later.goto(link);
  await expect(later.getByRole('alert')).toBeVisible();
  await expect(later.getByRole('heading', { name: 'Sample College' })).toHaveCount(0);
  await stranger.close();
});
