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

test('User.CompanyIds is computed from company grants and ignores global grants', async () => {
  const companies = await withPermissionGraphBypass(async () =>
    Company.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Code'], limit: 20 } as any)
  );
  const main = (companies || []).find((c: any) => String(c.Code) === 'MAIN') || companies?.[0];
  const other = (companies || []).find((c: any) => String(c.Id) !== String(main?.Id));
  const mainId = String(main?.Id || '').trim();
  expect(mainId.length > 0).toBe(true);

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('cids'),
        PasswordHash: 'test',
        FirstName: 'C',
        LastName: 'I',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const afterCreate = await User.Browse(user.Id, ['CompanyIds'] as any);
    expect(((afterCreate as any).CompanyIds || []).includes(mainId)).toBe(true);

    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'compute', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    await UserRole.Create(
      { UserId: { Id: user.Id }, RoleId: { Id: role.Id }, GrantAllCompanies: true } as any,
      ['Id'] as any
    );
    const afterGlobal = await User.Browse(user.Id, ['CompanyIds'] as any);
    const ids = ((afterGlobal as any).CompanyIds || []).map(String);
    expect(ids.includes(mainId)).toBe(true);
    if (other?.Id) {
      expect(ids.includes(String(other.Id))).toBe(false);
      await UserRole.Create(
        {
          UserId: { Id: user.Id },
          RoleId: { Id: role.Id },
          GrantAllCompanies: false,
          GrantCompanyId: String(other.Id),
        } as any,
        ['Id'] as any
      );
      const afterChild = await User.Browse(user.Id, ['CompanyIds'] as any);
      expect(((afterChild as any).CompanyIds || []).map(String).includes(String(other.Id))).toBe(true);
    }
  });
});

test('User.CompanyIds ignores global grants and keeps the home company when only a child is enabled', async () => {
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
        Name: uid('ChildCo'),
        Code: uid('CH').slice(0, 8),
        Timezone: 'UTC',
        CurrencyId: String((main as any).CurrencyId?.Id || (main as any).CurrencyId || ''),
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    return String(created.Id);
  });

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId, childId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('home'),
        PasswordHash: 'test',
        FirstName: 'H',
        LastName: 'M',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'home', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    await UserRole.Create(
      { UserId: { Id: user.Id }, RoleId: { Id: role.Id }, GrantAllCompanies: true } as any,
      ['Id'] as any
    );
    const afterGlobalOnly = await User.Browse(user.Id, ['CompanyIds'] as any);
    expect(((afterGlobalOnly as any).CompanyIds || []).map(String).includes(mainId)).toBe(true);

    await UserRole.Create(
      {
        UserId: { Id: user.Id },
        RoleId: { Id: role.Id },
        GrantAllCompanies: false,
        GrantCompanyId: childId,
      } as any,
      ['Id'] as any
    );
    await User.UpdateById(user.Id, { ActiveCompanyId: childId, EnabledCompanyIds: [childId] } as any, ['Id'] as any);
    const enabledChild = await User.Browse(user.Id, ['CompanyIds', 'EnabledCompanyIds'] as any);
    const ids = ((enabledChild as any).CompanyIds || []).map(String);
    expect(ids.includes(mainId)).toBe(true);
    expect(ids.includes(childId)).toBe(true);
  });
});

test('User.CompanyId update fails when the new home company has no company grant', async () => {
  const companies = await withPermissionGraphBypass(async () =>
    Company.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Code'], limit: 20 } as any)
  );
  const main = (companies || []).find((c: any) => String(c.Code) === 'MAIN') || companies?.[0];
  const other = (companies || []).find((c: any) => String(c.Id) !== String(main?.Id));
  const mainId = String(main?.Id || '').trim();
  expect(mainId.length > 0).toBe(true);
  if (!other?.Id) return;

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('prim'),
        PasswordHash: 'test',
        FirstName: 'P',
        LastName: 'R',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    let threw = false;
    try {
      await User.UpdateById(user.Id, { CompanyId: String(other.Id) } as any, ['Id'] as any);
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });
});

test('global auth.admin grant expands CompanyIds to every active company', async () => {
  const companies = await withPermissionGraphBypass(async () =>
    Company.Search(['IsActive', '=', true] as any, { fields: ['Id'], limit: 50 } as any)
  );
  const activeIds = (companies || []).map((c: any) => String(c.Id || '').trim()).filter(Boolean);
  expect(activeIds.length > 0).toBe(true);

  const admin = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'admin'] as any, {
      fields: ['Id', 'CompanyIds'],
      includeSystemUsers: true,
      limit: 1,
    } as any)
  );
  const ids = (((admin as any)?.[0]?.CompanyIds || []) as unknown[]).map(String);
  for (const id of activeIds) {
    expect(ids.includes(id)).toBe(true);
  }
});

test('ordinary global grants still do not expand CompanyIds', async () => {
  const companies = await withPermissionGraphBypass(async () =>
    Company.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Code'], limit: 20 } as any)
  );
  const main = (companies || []).find((c: any) => String(c.Code) === 'MAIN') || companies?.[0];
  const other = (companies || []).find((c: any) => String(c.Id) !== String(main?.Id));
  const mainId = String(main?.Id || '').trim();
  expect(mainId.length > 0).toBe(true);
  if (!other?.Id) return;

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('gadmin'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'A',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'ordinary global', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    await UserRole.Create(
      { UserId: { Id: user.Id }, RoleId: { Id: role.Id }, GrantAllCompanies: true } as any,
      ['Id'] as any
    );
    const after = await User.Browse(user.Id, ['CompanyIds'] as any);
    const ids = ((after as any).CompanyIds || []).map(String);
    expect(ids.includes(mainId)).toBe(true);
    expect(ids.includes(String(other.Id))).toBe(false);
  });
});

test('choybot system user can omit company and grants', async () => {
  const rows = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'choybot'] as any, { fields: ['Id', 'Username', 'CompanyId', 'CompanyIds'], includeSystemUsers: true, limit: 1 } as any)
  );
  const bot = (rows as any)?.[0];
  expect(String(bot?.Username || '')).toBe('choybot');
});
