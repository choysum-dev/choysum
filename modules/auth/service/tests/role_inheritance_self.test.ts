// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Role from '@/auth/service/models/role';
import RoleInheritance from '@/auth/service/models/role_inheritance';
import { AuthErrCode, isAuthError } from '@/auth/service/error';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { ensureRequestContext, resetRequestContext, uid } from '@/auth/service/tests/_request_context_fixtures';

function allowAuthzWrites(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.req = {
    ...(jsCtx.req || {}),
    depth: 0,
    fieldRuleMode: 'skip',
    recordRuleMode: 'skip',
  };
  if (!jsCtx.identity) jsCtx.identity = {};
}

async function createRole(codePrefix: string): Promise<string> {
  const created = await Role.Create(
    {
      Name: uid('role'),
      Code: uid(codePrefix),
      Description: 'inheritance self-guard',
      IsActive: true,
      IsBuiltIn: false,
    } as any,
    ['Id'] as any,
  );
  return String((created as any)?.Id || '').trim();
}

test('RoleInheritance: Create rejects parent and child pointing to the same role', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    allowAuthzWrites();
    const roleId = await createRole('INH_SELF');
    let err: unknown;
    try {
      await RoleInheritance.Create(
        {
          ParentRoleId: { Id: roleId } as any,
          ChildRoleId: { Id: roleId } as any,
        } as any,
        ['Id'] as any,
      );
    } catch (e) {
      err = e;
    }
    expect(isAuthError(err)).toBe(true);
    expect((err as { code?: string }).code).toBe(AuthErrCode.VALIDATION_FAILED);
    expect(String((err as { message?: string }).message || '')).toMatch(/cannot inherit itself/i);
  });
});

test('RoleInheritance: UpdateById rejects self-inheritance when both sides are set', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    allowAuthzWrites();
    const parent = await createRole('INH_P');
    const child = await createRole('INH_C');
    const edge = await RoleInheritance.Create(
      {
        ParentRoleId: { Id: parent } as any,
        ChildRoleId: { Id: child } as any,
      } as any,
      ['Id'] as any,
    );
    const edgeId = String((edge as any)?.Id || '').trim();
    expect(edgeId).toBeTruthy();

    let err: unknown;
    try {
      await RoleInheritance.UpdateById(
        edgeId,
        {
          ParentRoleId: { Id: child } as any,
          ChildRoleId: { Id: child } as any,
        } as any,
        ['Id'] as any,
      );
    } catch (e) {
      err = e;
    }
    expect(isAuthError(err)).toBe(true);
    expect((err as { code?: string }).code).toBe(AuthErrCode.VALIDATION_FAILED);
  });
});

test('RoleInheritance: CreateMany rejects self-inheritance in any row', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    allowAuthzWrites();
    const roleId = await createRole('INH_CM');
    let err: unknown;
    try {
      await RoleInheritance.CreateMany(
        [
          {
            ParentRoleId: { Id: roleId } as any,
            ChildRoleId: { Id: roleId } as any,
          },
        ] as any,
        ['Id'] as any,
      );
    } catch (e) {
      err = e;
    }
    expect(isAuthError(err)).toBe(true);
    expect((err as { code?: string }).code).toBe(AuthErrCode.VALIDATION_FAILED);
  });
});

test('RoleInheritance: Update rejects self when only ParentRoleId is patched to match ChildRoleId', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    allowAuthzWrites();
    const parent = await createRole('INH_P3');
    const child = await createRole('INH_C3');
    const edge = await RoleInheritance.Create(
      {
        ParentRoleId: { Id: parent } as any,
        ChildRoleId: { Id: child } as any,
      } as any,
      ['Id'] as any,
    );
    const edgeId = String((edge as any)?.Id || '').trim();

    let err: unknown;
    try {
      await RoleInheritance.Update(
        ['Id', '=', edgeId] as any,
        { ParentRoleId: { Id: child } as any } as any,
        ['Id'] as any,
      );
    } catch (e) {
      err = e;
    }
    expect(isAuthError(err)).toBe(true);
    expect((err as { code?: string }).code).toBe(AuthErrCode.VALIDATION_FAILED);
  });
});

test('RoleInheritance: UpdateById allows rewriting both sides to distinct roles', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    allowAuthzWrites();
    const parent = await createRole('INH_OK_P');
    const child = await createRole('INH_OK_C');
    const other = await createRole('INH_OK_O');
    const edge = await RoleInheritance.Create(
      {
        ParentRoleId: { Id: parent } as any,
        ChildRoleId: { Id: child } as any,
      } as any,
      ['Id'] as any,
    );
    const edgeId = String((edge as any)?.Id || '').trim();
    const updated = await RoleInheritance.UpdateById(
      edgeId,
      {
        ParentRoleId: { Id: other } as any,
        ChildRoleId: { Id: child } as any,
      } as any,
      ['Id', 'ParentRoleId', 'ChildRoleId'] as any,
    );
    expect(String((updated as any)?.Id || '').trim()).toBe(edgeId);
  });
});

test('RoleInheritance: UpdateById rejects self when only ChildRoleId is patched to match ParentRoleId', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    allowAuthzWrites();
    const parent = await createRole('INH_P2');
    const child = await createRole('INH_C2');
    const edge = await RoleInheritance.Create(
      {
        ParentRoleId: { Id: parent } as any,
        ChildRoleId: { Id: child } as any,
      } as any,
      ['Id'] as any,
    );
    const edgeId = String((edge as any)?.Id || '').trim();

    let err: unknown;
    try {
      await RoleInheritance.UpdateById(edgeId, { ChildRoleId: { Id: parent } as any } as any, ['Id'] as any);
    } catch (e) {
      err = e;
    }
    expect(isAuthError(err)).toBe(true);
    expect((err as { code?: string }).code).toBe(AuthErrCode.VALIDATION_FAILED);
  });
});