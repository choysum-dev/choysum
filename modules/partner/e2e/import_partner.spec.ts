// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Partner list Import entry: title-row IO menu opens the import dialog.
 */
test('partner import: list page exposes import entry', async () => {
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/partner/partners`);
  const trigger = page.getByTestId('page-io-menu-trigger');
  await expect(trigger).toBeVisible({ timeout: 30_000 });
  await trigger.click();
  const importItem = page.getByTestId('page-io-menu-import');
  await expect(importItem).toBeVisible();
  await importItem.click();
  await expect(page.getByRole('dialog')).toBeVisible();

  // ImportPanel no longer uses ChoyStepper; assert the upload + Validate/Import chrome.
  await expect(page.getByTestId('import-panel-upload-file')).toBeVisible();
  const validateAction = page.getByTestId('import-panel-validate-action');
  const importAction = page.getByTestId('import-panel-import-action');
  await expect(validateAction).toBeVisible();
  await expect(importAction).toBeVisible();
  await expect.poll(async () => await validateAction.isEnabled(), { timeout: 10_000 }).toBe(false);
  await expect.poll(async () => await importAction.isEnabled(), { timeout: 10_000 }).toBe(false);
  await expect(page.locator('[data-anchor="choy.stepper"]')).toHaveCount(0);
});
