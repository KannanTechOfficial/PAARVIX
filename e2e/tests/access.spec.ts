/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { type APIRequestContext } from '@playwright/test';
import { test, expect, ADMIN, apiAs, loadState, signIn, totp } from './helpers';

async function roleId(api: APIRequestContext, key: string): Promise<string> {
  const res = await api.get('/api/roles');
  expect(res.ok()).toBeTruthy();
  const roles = (await res.json()) as { id: string; key: string }[];
  const role = roles.find((r) => r.key === key);
  if (!role) throw new Error(`No role ${key}`);
  return role.id;
}

async function createUser(api: APIRequestContext, user: { name: string; email: string; password: string; role: string; department?: string }) {
  const res = await api.post('/api/users', {
    data: { name: user.name, email: user.email, password: user.password, roleId: await roleId(api, user.role), department: user.department },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
}

test.describe('accounts', () => {
  test.use({ signedIn: false });

  // Flow 7: two-step sign-in, from setting it up to signing in with a code and a recovery code.
  test('2FA: enrol, sign in with a code, a recovery code works once', async ({ page, baseURL }) => {
    const user = { name: 'Two Step', email: 'twostep@e2e.test', password: 'two-step-password-1', role: 'editor' };
    const api = await apiAs(baseURL!, ADMIN.email, ADMIN.password);
    await createUser(api, user);
    await api.dispose();

    await signIn(page, user.email, user.password);
    await expect(page).not.toHaveURL(/\/login/);
    await page.goto('/account');
    await page.getByRole('button', { name: 'Set up two-step sign-in' }).click();
    const secret = (await page.getByLabel('secret').innerText()).trim();
    expect(secret).toMatch(/^[A-Z2-7 ]+$/);
    await page.getByLabel('6-digit code').fill(totp(secret));
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByText('Two-step sign-in is on.', { exact: false })).toBeVisible();
    const codes = await page.getByRole('listitem').locator('code').allInnerTexts();
    expect(codes.length).toBeGreaterThan(3);
    await page.getByRole('button', { name: 'I have saved them' }).click();

    // Sign out, then back in with the next code from the app (the current one was just used).
    await page.getByRole('button', { name: 'Sign out', exact: true }).last().click();
    await expect(page).toHaveURL(/\/login/);
    await signIn(page, user.email, user.password);
    await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
    await page.getByLabel('6-digit code').fill(totp(secret, Date.now() + 30_000));
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).not.toHaveURL(/\/login/);

    // A recovery code signs in once.
    for (const attempt of ['works', 'spent'] as const) {
      await page.context().clearCookies();
      await signIn(page, user.email, user.password);
      await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
      await page.getByRole('button', { name: 'Lost your phone? Use a recovery code' }).click();
      await page.getByLabel('Recovery code').fill(codes[0]);
      await page.getByRole('button', { name: 'Continue' }).click();
      if (attempt === 'works') {
        await expect(page).not.toHaveURL(/\/login/);
      } else {
        await expect(page.getByRole('alert')).toBeVisible();
        await expect(page).toHaveURL(/\/login/);
      }
    }
  });

  // Flow 8: a row rule limits a person to their own department.
  test('row rule: a limited user sees only their department', async ({ page, baseURL }) => {
    const { dashboardId } = loadState();
    const user = { name: 'CSE Head', email: 'hod.cse@e2e.test', password: 'hod-cse-password-1', role: 'viewer', department: 'CSE' };
    const api = await apiAs(baseURL!, ADMIN.email, ADMIN.password);
    await createUser(api, user);
    const viewer = await roleId(api, 'viewer');

    // The viewer role may see the sample dashboard and its data source, with rows matched on department.
    const { version } = (await (await api.get(`/api/dashboards/${dashboardId}`)).json()) as { version: number };
    const put = await api.put(`/api/dashboards/${dashboardId}`, { data: { roleIds: [viewer], version } });
    expect(put.ok(), await put.text()).toBeTruthy();
    const sources = (await (await api.get('/api/datasources')).json()) as { id: string; name: string }[];
    const sample = sources.find((s) => /sample/i.test(s.name));
    if (!sample) throw new Error(`No sample source in ${JSON.stringify(sources.map((s) => s.name))}`);
    const access = await api.put(`/api/datasources/${sample.id}/access`, { data: { roleIds: [viewer] } });
    expect(access.ok(), await access.text()).toBeTruthy();
    const rule = await api.post(`/api/datasources/${sample.id}/rules`, { data: { roleId: viewer, column: 'department', attribute: 'department' } });
    expect(rule.ok(), await rule.text()).toBeTruthy();
    await api.dispose();

    await signIn(page, user.email, user.password);
    await expect(page).not.toHaveURL(/\/login/);
    await page.goto(`/d/${dashboardId}`);
    const students = page.locator('pvx-viewer-panel').filter({ has: page.getByText('Students', { exact: true }) }).locator('.value');
    await expect(students).toHaveText('48');
    const dues = page.getByRole('region', { name: 'Students with fees due: data table' }).getByRole('table');
    await expect(dues).toBeVisible();
    const departments = await dues.locator('tbody tr td:nth-child(3)').allInnerTexts();
    expect(departments.length).toBeGreaterThan(0);
    expect(new Set(departments)).toEqual(new Set(['CSE']));
    const marks = page.locator('pvx-viewer-panel').filter({ has: page.getByRole('heading', { name: 'Average marks by department' }) });
    await marks.getByRole('button', { name: 'Show as table' }).click();
    await expect(page.getByRole('region', { name: 'Average marks by department: data table' }).getByRole('row')).toHaveCount(2);
  });
});
