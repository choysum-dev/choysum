// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import Role from './role';
import User from './user/user';
import UserRole from './user_role';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';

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
    const message = cause instanceof Error ? cause.message : err instanceof Error ? err.message : String(err);
    return String(message || '');
  }
  throw new Error('expected throw');
}

test('Role create/update grant writes and SaveAuthz validation', async () => {
  const companies = await withPermissionGraphBypass(() =>
    Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any),
  );
  const mainId = String((companies as any)?.[0]?.Id || '').trim();
  expect(mainId.length > 0).toBe(true);

  const user = await withPermissionGraphBypass(() =>
    User.Create(
      {
        Username: uid('rcov'),
        PasswordHash: 'test',
        FirstName: 'R',
        LastName: 'C',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any,
    ),
  );
  const userId = String((user as any)?.Id || '').trim();

  const created = await Role.Create(
    {
      Name: uid('role'),
      Code: uid('RCOV'),
      IsActive: true,
      IsBuiltIn: false,
      UserGrants: [
        {
          UserId: userId,
          GrantAllCompanies: false,
          GrantCompanyId: mainId,
        },
      ],
    } as any,
    ['Id', 'UserGrants', 'AccessUiResourceIds'] as any,
  );
  const roleId = String((created as any)?.Id || '').trim();
  expect(roleId.length > 0).toBe(true);

  const many = await Role.CreateMany(
    [
      {
        Name: uid('role'),
        Code: uid('RCOVM'),
        IsActive: true,
        IsBuiltIn: false,
        UserGrants: { replace: [] },
      } as any,
    ],
    ['Id', 'UserGrants', 'AccessUiResourceIds'] as any,
  );
  expect(String((many[0] as any)?.Id || '').length > 0).toBe(true);

  const origCreate = (AuthzMutationModel as any).Create;
  (AuthzMutationModel as any).Create = async () => ({ Name: 'no-id' });
  try {
    const missingId = await expectThrows(() =>
      Role.Create(
        {
          Name: uid('noid'),
          Code: uid('RNOID'),
          IsActive: true,
          IsBuiltIn: false,
          AccessUiResourceIds: ['missing-resource'],
        } as any,
        ['Id'] as any,
      ),
    );
    expect(missingId.includes('without Id')).toBe(true);
  } finally {
    (AuthzMutationModel as any).Create = origCreate;
  }

  const updated = await Role.Update(['Id', '=', roleId] as any, { UserGrants: { create: [] } } as any, ['Id'] as any);
  expect(updated.length).toBe(1);

  const accessUpdated = await Role.Update(['Id', '=', roleId] as any, { AccessUiResourceIds: [] } as any, [
    'Id',
    'AccessUiResourceIds',
  ] as any);
  expect(accessUpdated.length).toBe(1);

  const grantWriteFailed = await expectThrows(() =>
    Role.UpdateById(
      roleId,
      { UserGrants: { create: [{ UserId: 'missing-user', GrantAllCompanies: true }] } } as any,
      ['Id'] as any,
    ),
  );
  expect(grantWriteFailed.length > 0).toBe(true);

  const multi = await expectThrows(() =>
    Role.Update(['IsActive', '=', true] as any, { UserGrants: [] } as any, ['Id'] as any),
  );
  expect(multi.includes('single record')).toBe(true);

  await Role.Update(['Id', '=', roleId] as any, { Description: 'access hydrate' } as any, [
    'Id',
    'AccessUiResourceIds',
  ] as any);
  await Role.UpdateById(roleId, { Description: 'grant browse' } as any, ['Id', 'AccessUiResourceIds'] as any);

  expect((await expectThrows(() => Role.SaveAuthz(null as any))).includes('payload')).toBe(true);
  expect((await expectThrows(() => Role.SaveAuthz({} as any))).includes('Values')).toBe(true);
  expect(
    (await expectThrows(() => Role.SaveAuthz({ Values: { Name: 'x' }, GapAction: 'later' } as any))).includes('GapAction'),
  ).toBe(true);

  const grants = await withPermissionGraphBypass(() =>
    UserRole.Search(['RoleId', '=', roleId] as any, { fields: ['Id'], limit: 10 } as any),
  );
  expect((grants || []).length > 0).toBe(true);
});
