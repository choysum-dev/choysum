// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import Role from './role';
import RoleMethodAccess from './role_method_access';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

test('RoleMethodAccess normalizes Allow on create and update', async () => {
  const role = await withPermissionGraphBypass(() =>
    Role.Create({ Name: uid('role'), Code: uid('RMA'), IsActive: true, IsBuiltIn: false } as any, ['Id'] as any),
  );
  const roleId = String((role as any)?.Id || '').trim();

  const created = await RoleMethodAccess.Create(
    {
      RoleId: { Id: roleId } as any,
      Allow: '1',
      MetaServiceId: null,
      MetaModelId: null,
      MetaApplicationId: null,
    } as any,
    ['Id', 'Allow'] as any,
  );
  expect((created as any).Allow === true || (created as any).Allow === 1).toBe(true);
  const id = String((created as any).Id);

  await RoleMethodAccess.UpdateById(id, { Allow: 0 } as any, ['Id'] as any);
  await RoleMethodAccess.UpdateById(id, { Allow: 'false' } as any, ['Id'] as any);
  await RoleMethodAccess.UpdateById(id, { Allow: 'true' } as any, ['Id'] as any);

  const other = await withPermissionGraphBypass(() =>
    Role.Create({ Name: uid('role'), Code: uid('RMA2'), IsActive: true, IsBuiltIn: false } as any, ['Id'] as any),
  );
  const omitted = await RoleMethodAccess.Create(
    {
      RoleId: { Id: String((other as any)?.Id || '') } as any,
      MetaServiceId: null,
      MetaModelId: null,
      MetaApplicationId: null,
    } as any,
    ['Id', 'Allow'] as any,
  );
  expect((omitted as any).Allow === false || (omitted as any).Allow === 0).toBe(true);
});
