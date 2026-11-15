/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { test, expect } from '@playwright/test';
import { ADMIN, saveState } from './helpers';

// Flow 1: a fresh install. Runs first; every other test signs in as this admin and uses this sample.
test('first run: create the admin, try the sample College dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole('heading', { name: 'Welcome to Paarvix' })).toBeVisible();

  await page.getByLabel('Full Name').fill(ADMIN.name);
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Create Admin Account' }).click();

  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole('heading', { name: 'Your first dashboard in two minutes' })).toBeVisible();
  await page.getByRole('button', { name: /Try the sample College dashboard/ }).click();

  await expect(page).toHaveURL(/\/d\/[^/?]+/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Headline numbers, charts and the dues table all render.
  for (const title of ['Students', 'Pass rate', 'Attendance', 'Fees collected']) {
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Average marks by department' })).toBeVisible();
  await expect(page.getByRole('img').filter({ has: page.locator('canvas') }).first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);

  const dashboardId = new URL(page.url()).pathname.split('/')[2];
  saveState({ dashboardId });
});
