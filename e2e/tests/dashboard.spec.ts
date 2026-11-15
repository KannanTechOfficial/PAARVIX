/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { readFileSync } from 'node:fs';
import { type Page } from '@playwright/test';
import { test, expect, loadState, openSample } from './helpers';

/** The value shown in the "Students" headline card. */
function studentsValue(page: Page) {
  return page.locator('pvx-viewer-panel').filter({ has: page.getByText('Students', { exact: true }) }).locator('.value');
}

// Flow 2: filters narrow the panels, live in the URL, and survive a reload.
test('filters change the panels and are kept in the URL', async ({ page }) => {
  await openSample(page);
  await expect(studentsValue(page)).toHaveText('240');

  const filters = page.getByRole('search', { name: 'Filters' });
  await filters.getByText('All').first().click(); // the department dropdown (several may be chosen)
  await filters.getByRole('checkbox', { name: 'CSE' }).check();
  await expect(page).toHaveURL(/f\.department=CSE/);
  await expect(studentsValue(page)).toHaveText('48');

  await filters.getByLabel('Attendance period').selectOption('last_7_days');
  await expect(page).toHaveURL(/f\.period=last_7_days/);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.reload();
  await expect(studentsValue(page)).toHaveText('48');
  await expect(page.getByRole('search', { name: 'Filters' }).getByLabel('Attendance period')).toHaveValue('last_7_days');

  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page).not.toHaveURL(/f\.department=/);
  await expect(studentsValue(page)).toHaveText('240');
});

// Flow 4: a panel's download menu gives a CSV, and a chart can be read as a table.
test('panel export menu downloads CSV; a chart can be shown as a data table', async ({ page }) => {
  await openSample(page);
  const title = 'Average marks by department';

  await page.getByRole('button', { name: `Download ${title}` }).click();
  const menu = page.getByRole('menu', { name: 'Download' });
  await expect(menu).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), menu.getByRole('menuitem', { name: 'Data (CSV)' }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csv = readFileSync(await download.path(), 'utf8');
  expect(csv).toContain('department');
  expect(csv).toContain('CSE');

  await page.keyboard.press('Escape');
  const panel = page.locator('pvx-viewer-panel').filter({ has: page.getByRole('heading', { name: title }) });
  await panel.getByRole('button', { name: 'Show as table' }).click();
  const table = page.getByRole('region', { name: `${title}: data table` }).getByRole('table');
  await expect(table).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'department' })).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(6); // header + five departments
  await panel.getByRole('button', { name: 'Show as chart' }).click();
  await expect(table).toBeHidden();
});

// Flow 5: the command palette finds a dashboard; undo and redo work in the editor.
test('Ctrl+K palette opens a dashboard; undo and redo in the editor', async ({ page }) => {
  const { dashboardId } = loadState();
  await page.goto('/dashboards');
  await expect(page.getByRole('heading', { level: 1 }).or(page.getByRole('heading', { level: 2 })).first()).toBeVisible();

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox').fill('Sample College');
  await expect(palette.getByRole('option', { name: /Sample College/ }).first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/d/${dashboardId}`));
  await expect(palette).toBeHidden();

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const items = page.locator('gridster-item');
  await expect(items.first()).toBeVisible();
  const before = await items.count();
  const undo = page.getByRole('button', { name: 'Undo' });
  const redo = page.getByRole('button', { name: 'Redo' });
  await page.getByRole('button', { name: 'Add panel' }).click();
  await expect(items).toHaveCount(before + 1);
  await undo.click();
  await expect(items).toHaveCount(before);
  await redo.click();
  await expect(items).toHaveCount(before + 1);
  // The keyboard works too.
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('Control+z');
  await expect(items).toHaveCount(before);

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
});
