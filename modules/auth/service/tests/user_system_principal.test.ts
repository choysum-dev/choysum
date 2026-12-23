// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaModelDataModel from '@/meta/service/models/model_data';
import { ChoysumError } from '@/core/service/error';
import { clientTransportPasswordHash } from '@/auth/service/models/user/_authz_shared';
import { ensureRequestContext } from '@/auth/service/tests/_request_context_fixtures';

const MetaModelData = createServiceByModel<typeof MetaModelDataModel>('meta.MetaModelData');

async function choybotId(): Promise<string> {
  return await withPermissionGraphBypass(async () => MetaModelData.Ref('auth.user_choybot'));
}

async function expectThrows(fn: () => Promise<unknown>): Promise<void> {
  let failed = false;
  try {
    await fn();
  } catch (err) {
    failed = err instanceof ChoysumError || Boolean(err);
  }
  expect(failed).toBe(true);
}

test('auth.user_choybot is seeded as an inactive system user', async () => {
  const id = await choybotId();
  expect(id).toBeTruthy();
  const row = (await withPermissionGraphBypass(async () =>
    User.Browse(id, ['Id', 'Username', 'IsActive', 'IsSystem', 'HasUsablePassword'] as any)
  )) as { Username?: string; IsActive?: boolean; IsSystem?: boolean; HasUsablePassword?: boolean } | null;
  expect(row).toBeTruthy();
  expect(String(row?.Username)).toBe('choybot');
  expect(row?.IsActive).toBe(false);
  expect(row?.IsSystem).toBe(true);
  expect(row?.HasUsablePassword).toBe(false);
});

test('User.Search and NameSearch omit choybot', async () => {
  const rows = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'choybot'] as any, { fields: ['Id', 'Username'] } as any)
  );
  expect(Array.isArray(rows) && rows.length === 0).toBe(true);
  const named = await withPermissionGraphBypass(async () => User.NameSearch('choybot'));
  expect(Array.isArray(named) && named.length === 0).toBe(true);
});

test('choybot cannot log in', async () => {
  await expectThrows(() =>
    User.Login({
      UsernameOrEmail: 'choybot',
      Password: 'anything',
      RememberMe: false,
      IpAddress: '127.0.0.1',
      DeviceInfo: { userAgent: 'choybot-login' },
    } as any)
  );
});

test('choybot cannot be updated, password-set, or deleted', async () => {
  const id = await choybotId();
  await expectThrows(() => withPermissionGraphBypass(async () => User.UpdateById(id, { FirstName: 'nope' } as any)));
  const adminRows = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'admin'] as any, { fields: ['Id', 'CompanyId'] as any, limit: 1 } as any)
  );
  const adminId = String((adminRows as any)?.[0]?.Id || '').trim();
  const companyId = String((adminRows as any)?.[0]?.CompanyId || '').trim();
  const jsCtx = ensureRequestContext();
  jsCtx.identity = { ...(jsCtx.identity || {}), userId: adminId };
  jsCtx.req = {
    ...(jsCtx.req || {}),
    depth: 0,
    fieldRuleMode: 'skip',
    recordRuleMode: 'skip',
    activeCompanyId: companyId,
    enabledCompanyIds: [companyId],
  };
  await expectThrows(() =>
    User.SetPassword({
      UserId: id,
      Password: clientTransportPasswordHash('choybot-set', 'choybot'),
    } as any)
  );
  await expectThrows(() => withPermissionGraphBypass(async () => User.DeleteById(id)));
  const still = (await withPermissionGraphBypass(async () => User.Browse(id, ['Id'] as any))) as { Id?: string } | null;
  expect(String(still?.Id || '')).toBe(id);
});

test('interactive create cannot claim the choybot username', async () => {
  await expectThrows(() =>
    withPermissionGraphBypass(async () => User.Create({ Username: 'choybot', IsActive: true } as any, ['Id'] as any))
  );
});
