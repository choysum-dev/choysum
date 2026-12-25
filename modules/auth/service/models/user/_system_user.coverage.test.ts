// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from './user';
import {
  assertUsersNotSystem,
  excludeSystemUserCondition,
  isTechnicalUserId,
  resolveTechnicalUserId,
} from './_system_user';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaModelDataModel from '@/meta/service/models/model_data';
import { ensureRequestContext, resetRequestContext } from '@/auth/service/tests/_request_context_fixtures';

const MetaModelData = createServiceByModel<typeof MetaModelDataModel>('meta.MetaModelData');

test('technical principal helpers resolve xml_id and hide empty Search conditions', async () => {
  resetRequestContext();
  const id = await resolveTechnicalUserId();
  expect(id.length > 0).toBe(true);
  expect(await isTechnicalUserId('')).toBe(false);
  expect(await isTechnicalUserId(id)).toBe(true);
  expect(await isTechnicalUserId('not-choybot')).toBe(false);
  expect(await excludeSystemUserCondition(null)).toEqual(['Id', '!=', id]);
  expect(await excludeSystemUserCondition(false)).toEqual(['Id', '!=', id]);
});

test('unresolved xml_id leaves ordinary users writable and reports unresolved technical ids', async () => {
  resetRequestContext();
  const xmlRows = (await withPermissionGraphBypass(async () =>
    MetaModelData.Search(
      { And: [['Module', '=', 'auth'], ['Name', '=', 'user_choybot']] } as any,
      { fields: ['Id'], limit: 1 } as any
    )
  )) as Array<Record<string, unknown>>;
  const xmlId = String(xmlRows?.[0]?.Id || '').trim();
  expect(xmlId.length > 0).toBe(true);

  const adminRows = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'admin'] as any, {
      fields: ['Id'],
      includeSystemUsers: true,
      limit: 1,
    } as any)
  );
  const adminId = String((adminRows as any)?.[0]?.Id || '').trim();

  await withPermissionGraphBypass(async () =>
    MetaModelData.UpdateById(xmlId, { Name: 'user_choybot_unresolved' } as any, ['Id'] as any)
  );
  try {
    resetRequestContext();
    expect(await resolveTechnicalUserId()).toBe('');
    expect(await isTechnicalUserId(adminId)).toBe(false);
    await withPermissionGraphBypass(async () => assertUsersNotSystem(User, [adminId]));
  } finally {
    await withPermissionGraphBypass(async () =>
      MetaModelData.UpdateById(xmlId, { Name: 'user_choybot' } as any, ['Id'] as any)
    );
  }
  resetRequestContext();
  expect((await resolveTechnicalUserId()).length > 0).toBe(true);
});
