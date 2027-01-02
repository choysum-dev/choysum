// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import User from '@/auth/service/models/user/user';
import Role from '@/auth/service/models/role';
import UserRole from '@/auth/service/models/user_role';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';

const Company = createServiceByModel<typeof CompanyModel>('base.Company');

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

async function expectThrows(fn: () => Promise<unknown>): Promise<void> {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  expect(threw).toBe(true);
}

async function mainCompanyId(): Promise<string> {
  const rows = await Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any);
  const id = String((rows as any)?.[0]?.Id || '').trim();
  if (!id) throw new Error('MAIN company missing');
  return id;
}

test('UserRole grant scope: company grant requires a company and rejects global+company together', async () => {
  const companyId = await withPermissionGraphBypass(mainCompanyId);
  await withModelContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('g'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'R',
        CompanyId: companyId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'grant', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );

    await expectThrows(() =>
      UserRole.Create({ UserId: { Id: user.Id }, RoleId: { Id: role.Id }, GrantAllCompanies: false } as any, ['Id'] as any)
    );
    await expectThrows(() =>
      UserRole.Create(
        {
          UserId: { Id: user.Id },
          RoleId: { Id: role.Id },
          GrantAllCompanies: true,
          GrantCompanyId: companyId,
        } as any,
        ['Id'] as any
      )
    );
    await expectThrows(() =>
      UserRole.Create({ UserId: { Id: user.Id }, RoleId: { Id: role.Id } } as any, ['Id'] as any)
    );
  });
});

test('UserRole grant scope: live uniqueness for company and global grants; soft-delete frees the slot', async () => {
  const companyId = await withPermissionGraphBypass(mainCompanyId);
  await withModelContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('u'),
        PasswordHash: 'test',
        FirstName: 'U',
        LastName: 'N',
        CompanyId: companyId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'uniq', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    const first = await UserRole.Create(
      {
        UserId: { Id: user.Id },
        RoleId: { Id: role.Id },
        GrantAllCompanies: false,
        GrantCompanyId: companyId,
      } as any,
      ['Id'] as any
    );
    await expectThrows(() =>
      UserRole.Create(
        {
          UserId: { Id: user.Id },
          RoleId: { Id: role.Id },
          GrantAllCompanies: false,
          GrantCompanyId: companyId,
        } as any,
        ['Id'] as any
      )
    );
    await UserRole.DeleteById(String(first.Id));
    const again = await UserRole.Create(
      {
        UserId: { Id: user.Id },
        RoleId: { Id: role.Id },
        GrantAllCompanies: false,
        GrantCompanyId: companyId,
      } as any,
      ['Id'] as any
    );
    expect(String(again.Id || '').length > 0).toBe(true);

    const global = await UserRole.Create(
      { UserId: { Id: user.Id }, RoleId: { Id: role.Id }, GrantAllCompanies: true } as any,
      ['Id'] as any
    );
    await expectThrows(() =>
      UserRole.Create({ UserId: { Id: user.Id }, RoleId: { Id: role.Id }, GrantAllCompanies: true } as any, ['Id'] as any)
    );
    expect(String(global.Id || '').length > 0).toBe(true);
  });
});

test('UserRole grant scope: a company grant can name a company outside the operator enabled set', async () => {
  const companies = await withPermissionGraphBypass(async () =>
    Company.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Code', 'CurrencyId'], limit: 20 } as any)
  );
  const main = (companies || []).find((c: any) => String(c.Code) === 'MAIN') || companies?.[0];
  const mainId = String(main?.Id || '').trim();
  expect(mainId.length > 0).toBe(true);

  const childId = await withPermissionGraphBypass(async () => {
    const existing = (companies || []).find((c: any) => String(c.Id) !== mainId);
    if (existing?.Id) return String(existing.Id);
    const created = await Company.Create(
      {
        Name: uid('GrantCo'),
        Code: uid('GC').slice(0, 8),
        Timezone: 'UTC',
        CurrencyId: String((main as any).CurrencyId?.Id || (main as any).CurrencyId || ''),
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    return String(created.Id);
  });

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('open'),
        PasswordHash: 'test',
        FirstName: 'O',
        LastName: 'P',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'open company', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    const grant = await UserRole.Create(
      {
        UserId: { Id: user.Id },
        RoleId: { Id: role.Id },
        GrantAllCompanies: false,
        GrantCompanyId: childId,
      } as any,
      ['Id'] as any
    );
    expect(String(grant.Id || '').length > 0).toBe(true);
    const browsed = await User.Browse(user.Id, ['CompanyIds'] as any);
    expect(((browsed as any).CompanyIds || []).map(String).includes(childId)).toBe(true);
  });
});

test('UserRole grant scope: auth.admin is subject to the same live uniqueness rules', async () => {
  const companyId = await withPermissionGraphBypass(mainCompanyId);
  await withModelContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('adm'),
        PasswordHash: 'test',
        FirstName: 'A',
        LastName: 'D',
        CompanyId: companyId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const adminRoles = await Role.Search(['Code', '=', 'auth.admin'] as any, { fields: ['Id'], limit: 1 } as any);
    const roleId = String((adminRoles as any)?.[0]?.Id || '').trim();
    expect(roleId.length > 0).toBe(true);

    await UserRole.Create(
      {
        UserId: { Id: user.Id },
        RoleId: { Id: roleId },
        GrantAllCompanies: false,
        GrantCompanyId: companyId,
      } as any,
      ['Id'] as any
    );
    await expectThrows(() =>
      UserRole.Create(
        {
          UserId: { Id: user.Id },
          RoleId: { Id: roleId },
          GrantAllCompanies: false,
          GrantCompanyId: companyId,
        } as any,
        ['Id'] as any
      )
    );
    await UserRole.Create(
      { UserId: { Id: user.Id }, RoleId: { Id: roleId }, GrantAllCompanies: true } as any,
      ['Id'] as any
    );
    await expectThrows(() =>
      UserRole.Create(
        { UserId: { Id: user.Id }, RoleId: { Id: roleId }, GrantAllCompanies: true } as any,
        ['Id'] as any
      )
    );
  });
});
