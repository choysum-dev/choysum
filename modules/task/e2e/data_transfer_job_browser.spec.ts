// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Read-only DataTransferJob browser: admin opens the Settings list.
 * Prefer locale-independent chrome: e2e getByText is substring-only, and e2e-admin is zh_CN.
 */
test('task data transfer jobs: admin opens list', async () => {
  test.setTimeout(120_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/task/data-transfer-jobs`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/task\/data-transfer-jobs\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.choy-list-view__page-title')).toBeVisible({ timeout: 60_000 });
});
