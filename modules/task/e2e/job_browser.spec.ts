// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

/**
 * Moves Run After to the same day next month so the new job stays queued
 * long enough for Cancel. Locale-independent chrome: e2e-admin is zh_CN.
 */
async function postponeRunAfterByOneMonth(): Promise<void> {
  await page.locator('#fld-RunAfter').click();
  const nextMonth = page.getByRole('button', { name: /^(Next month|下个月)$/ });
  await expect(nextMonth).toBeVisible({ timeout: 10_000 });
  await nextMonth.click();
  // Calendar day cells are div[role=button], not native <button>.
  const day = page.locator('.choy-datetime-picker__calendar [role="button"]', { hasText: '15' }).first();
  await expect(day).toBeVisible({ timeout: 10_000 });
  await day.click();
  await page.locator('#fld-RunAfter').press('Escape');
}

/**
 * Admin opens Settings → Jobs, creates a queued job, opens the detail, and cancels it.
 * Prefer locale-independent chrome: e2e getByText is substring-only, and e2e-admin is zh_CN.
 */
test('task jobs: admin creates a job, opens detail, and cancels', async () => {
  test.setTimeout(120_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/task/jobs`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/task\/jobs\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.choy-list-view__page-title')).toBeVisible({ timeout: 60_000 });

  await page.goto(`${baseURL}/web/task/jobs/new`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/task\/jobs\/new\/?$/, { timeout: 60_000 });
  await expect(page.locator('[data-testid="job-form-identity"]')).toBeVisible({ timeout: 60_000 });

  const targetApp = page.locator('#fld-TargetApp');
  const fullMethod = page.locator('#fld-FullMethod');
  await expect(targetApp).toBeVisible({ timeout: 30_000 });
  await targetApp.fill('auth');
  await targetApp.press('Tab');
  await fullMethod.fill('auth.User/Login');
  await fullMethod.press('Tab');
  await postponeRunAfterByOneMonth();
  await page.waitForTimeout(500);

  await page.getByRole('button', { name: /^(Save|保存)$/ }).click();
  await expect(page).toHaveURL(/\/web\/task\/jobs\/(?!new\/?$)[^/]+\/?$/, { timeout: 60_000 });
  await expect(page.getByTestId('job-form-identity')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('job-form-display-name')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /^(Edit|编辑)$/ })).toBeVisible({ timeout: 30_000 });

  const cancel = page.getByTestId('job-form-cancel');
  await expect(cancel).toBeVisible({ timeout: 30_000 });
  await cancel.click();
  await expect(page.getByTestId('job-cancel-dialog')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('job-cancel-dialog-confirm').click();
  await expect(page.getByTestId('job-cancel-dialog')).toHaveCount(0, { timeout: 30_000 });
  await expect(cancel).toHaveCount(0, { timeout: 30_000 });
});
