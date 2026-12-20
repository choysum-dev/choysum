// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import Role from './models/role';
import RoleMethodAccess from './models/role_method_access';
import { materializePlatformAcl } from './platform_acl_materializer';
import { PLATFORM_ACL_METHOD_TEMPLATES } from './platform_acl_templates';
import type MetaModelDataModel from '@/meta/service/models/model_data';
import type MetaModelModel from '@/meta/service/models/model';

const MetaModelData = createServiceByModel<typeof MetaModelDataModel>('meta.MetaModelData');
const MetaModel = createServiceByModel<typeof MetaModelModel>('meta.MetaModel');

async function mappingCount(module: string, name: string): Promise<number> {
  const rows = await MetaModelData.Search(
    { And: [['Module', '=', module], ['Name', '=', name]] } as any,
    { fields: ['Id'], limit: 5 } as any
  );
  return (rows || []).length;
}

test('materializePlatformAcl is idempotent for host FieldDefault grants', async () => {
  await withContext({ install_mode: true } as any, async () => {
    await withPermissionGraphBypass(async () => {
      await materializePlatformAcl({ Module: 'base', AllHosts: false });
      await materializePlatformAcl({ Module: 'base', AllHosts: false });
      expect(await mappingCount('base', 'rma_base_user_field_default_get')).toBe(1);
      expect(await mappingCount('base', 'rfr_base_user_field_default_read')).toBe(1);
    });
  });
});

test('Role.MaterializePlatformAcl rejects calls outside install_mode', async () => {
  let threw = false;
  try {
    await Role.MaterializePlatformAcl({ Module: 'base' });
  } catch (err) {
    threw = String((err as { message?: string })?.message || err).includes('install or upgrade');
  }
  expect(threw).toBe(true);
});

test('materializePlatformAcl skips hosts that do not inject a platform model', async () => {
  await withContext({ install_mode: true } as any, async () => {
    await withPermissionGraphBypass(async () => {
      await materializePlatformAcl({ Module: 'core', AllHosts: false });
      expect(await mappingCount('core', 'rma_base_user_field_default_get')).toBe(0);
      expect(await mappingCount('core', 'rfr_base_user_field_default_read')).toBe(0);
    });
  });
});

test('materializePlatformAcl fails when a whitelist service is missing', async () => {
  const tmpl = PLATFORM_ACL_METHOD_TEMPLATES[0] as { methods: readonly string[] };
  const prev = tmpl.methods;
  let threw = false;
  try {
    tmpl.methods = [...prev, '__missing_method__'];
    await withContext({ install_mode: true } as any, async () => {
      await withPermissionGraphBypass(async () => {
        try {
          await materializePlatformAcl({ Module: 'base', AllHosts: false });
        } catch (err) {
          threw = String((err as { message?: string })?.message || err).includes('is missing');
        }
      });
    });
  } finally {
    tmpl.methods = prev;
  }
  expect(threw).toBe(true);
});

test('materializePlatformAcl sweeps stale host platform xml_ids', async () => {
  await withContext({ install_mode: true } as any, async () => {
    await withPermissionGraphBypass(async () => {
      const roleId = String((await MetaModelData.RefOrNull('auth.role_base_user')) ?? '').trim();
      expect(roleId).not.toBe('');
      const created = await RoleMethodAccess.Create(
        {
          RoleId: roleId,
          MetaApplicationId: null,
          MetaModelId: null,
          MetaServiceId: null,
          Allow: true,
        } as any,
        ['Id'] as any
      );
      const resId = String((created as { Id?: unknown })?.Id ?? '').trim();
      const modelId = String(
        (
          await MetaModel.Search(
            { And: [['Application', '=', 'auth'], ['Name', '=', 'RoleMethodAccess']] } as any,
            { fields: ['Id'], limit: 1 } as any
          )
        )?.[0]?.Id ?? ''
      ).trim();
      await MetaModelData.Create({
        Application: 'auth',
        Module: 'base',
        Name: 'rma_base_user_field_default_retired',
        ModelId: modelId,
        ModelName: 'RoleMethodAccess',
        ResId: resId,
        NoUpdate: false,
      } as any);
      await materializePlatformAcl({ Module: 'base', AllHosts: false });
      expect(await mappingCount('base', 'rma_base_user_field_default_retired')).toBe(0);
      const live = await RoleMethodAccess.Search(['Id', '=', resId] as any, { fields: ['Id'], limit: 1 } as any);
      expect((live || []).length).toBe(0);
    });
  });
});
