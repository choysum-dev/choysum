// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Sandbox kitchen-sink smoke: bootstrap SAMPLE is enough (e2e install skips --with-demo).
 * Locale-independent chrome: e2e-admin is zh_CN. NameChar `Sample Char` is not translated.
 */
test('sandbox smoke: open SAMPLE, edit Title, save', async () => {
  test.setTimeout(180_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/sandbox/records`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/sandbox\/records\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.choy-page__loading-mask')).toHaveCount(0, { timeout: 60_000 });

  const sample = page.getByText('SAMPLE', { exact: true }).first();
  await expect(sample).toBeVisible({ timeout: 60_000 });
  await sample.click();
  await expect(page).toHaveURL(/\/web\/sandbox\/records\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByTestId('sandbox-record-form-identity')).toBeVisible({ timeout: 30_000 });
  // Form sheet can mount before Browse fills vm.original; Edit is a no-op until then.
  await expect(page.getByText('Sample Char', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.choy-page__loading-mask')).toHaveCount(0, { timeout: 30_000 });

  const edit = page.getByTestId('form-primary-edit');
  await expect(edit).toBeVisible({ timeout: 20_000 });
  await edit.click();

  const save = page.getByRole('button', { name: /^(Save|保存)$/ });
  await expect(save).toBeVisible({ timeout: 20_000 });
  const title = page.locator('[data-testid="sandbox-record-form-identity"] #fld-Title');
  await expect(title).toBeVisible({ timeout: 20_000 });
  const nextTitle = `Kitchen-sink Sample ${Date.now()}`;
  await title.fill(nextTitle);
  await title.press('Tab');
  await save.click();
  await expect(page.getByTestId('form-primary-edit')).toBeVisible({ timeout: 30_000 });
  // getByText matches the first direct-text node; truncated Title cells can win and stay "hidden".
  const sheetTitle = page.getByTestId('choy-form-sheet-title');
  await expect
    .poll(async () => String((await sheetTitle.innerText()) || '').includes(nextTitle), {
      timeout: 20_000,
    })
    .toBe(true);
});
