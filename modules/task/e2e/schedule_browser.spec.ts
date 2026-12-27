// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Admin opens Settings → Schedules, creates a row, opens the detail, and triggers it.
 * Prefer locale-independent chrome: e2e getByText is substring-only, and e2e-admin is zh_CN.
 */
test('task schedules: admin creates a schedule, opens detail, and triggers', async () => {
  test.setTimeout(120_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/task/schedules`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/task\/schedules\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.choy-list-view__page-title')).toBeVisible({ timeout: 60_000 });

  await page.goto(`${baseURL}/web/task/schedules/new`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/task\/schedules\/new\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-testid="schedule-form-identity"]')).toBeVisible({ timeout: 60_000 });

  const name = `e2e-schedule-${Date.now()}`;
  const nameInput = page.locator('#fld-Name');
  await expect(nameInput).toBeVisible({ timeout: 30_000 });
  await nameInput.fill(name);
  await nameInput.press('Tab');
  await page.locator('#fld-TargetApp').fill('auth');
  await page.locator('#fld-TargetApp').press('Tab');
  await page.locator('#fld-FullMethod').fill('auth.User/Login');
  await page.locator('#fld-FullMethod').press('Tab');
  await page.locator('#fld-CronExpr').fill('0 0 1 1 *');
  await page.locator('#fld-CronExpr').press('Tab');
  await page.waitForTimeout(500);

  await page.getByRole('button', { name: /^(Save|保存)$/ }).click();
  await expect(page).toHaveURL(/\/web\/task\/schedules\/(?!new\/?$)[^/]+\/?$/, { timeout: 60_000 });
  await expect(page.getByTestId('schedule-form-identity')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /^(Edit|编辑)$/ })).toBeVisible({ timeout: 30_000 });

  const trigger = page.getByTestId('schedule-form-trigger');
  await expect(trigger).toBeVisible({ timeout: 30_000 });
  await trigger.click();
  await expect(page.getByTestId('schedule-trigger-dialog')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('schedule-trigger-dialog-confirm').click();
  await expect(page.getByTestId('schedule-trigger-dialog')).toHaveCount(0, { timeout: 30_000 });
});
