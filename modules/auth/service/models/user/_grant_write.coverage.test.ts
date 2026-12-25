// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';
import Role from '../role';
import User from './user';
import UserRole from '../user_role';
import { applyRoleGrants, applyUserGrants } from './_grant_write';
import {
  assertCanMutateGrant,
  assertHomeCompanyStillGranted,
  userVisibilityCondition,
} from './_grant_acl';
import { withContext } from '@/core/service/api/context';

const Company = createServiceByModel<typeof CompanyModel>('base.Company');

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

async function expectThrows(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (err: any) {
    const cause = err?.cause;
    const message = cause instanceof Error ? cause.message : err instanceof Error ? err.message : String(err?.message || err);
    return String(message || '');
  }
  throw new Error('expected throw');
}

test('grant write replace/patch and visibility helpers', async () => {
  const companies = await withPermissionGraphBypass(() =>
    Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any),
  );
  const mainId = String((companies as any)?.[0]?.Id || '').trim();
  const user = await withPermissionGraphBypass(() =>
    User.Create(
      {
        Username: uid('gcov'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'W',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any,
    ),
  );
  const userId = String((user as any)?.Id || '').trim();
  const role = await withPermissionGraphBypass(() =>
    Role.Create(
      { Name: uid('role'), Code: uid('GCOV'), IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any,
    ),
  );
  const roleId = String((role as any)?.Id || '').trim();

  expect(await applyUserGrants('', [])).toEqual([]);
  expect(await applyRoleGrants('', [])).toEqual([]);

  await withPermissionGraphBypass(() =>
    applyUserGrants(userId, {
      replace: [{ RoleId: roleId, GrantAllCompanies: false, GrantCompanyId: mainId }],
    }),
  );
  const rows = await withPermissionGraphBypass(() =>
    UserRole.Search(['UserId', '=', userId] as any, {
      fields: ['Id', 'RoleId', 'GrantCompanyId', 'GrantAllCompanies'],
      limit: 20,
    } as any),
  );
  const grantId = String((rows || []).find((row: any) => String(row.RoleId?.Id || row.RoleId) === roleId)?.Id || '');
  expect(grantId.length > 0).toBe(true);

  await withPermissionGraphBypass(() =>
    applyUserGrants(userId, {
      replace: [{ Id: grantId, RoleId: roleId, GrantAllCompanies: false, GrantCompanyId: mainId }],
    }),
  );
  await withPermissionGraphBypass(() =>
    applyUserGrants(userId, {
      replace: [{ Id: grantId, RoleId: roleId, GrantAllCompanies: true }],
    }),
  );
  await withPermissionGraphBypass(() =>
    applyUserGrants(userId, {
      update: [{ Id: grantId, RoleId: roleId, GrantAllCompanies: true }],
    }),
  );
  await withPermissionGraphBypass(() =>
    applyRoleGrants(roleId, {
      update: [{ Id: grantId, UserId: userId, GrantAllCompanies: false, GrantCompanyId: mainId }],
    }),
  );
  const origDelete = UserRole.Delete.bind(UserRole);
  (UserRole as any).Delete = async () => 0;
  try {
    const missingDelete = await expectThrows(() =>
      withPermissionGraphBypass(() => applyUserGrants(userId, { delete: [grantId] })),
    );
    expect(missingDelete.length > 0).toBe(true);
  } finally {
    (UserRole as any).Delete = origDelete;
  }

  await withPermissionGraphBypass(() => applyUserGrants(userId, null));
  expect((await expectThrows(() => applyUserGrants(userId, 'bad'))).includes('list or a create/update/delete')).toBe(true);
  await withPermissionGraphBypass(() =>
    applyUserGrants(userId, {
      replace: [{ RoleId: roleId, GrantAllCompanies: false, GrantCompanyId: mainId }],
    }),
  );

  const homeless = await withPermissionGraphBypass(() =>
    User.Create(
      {
        Username: uid('ghome'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'H',
        IsActive: true,
      } as any,
      ['Id'] as any,
    ),
  );
  const homelessId = String((homeless as any)?.Id || '').trim();
  expect((await expectThrows(() => assertHomeCompanyStillGranted(homelessId))).length > 0).toBe(true);

  const jsCtx = ((globalThis as any).$choysum.request.context ||= {});
  const prevIdentity = jsCtx.identity;
  const prevReq = jsCtx.req;
  jsCtx.identity = { userId };
  jsCtx.req = { depth: 0 };
  try {
    await withContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
      const denied = await expectThrows(() =>
        assertCanMutateGrant({ grantAllCompanies: false, grantCompanyId: 'other-company' }),
      );
      expect(denied.length > 0).toBe(true);
      await assertHomeCompanyStillGranted(userId);
      const visibility = await userVisibilityCondition();
      expect(visibility != null).toBe(true);
    });
    await withContext({ activeCompanyId: '', enabledCompanyIds: [] } as any, async () => {
      const visibility = await userVisibilityCondition();
      expect(visibility).toEqual(['Id', '=', userId]);
    });
  } finally {
    jsCtx.identity = prevIdentity;
    jsCtx.req = prevReq;
  }
});
