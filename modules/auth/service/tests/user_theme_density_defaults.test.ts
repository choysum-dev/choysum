// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';
import { createServiceByModel } from '@/core/service/rpc';

function code8(): string {
  return Math.random().toString(36).slice(2, 10);
}

function withFieldRulesSkipped<T>(fn: () => Promise<T>): Promise<T> {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  jsCtx.ctx = jsCtx.ctx || {};
  const prev = jsCtx.req;
  jsCtx.req = { depth: 0, fieldRuleMode: 'skip', ...(prev || {}) };
  (globalThis as any).$choysum = root;
  return fn().finally(() => {
    jsCtx.req = prev;
  });
}

test('auth.User DefaultGet fills Theme light and Density comfortable', async () => {
  const defaults = (await User.DefaultGet({} as any)) as any;
  expect(defaults.Theme).toBe('light');
  expect(defaults.Density).toBe('comfortable');
});

test('auth.User DefaultGet keeps explicit Theme and Density', async () => {
  const defaults = (await User.DefaultGet({
    Theme: 'dark',
    Density: 'compact',
  } as any)) as any;
  expect(defaults.Theme).toBe('dark');
  expect(defaults.Density).toBe('compact');
});

test('auth.User DefaultGet preserves explicit null Theme and Density', async () => {
  const defaults = (await User.DefaultGet({
    Theme: null,
    Density: null,
  } as any)) as any;
  expect(defaults.Theme).toBe(null);
  expect(defaults.Density).toBe(null);
});

test('auth.User Create without Theme/Density persists field defaults', async () => {
  await withFieldRulesSkipped(async () => {
    type Company = typeof import('@/base/service/models/company').default;
    const CompanyService = createServiceByModel<Company>('base.Company');
    const companies = await (CompanyService as any).Search(['Code', '=', 'MAIN'] as any, {
      fields: ['Id'],
      limit: 1,
    } as any);
    const companyId = String(companies?.[0]?.Id || '').trim();
    expect(companyId).toBeTruthy();

    const username = `td_${code8()}`.slice(0, 20);
    const created = await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        PasswordHash: 'test',
        FirstName: 'T',
        LastName: 'D',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id', 'Theme', 'Density'] as any,
    );

    expect(String((created as any).Theme || '')).toBe('light');
    expect(String((created as any).Density || '')).toBe('comfortable');

    const browsed = await User.Browse((created as any).Id, ['Id', 'Theme', 'Density'] as any);
    expect(String((browsed as any).Theme || '')).toBe('light');
    expect(String((browsed as any).Density || '')).toBe('comfortable');
  });
});
