// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

const browsers = [
  {
    name: 'upload sessions',
    listPath: '/web/document/upload-sessions',
    listUrl: /\/web\/document\/upload-sessions\/?$/,
  },
  {
    name: 'bindings',
    listPath: '/web/document/bindings',
    listUrl: /\/web\/document\/bindings\/?$/,
  },
  {
    name: 'attachment contents',
    listPath: '/web/document/attachment-contents',
    listUrl: /\/web\/document\/attachment-contents\/?$/,
  },
  {
    name: 'stored contents',
    listPath: '/web/document/stored-contents',
    listUrl: /\/web\/document\/stored-contents\/?$/,
  },
  {
    name: 'mutation ledgers',
    listPath: '/web/document/mutation-ledgers',
    listUrl: /\/web\/document\/mutation-ledgers\/?$/,
  },
] as const;

/**
 * Read-only storage-plane browsers: admin opens each Settings list.
 * Prefer locale-independent chrome: e2e getByText is substring-only, and e2e-admin is zh_CN.
 */
test('document settings browsers: admin opens storage-plane lists', async () => {
  test.setTimeout(180_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  for (const browser of browsers) {
    await page.goto(`${baseURL}${browser.listPath}`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(browser.listUrl, { timeout: 60_000 });
    await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.choy-list-view__page-title')).toBeVisible({ timeout: 60_000 });
  }
});
