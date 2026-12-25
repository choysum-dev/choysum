// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { loadPermissionStateMethodPacks, rolesForCompanyKey } from '@/auth/service/models/user/_permission_state_acl';
import RoleMethodAccess from '@/auth/service/models/role_method_access';

test('loadPermissionStateMethodPacks ignores Source=ui and tolerates null Search (UI-Option-A)', async () => {
  const orig = (RoleMethodAccess as any).Search;

  try {
    (RoleMethodAccess as any).Search = async () => null;
    const empty = await loadPermissionStateMethodPacks(['role_1']);
    expect(empty.methodRowsByRole.size).toBe(0);

    (RoleMethodAccess as any).Search = async () => [
      {
        Id: 'ui_row',
        RoleId: 'role_1',
        MetaServiceId: null,
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: true,
        Source: 'ui',
      },
      {
        Id: 'manual_deny',
        RoleId: 'role_1',
        MetaServiceId: null,
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: false,
      },
    ];
    const filtered = await loadPermissionStateMethodPacks(['role_1']);
    const rows = filtered.methodRowsByRole.get('role_1') || [];
    expect(rows.map(r => String(r.Id))).toEqual(['manual_deny']);
  } finally {
    (RoleMethodAccess as any).Search = orig;
  }
});

test('loadPermissionStateMethodPacks groups rows by RoleId and keeps scope fields', async () => {
  const orig = (RoleMethodAccess as any).Search;
  try {
    (RoleMethodAccess as any).Search = async () => [
      {
        Id: 'svc',
        RoleId: 'role_a',
        MetaServiceId: 'svc_1',
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: true,
        Source: 'manual',
      },
      {
        Id: 'model',
        RoleId: 'role_b',
        MetaServiceId: null,
        MetaModelId: 'model_1',
        MetaApplicationId: null,
        Allow: false,
        Source: 'manual',
      },
    ];
    const packs = await loadPermissionStateMethodPacks(['role_a', 'role_b']);
    expect((packs.methodRowsByRole.get('role_a') || []).map(r => String(r.Id))).toEqual(['svc']);
    expect((packs.methodRowsByRole.get('role_b') || []).map(r => String(r.Id))).toEqual(['model']);
  } finally {
    (RoleMethodAccess as any).Search = orig;
  }
});

test('rolesForCompanyKey keeps company-scoped roles off other company buckets', () => {
  const scopes = {
    global_role: { global: true, companies: [] as string[] },
    c1_role: { global: false, companies: ['c1'] },
  };
  expect(rolesForCompanyKey('*', ['global_role', 'c1_role'], scopes)).toEqual(['global_role']);
  expect(rolesForCompanyKey('c1', ['global_role', 'c1_role'], scopes)).toEqual(['global_role', 'c1_role']);
  expect(rolesForCompanyKey('c2', ['global_role', 'c1_role'], scopes)).toEqual(['global_role']);
});
