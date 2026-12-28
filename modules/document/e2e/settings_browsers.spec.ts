// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

const removedStorageBrowsers = [
  '/web/document/upload-sessions',
  '/web/document/bindings',
  '/web/document/attachment-contents',
  '/web/document/stored-contents',
  '/web/document/mutation-ledgers',
] as const;

/**
 * Settings → document keeps catalog pages and no longer exposes storage-plane browsers.
 */
test('document settings: catalogs remain and storage browsers are gone', async () => {
  test.setTimeout(180_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/app-settings/document`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/app-settings\/document\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });

  for (const path of removedStorageBrowsers) {
    await page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.choy-list-view__page-title')).toHaveCount(0);
  }
});
