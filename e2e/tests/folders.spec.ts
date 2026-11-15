/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { test, expect } from './helpers';

// Folders, tags and stars: file the sample dashboard, find it by tag, star it, then tidy up.
test('folders, tags and stars organise the dashboard list', async ({ page }) => {
  await page.goto('/dashboards');
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Folder name').fill('E2E Exams');
  await page.getByRole('button', { name: 'Save' }).click();
  const tree = page.getByRole('navigation', { name: 'Folders' });
  await expect(tree.getByRole('button', { name: /E2E Exams/ })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('This folder has no dashboards yet.')).toBeVisible();

  await tree.getByRole('button', { name: /All dashboards/ }).click();
  const card = page.locator('li.card').filter({ has: page.getByRole('link', { name: /Sample College/ }) }).first();
  await card.getByRole('button', { name: 'Folder and tags' }).click();
  await card.getByLabel('Folder').selectOption({ label: 'E2E Exams' });
  await card.getByLabel('Tags').fill('E2E-results, #Exams');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('button', { name: 'e2e-results' })).toBeVisible();

  await page.getByRole('group', { name: 'Filter by tag' }).getByRole('button', { name: /e2e-results/ }).click();
  await expect(page).toHaveURL(/tag=e2e-results/);
  await expect(page.locator('li.card')).toHaveCount(1);

  const star = card.getByRole('button', { name: /^Star / });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await tree.getByRole('button', { name: /Starred/ }).click();
  await expect(page.locator('li.card').filter({ hasText: 'Sample College' })).toHaveCount(1);
  await page.locator('li.card').getByRole('button', { name: /^Star / }).first().click();

  // A folder with a dashboard in it is only deleted once its contents have somewhere to go.
  await tree.getByRole('button', { name: /E2E Exams/ }).click();
  await page.getByRole('button', { name: 'Delete folder' }).first().click();
  await expect(page.getByLabel('Move its dashboards and folders to')).toHaveValue('root');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete folder' }).click();
  await expect(tree.getByRole('button', { name: /E2E Exams/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Sample College/ }).first()).toBeVisible();
});
