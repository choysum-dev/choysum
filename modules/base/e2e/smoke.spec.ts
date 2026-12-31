// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { test, expect, page, runtime } from '@choysum/e2e';
import { loginAsE2EAdmin } from '../../auth/e2e/utils/login.ts';

async function waitForPageReady() {
  await expect(page.locator('[data-anchor="choy.page"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.choy-page__loading-mask')).toHaveCount(0, { timeout: 60_000 });
}

async function waitForCompanyListCell(label: string) {
  await expect
    .poll(async () => {
      return page.evaluate((want: string) => {
        const cells = Array.from(document.querySelectorAll('[role="gridcell"]'));
        return cells.some(el => (el.textContent || '').trim() === want);
      }, label);
    }, { timeout: 60_000 })
    .toBe(true);
}

/** Click the list row. Header company chrome can also show MAIN, so stay inside the grid. */
async function openCompanyRow(label: string) {
  await waitForCompanyListCell(label);
  const opened = await page.evaluate((want: string) => {
    const cells = Array.from(document.querySelectorAll('[role="gridcell"]'));
    const hit = cells.find(el => (el.textContent || '').trim() === want);
    if (!hit) return false;
    const row = (hit.closest('[tabindex="0"]') || hit.closest('[role="row"]')) as HTMLElement | null;
    if (!row) return false;
    row.click();
    return true;
  }, label);
  if (!opened) {
    throw new Error(`openCompanyRow(${label}): row was not clickable`);
  }
  await expect(page).toHaveURL(/\/web\/base\/companies\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByTestId('company-form-identity')).toBeVisible({ timeout: 30_000 });
  await waitForPageReady();
}

async function waitForCompanyFormBrowse() {
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const sheet = document.querySelector('[data-anchor="choy.form.sheet"]');
        return !!(sheet && (sheet.textContent || '').includes('MAIN'));
      });
    }, { timeout: 30_000 })
    .toBe(true);
}

async function enterCompanyEdit() {
  const edit = page.getByTestId('form-primary-edit');
  await expect(edit).toBeVisible({ timeout: 20_000 });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await edit.click();
    const editing = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('button')).some(btn =>
        /^(Save|保存)$/.test((btn.textContent || '').replace(/\s+/g, ' ').trim())
      );
    });
    if (editing) return;
    await page.waitForTimeout(300);
  }
  throw new Error('enterCompanyEdit: Save button did not appear');
}

async function fillCompanyName(nextName: string) {
  await page.evaluate((want: string) => {
    const inputs = Array.from(document.querySelectorAll('#fld-Name')) as HTMLInputElement[];
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    for (const el of inputs) {
      if (proto && proto.set) proto.set.call(el, want);
      else el.value = want;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: want }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    }
  }, nextName);
  await page.waitForTimeout(500);
}

async function openOverflowAction(testId: string) {
  const trigger = page.getByTestId('page-io-menu-trigger');
  await expect(trigger).toBeVisible({ timeout: 20_000 });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await trigger.click();
    const item = page.getByTestId(testId);
    try {
      await expect(item).toBeVisible({ timeout: 3_000 });
      await item.click();
      await expect
        .poll(async () => {
          return page.evaluate(() => {
            return !!document.querySelector(
              '[data-testid="choy-confirm-ok"], [role="dialog"], [role="alertdialog"]'
            );
          });
        }, { timeout: 3_000 })
        .toBe(true);
      return;
    } catch {
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`openOverflowAction(${testId}): confirm dialog did not appear`);
}

async function clickMatchingOption(pattern: RegExp, timeoutMs: number) {
  const source = pattern.source;
  const flags = pattern.flags;
  await expect
    .poll(async () => {
      return page.evaluate(
        (want: { source: string; flags: string }) => {
          const re = new RegExp(want.source, want.flags);
          const nodes = Array.from(document.querySelectorAll('[role="option"]')) as HTMLElement[];
          const hit = nodes.find(el => re.test((el.textContent || '').replace(/\s+/g, ' ').trim()));
          if (!hit) return false;
          hit.click();
          return true;
        },
        { source, flags }
      );
    }, { timeout: timeoutMs })
    .toBe(true);
}

/** Soft-deleted rows stay hidden until the list query mentions DeletedAt. */
async function showDeletedCompanies() {
  const toggle = page.getByTestId('choy-search-menu-toggle');
  await expect(toggle).toBeVisible({ timeout: 20_000 });
  await toggle.click();
  const group = page.getByTestId('choy-search-groupby-select');
  await expect(group).toBeVisible({ timeout: 10_000 });
  await group.click();
  await group.fill('删除时间');
  await clickMatchingOption(/^(Deleted At · Day|删除时间 · 日)$/, 10_000);
}

async function confirmDialog() {
  const ok = page.getByTestId('choy-confirm-ok');
  await expect(ok).toBeVisible({ timeout: 20_000 });
  await ok.click();
  await expect(ok).toHaveCount(0, { timeout: 20_000 });
}

