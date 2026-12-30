// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Documents library: admin opens the workspace, trash, folders, and tags collection.
 * Prefer locale-independent chrome: e2e getByText is substring-only, and e2e-admin is zh_CN.
 */
test('document library: admin opens documents, trash, folders, and tags lists', async () => {
  test.setTimeout(180_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/document/documents`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/document\/documents\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.choy-list-view__page-title')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.tree"]')).toBeVisible({ timeout: 60_000 });

  await page.goto(`${baseURL}/web/document/trash`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/document\/trash\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.tree"]')).toHaveCount(0);

  await page.goto(`${baseURL}/web/document/folders`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/document\/folders\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });

  await page.goto(`${baseURL}/web/document/tags`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/document\/tags\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
});
