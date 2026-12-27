// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Read-only RecordEvent browser: admin opens the Settings list and a detail row.
 * Prefer locale-independent chrome: e2e getByText is substring-only, and e2e-admin is zh_CN.
 */
test('audit record events: admin opens list and detail', async () => {
  test.setTimeout(120_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/audit/record-events`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/audit\/record-events\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.choy-list-view__page-title')).toBeVisible({ timeout: 60_000 });

  const empty = page.getByText('暂无数据');
  const firstCell = page.locator('[role="row"][aria-rowindex="2"] .choy-field-display-text').first();
  await expect
    .poll(
      async () => {
        if (await firstCell.isVisible().catch(() => false)) return 'row';
        if (await empty.isVisible().catch(() => false)) return 'empty';
        return '';
      },
      { timeout: 60_000 },
    )
    .not.toBe('');

  if (!(await firstCell.isVisible().catch(() => false))) {
    await expect(empty).toBeVisible();
    return;
  }

  await firstCell.click();
  await expect(page).toHaveURL(/\/web\/audit\/record-events\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByTestId('record-event-form-identity')).toBeVisible({ timeout: 30_000 });
});
