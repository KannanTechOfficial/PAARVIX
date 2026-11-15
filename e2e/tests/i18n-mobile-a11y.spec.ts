/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import AxeBuilder from '@axe-core/playwright';
import { type Page } from '@playwright/test';
import { test, expect, loadState, openSample } from './helpers';

/** Fails on serious or critical accessibility problems (WCAG 2.x A and AA rules). */
async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const report = bad.map((v) => `${v.impact} ${v.id}: ${v.help}\n  ${v.nodes.slice(0, 5).map((n) => n.target.join(' ')).join('\n  ')}`).join('\n');
  expect(bad, report).toEqual([]);
}

// Flow 9a: switching the language to Tamil.
test('language switch to Tamil shows Tamil text', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').fill('Tamil');
  await palette.getByRole('option', { name: 'Language: Tamil' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
  await expect(page.getByRole('button', { name: 'வடிகட்டிகள்' }).or(page.getByText(/[஀-௿]{3,}/).first()).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dashboards' })).toHaveCount(0);

  // Back to English for the tests that follow.
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByRole('combobox').fill('English');
  await page.getByRole('dialog').getByRole('option').filter({ hasText: 'English' }).first().click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

// Flow 9b: the viewer on a phone folds the filters behind one button.
test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('phone viewer shows the folded filter button', async ({ page }) => {
    await openSample(page);
    const toggle = page.getByRole('search', { name: 'Filters' }).getByRole('button', { name: /Filters/ });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByLabel('Attendance period')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByLabel('Attendance period')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
  });
});

test.describe('accessibility', () => {
  test('dashboard view has no serious or critical issues', async ({ page }) => {
    await openSample(page);
    await expectAccessible(page);
  });

  test('dashboard list with folders and tags has no serious or critical issues', async ({ page }) => {
    await page.goto('/dashboards');
    await expect(page.getByRole('navigation', { name: 'Folders' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Sample College/ }).first()).toBeVisible();
    await expectAccessible(page);
  });

  test('playlists page, editor and play mode have no serious or critical issues', async ({ page }) => {
    // Panels fade in; axe would measure half-faded text. Reduced motion shows final colours at once.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/playlists');
    await page.getByRole('button', { name: 'New playlist' }).first().click();
    const editor = page.getByRole('form', { name: 'Playlist editor' });
    await editor.getByLabel('Name').fill('A11y wall');
    await editor.getByLabel('Which').selectOption({ index: 1 });
    await editor.getByRole('button', { name: 'Add', exact: true }).click();
    await expectAccessible(page);
    await editor.getByRole('button', { name: 'Save' }).click();
    const card = page.locator('li.card').filter({ hasText: 'A11y wall' });
    await card.getByRole('link', { name: 'Play A11y wall' }).click();
    await expect(page.getByText('1 of 1')).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.keyboard.press('Space'); // paused, the controls stay on screen (they fade out when idle)
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    page.once('dialog', (d) => d.accept());
    await card.getByRole('button', { name: 'Delete A11y wall' }).click();
    await expect(card).toHaveCount(0);
  });

  test.describe('signed out', () => {
    test.use({ signedIn: false });
    test('login page has no serious or critical issues', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
      await expectAccessible(page);
    });
  });

  test('sample dashboard id is known', () => {
    expect(loadState().dashboardId).toBeTruthy();
  });
});