/**
 * Master-data smoke: open the seed company, edit once, then soft-delete and restore the child fixture.
 * Locale-independent chrome: e2e-admin is zh_CN.
 */
test('base smoke: edit Main Company, then delete and restore Child Company', async () => {
  test.setTimeout(180_000);
  const baseURL = runtime.baseURL;

  await loginAsE2EAdmin(page, baseURL);

  await page.goto(`${baseURL}/web/base/companies`, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/web\/base\/companies\/?$/, { timeout: 60_000 });
  await waitForPageReady();

  await openCompanyRow('MAIN');
  // Header chrome can show MAIN before Browse fills vm.original; Edit is a no-op until then.
  await waitForCompanyFormBrowse();
  await waitForPageReady();
  await enterCompanyEdit();

  await expect(page.locator('[data-testid="company-form-identity"] #fld-Name')).toBeVisible({ timeout: 20_000 });
  const nextName = `Main Company ${Date.now()}`;
  await fillCompanyName(nextName);
  await expect
    .poll(async () => {
      return page.evaluate((want: string) => {
        const inputs = Array.from(document.querySelectorAll('#fld-Name')) as HTMLInputElement[];
        return inputs.length > 0 && inputs.every(el => String(el.value || '') === String(want || ''));
      }, nextName);
    }, { timeout: 10_000 })
    .toBe(true);
  const save = page.getByRole('button', { name: /^(Save|保存)$/ });
  await expect(save).toBeVisible({ timeout: 20_000 });
  await save.click();
  await expect(page.getByTestId('form-primary-edit')).toBeVisible({ timeout: 30_000 });
  await waitForPageReady();
  const sheetTitle = page.getByTestId('choy-form-sheet-title');
  let shown = '';
  try {
    await expect
      .poll(async () => {
        shown = String((await sheetTitle.textContent()) || '');
        return shown.includes(nextName);
      }, { timeout: 20_000 })
      .toBe(true);
  } catch (err) {
    throw new Error(`sheet title after save did not include ${nextName}: ${shown || String(err)}`);
  }

  await page.goto(`${baseURL}/web/base/companies`, { waitUntil: 'domcontentloaded' });
  await waitForPageReady();
  await openCompanyRow('Child Company');

  await openOverflowAction('form-overflow-delete');
  await confirmDialog();
  await expect(page).toHaveURL(/\/web\/base\/companies\/?$/, { timeout: 30_000 });
  await waitForPageReady();
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const cells = Array.from(document.querySelectorAll('[role="gridcell"]'));
        return cells.some(el => (el.textContent || '').trim() === 'Child Company');
      });
    }, { timeout: 30_000 })
    .toBe(false);

  await showDeletedCompanies();
  await waitForPageReady();
  const deletedDay = await page.evaluate(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  });
  await expect
    .poll(async () => {
      return page.evaluate((day: string) => {
        const re = new RegExp(`${day}\\s*\\(\\d+\\)`);
        const cells = Array.from(document.querySelectorAll('[role="gridcell"]'));
        return cells.some(el => re.test((el.textContent || '').trim()));
      }, String(deletedDay));
    }, { timeout: 30_000 })
    .toBe(true);
  await page.evaluate((day: string) => {
    const re = new RegExp(`${day}\\s*\\(\\d+\\)`);
    const cells = Array.from(document.querySelectorAll('[role="gridcell"]'));
    const hit = cells.find(el => re.test((el.textContent || '').trim())) as HTMLElement | undefined;
    const row = (hit?.closest('[tabindex="0"]') || hit?.closest('[role="row"]') || hit) as HTMLElement | null;
    row?.click();
  }, String(deletedDay));
  await waitForCompanyListCell('Child Company');
  const selected = await page.evaluate(() => {
    const cells = Array.from(document.querySelectorAll('[role="gridcell"]'));
    const hit = cells.find(el => (el.textContent || '').trim() === 'Child Company');
    const row = (hit?.closest('[tabindex="0"]') || hit?.closest('[role="row"]')) as HTMLElement | null;
    const box = row?.querySelector('[role="checkbox"], input[type="checkbox"]') as HTMLElement | null;
    if (!box) return false;
    box.click();
    return true;
  });
  if (!selected) {
    throw new Error('select Child Company: checkbox was not found');
  }
  const restore = page.getByTestId('list-selection-restore');
  await expect(restore).toBeVisible({ timeout: 20_000 });
  await restore.click();
  await confirmDialog();
  await waitForPageReady();
  const clearAll = page.getByTestId('choy-search-clear-all');
  try {
    await expect(clearAll).toBeVisible({ timeout: 10_000 });
    await clearAll.click();
  } catch {
    await page.goto(`${baseURL}/web/base/companies`, { waitUntil: 'domcontentloaded' });
  }
  await waitForPageReady();
  await waitForCompanyListCell('Child Company');
});
