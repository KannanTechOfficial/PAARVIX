/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ADMIN, apiAs, test, expect, loadState } from './helpers';

// Playlists: make one with the sample dashboard, play it full screen, use the keys, then delete it.
test('a playlist plays its dashboards full screen with keyboard controls', async ({ page, baseURL }) => {
  const { dashboardId } = loadState();
  const api = await apiAs(baseURL!, ADMIN.email, ADMIN.password);
  const sampleTitle = ((await (await api.get(`/api/dashboards/${dashboardId}`)).json()) as { title: string }).title;
  await page.goto('/playlists');
  await page.getByRole('button', { name: 'New playlist' }).first().click();
  const editor = page.getByRole('form', { name: 'Playlist editor' });
  await editor.getByLabel('Name').fill('E2E Lobby');
  await editor.getByLabel('Time on each dashboard').selectOption({ label: '15 s' });
  await editor.getByLabel('Which').selectOption({ label: sampleTitle });
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(editor.locator('li.item')).toHaveCount(1);
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Playlist saved')).toBeVisible();

  const card = page.locator('li.card').filter({ hasText: 'E2E Lobby' });
  await expect(card).toContainText('1 items · 15 s each');
  await card.getByRole('link', { name: 'Play E2E Lobby' }).click();
  await expect(page).toHaveURL(/\/play\//);
  await expect(page.getByRole('heading', { level: 1, name: sampleTitle })).toBeVisible();
  await expect(page.getByText('1 of 1')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toHaveCount(0); // no app menu while playing

  await page.keyboard.press('Space');
  await expect(page.getByText('Paused. Press Space to resume.')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByText('Paused. Press Space to resume.')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/playlists$/);

  // The server checks the playlist on every request: an unknown one is refused.
  expect((await api.get('/api/playlists/does-not-exist/play')).status()).toBe(404);
  await api.dispose();

  page.once('dialog', (d) => d.accept());
  await card.getByRole('button', { name: 'Delete E2E Lobby' }).click();
  await expect(card).toHaveCount(0);
});

test('kiosk mode hides the menu on a single dashboard and Esc brings it back', async ({ page }) => {
  const { dashboardId } = loadState();
  await page.goto(`/d/${dashboardId}?kiosk=1`);
  await expect(page.locator('pvx-dashboard-canvas')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/kiosk=1/);
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
});
