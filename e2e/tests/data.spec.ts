/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */


import { test, expect, apiAs, ADMIN } from './helpers';

const CSV = ['city,branch,score', 'Chennai,North,40', 'Madurai,South,25', 'Chennai,South,35', 'Coimbatore,West,10'].join('\n');

// Flows 6, 8 and 10: upload a CSV, build and save a query, try the SQL editor, then watch it with an alert.
test.describe.serial('data', () => {
  test('upload a CSV data source, build a query and save it', async ({ page }) => {
    await page.goto('/datasources');
    const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Add a data source' }) });
    await form.getByRole('button', { name: 'CSV file' }).click();
    await form.getByLabel('Name').fill('Branch scores');
    await form.getByLabel('CSV file (.csv)').setInputFiles({ name: 'scores.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Branch scores', { exact: true })).toBeVisible();

    await page.goto('/queries');
    await page.getByLabel('Data source').selectOption({ label: 'Branch scores' });
    const table = page.getByLabel('Table', { exact: true });
    await expect(table.locator('option')).toHaveCount(2);
    await table.selectOption({ index: 1 });

    await page.getByRole('button', { name: 'Add measure' }).click();
    await page.getByLabel('Measure').selectOption('sum');
    await page.getByLabel('Column', { exact: true }).last().selectOption('score');
    await page.getByRole('checkbox', { name: 'city' }).check();
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const result = page.getByRole('table').last();
    await expect(result.getByRole('cell', { name: 'Chennai' }).first()).toBeVisible();
    await expect(result.getByRole('cell', { name: '75' })).toBeVisible();

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByLabel('Name').fill('Score by city');
    await page.locator('form').filter({ has: page.getByLabel('Name') }).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved as Score by city.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Score by city/ })).toBeVisible();
  });

  test('SQL editor runs a read-only query and refuses a write', async ({ page, baseURL }) => {
    // SQL needs a database source. The throwaway test database run.sh made serves as one.
    const db = new URL(process.env.DATABASE_URL ?? '');
    const api = await apiAs(baseURL!, ADMIN.email, ADMIN.password);
    const made = await api.post('/api/datasources', {
      data: {
        name: 'Test Postgres',
        type: 'postgres',
        config: { host: db.hostname, port: Number(db.port), database: db.pathname.slice(1), user: db.username, password: db.password },
      },
    });
    expect(made.ok(), await made.text()).toBeTruthy();
    await api.dispose();

    await page.goto('/queries');
    await page.getByLabel('Data source').selectOption({ label: 'Test Postgres' });
    await page.getByRole('tab', { name: 'SQL' }).click();

    const editor = page.locator('.monaco-editor').first();
    await expect(editor).toBeVisible();
    const typeSql = async (sql: string) => {
      await editor.click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.press('Delete');
      await page.keyboard.insertText(sql);
    };
    await typeSql('SELECT n, n * n AS square FROM generate_series(1, 3) AS n');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const result = page.getByRole('table').last();
    await expect(result.getByRole('cell', { name: '9', exact: true })).toBeVisible();

    await typeSql('DROP TABLE "User"');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByText('Only a single SELECT or WITH statement is allowed').first()).toBeVisible();
  });

  test('alert on a saved query: Check now records history', async ({ page }) => {
    await page.goto('/alerts');
    await page.getByRole('button', { name: 'New alert' }).click();
    const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'New alert' }) });
    await form.getByLabel('Name').fill('Too many cities');
    await form.getByLabel('Saved query').selectOption({ label: 'Score by city' });
    await form.getByLabel('Fire when').selectOption('threshold');
    await form.getByRole('combobox', { name: /^The number/ }).selectOption('gt');
    await form.getByRole('spinbutton', { name: 'Threshold' }).fill('1');
    await form.getByLabel('Send to').fill('alerts@e2e.test');
    await form.getByRole('button', { name: 'Save alert' }).click();
    await expect(page.getByText('Alert saved.')).toBeVisible();

    await page.getByRole('button', { name: 'Check now' }).click();
    await expect(page.getByText('Checked.')).toBeVisible();
    const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'History' }) });
    await expect(history.getByText('Too many cities')).toBeVisible();
    await expect(history.getByText(/Fired|Problem/).first()).toBeVisible();
  });
});
