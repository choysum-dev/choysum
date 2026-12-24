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

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};
  (globalThis as any).$choysum = root;
  return jsCtx;
}

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

function setIdentity(userId?: string): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.identity) jsCtx.identity = {};
  if (userId) jsCtx.identity.userId = userId;
  else delete jsCtx.identity.userId;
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

async function companyByCode(code: string): Promise<string> {
  const rows = await Company.Search(['Code', '=', code] as any, { fields: ['Id'], limit: 1 } as any);
  const id = String((rows as any)?.[0]?.Id || '').trim();
  if (!id) throw new Error(`${code} company missing`);
  return id;
}

async function grantRows(userId: string): Promise<Array<{ Id: string; RoleId: string; GrantCompanyId: string; GrantAllCompanies: boolean }>> {
  const rows = await withPermissionGraphBypass(async () =>
    UserRole.Search(['UserId', '=', userId] as any, {
      fields: ['Id', 'RoleId', 'GrantCompanyId', 'GrantAllCompanies'],
      limit: 50,
    } as any)
  );
  return (rows || []).map((row: any) => ({
    Id: String(row.Id || ''),
    RoleId: String(row.RoleId?.Id || row.RoleId || ''),
    GrantCompanyId: String(row.GrantCompanyId?.Id || row.GrantCompanyId || ''),
    GrantAllCompanies: row.GrantAllCompanies === true,
  }));
}

test('User.Browse Grants loads the user role grant collection', async () => {
  const mainId = await withPermissionGraphBypass(() => companyByCode('MAIN'));
  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('gcol'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'C',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const row = await User.Browse(user.Id, [{ Grants: ['Id', 'RoleId', 'GrantCompanyId', 'GrantAllCompanies'] }] as any);
    expect(Array.isArray((row as any).Grants)).toBe(true);
    expect(((row as any).Grants || []).length > 0).toBe(true);
  });
});

test('User.UpdateById Grants replaces a home-company grant in one write', async () => {
  const mainId = await withPermissionGraphBypass(() => companyByCode('MAIN'));
  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('greplace'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'R',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const before = await grantRows(String(user.Id));
    const home = before.find(row => row.GrantAllCompanies !== true && row.GrantCompanyId === mainId);
    expect(!!home?.Id).toBe(true);
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'replace', IsActive: true, IsSystem: false } as any,
      ['Id'] as any
    );
    await User.UpdateById(
      String(user.Id),
      {
        Grants: {
          delete: [{ Id: home!.Id }],
          create: [
            {
              UserId: { Id: user.Id },
              RoleId: { Id: role.Id },
              GrantAllCompanies: false,
              GrantCompanyId: mainId,
            },
          ],
        },
      } as any,
      ['Id'] as any
    );
    const after = await grantRows(String(user.Id));
    expect(after.some(row => row.Id === home!.Id)).toBe(false);
    expect(after.some(row => row.RoleId === String(role.Id) && row.GrantCompanyId === mainId)).toBe(true);
    const userRow = await User.Browse(user.Id, ['CompanyIds'] as any);
    expect(((userRow as any).CompanyIds || []).map(String).includes(mainId)).toBe(true);
  });
});

test('User.UpdateById Grants rejects emptying the home company and keeps the previous grants', async () => {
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
        CurrencyId: (main as any).CurrencyId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    return String(created.Id);
  });
  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId, childId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('ghome'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'H',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'home', IsActive: true, IsSystem: false } as any,
      ['Id'] as any
    );
    await UserRole.Create(
      {
        UserId: { Id: user.Id },
        RoleId: { Id: role.Id },
        GrantAllCompanies: false,
        GrantCompanyId: childId,
      } as any,
      ['Id'] as any
    );
    const before = await grantRows(String(user.Id));
    const homeIds = before.filter(row => row.GrantAllCompanies !== true && row.GrantCompanyId === mainId).map(row => row.Id);
    expect(homeIds.length > 0).toBe(true);
    const message = await expectThrows(() =>
      User.UpdateById(
        String(user.Id),
        { Grants: { delete: homeIds.map(Id => ({ Id })) } } as any,
        ['Id'] as any
      )
    );
    expect(message).toContain('Primary company must be included in the user company grants');
    const after = await grantRows(String(user.Id));
    expect(homeIds.every(id => after.some(row => row.Id === id))).toBe(true);
  });
});

test('interactive admin self-save rejects emptying MAIN grants with the home-company error', async () => {
  const mainId = await withPermissionGraphBypass(() => companyByCode('MAIN'));
  const companies = await withPermissionGraphBypass(async () =>
    Company.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Code', 'CurrencyId'], limit: 20 } as any)
  );
  const child = (companies || []).find((c: any) => String(c.Id) !== mainId);
  let childId = String(child?.Id || '').trim();
  if (!childId) {
    childId = await withPermissionGraphBypass(async () => {
      const created = await Company.Create(
        {
          Name: uid('SelfCo'),
          Code: uid('SC').slice(0, 8),
          Timezone: 'UTC',
          CurrencyId: (companies?.[0] as any)?.CurrencyId,
          IsActive: true,
        } as any,
        ['Id'] as any
      );
      return String(created.Id);
    });
  }
  const admin = await withPermissionGraphBypass(async () => {
    const rows = await User.Search(['Username', '=', 'admin'] as any, { fields: ['Id'], limit: 1, includeSystemUsers: true } as any);
    return String((rows as any)?.[0]?.Id || '').trim();
  });
  expect(admin.length > 0).toBe(true);
  const adminRole = await withPermissionGraphBypass(async () => {
    const rows = await Role.Search(['Code', '=', 'auth.admin'] as any, { fields: ['Id'], limit: 1 } as any);
    return String((rows as any)?.[0]?.Id || '').trim();
  });
  expect(adminRole.length > 0).toBe(true);

  const before = await grantRows(admin);
  if (!before.some(row => row.GrantAllCompanies !== true && row.GrantCompanyId === childId)) {
    await withPermissionGraphBypass(async () => {
      await UserRole.Create(
        {
          UserId: { Id: admin },
          RoleId: { Id: adminRole },
          GrantAllCompanies: false,
          GrantCompanyId: childId,
        } as any,
        ['Id'] as any
      );
    });
  }
  const seeded = await grantRows(admin);
  const homeIds = seeded.filter(row => row.GrantAllCompanies !== true && row.GrantCompanyId === mainId).map(row => row.Id);
  expect(homeIds.length > 0).toBe(true);

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId, childId] } as any, async () => {
    setIdentity(admin);
    const jsCtx = ensureRequestContext();
    jsCtx.req = { depth: 0 };
    delete (jsCtx as any)[RR_CACHE_KEY];
    delete (jsCtx as any)[FR_CACHE_KEY];
    const message = await expectThrows(() =>
      User.UpdateById(
        admin,
        { Grants: { delete: homeIds.map(Id => ({ Id })) } } as any,
        ['Id', 'Username', { Grants: ['Id', 'RoleId', 'GrantCompanyId', 'GrantAllCompanies'] }] as any
      )
    );
    expect(message).toContain('Primary company must be included in the user company grants');
    setIdentity();
    const after = await grantRows(admin);
    expect(homeIds.every(id => after.some(row => row.Id === id))).toBe(true);
  });
});

test('interactive User.UpdateById Grants rejects a user with no company grants', async () => {
  const mainId = await withPermissionGraphBypass(() => companyByCode('MAIN'));
  const admin = await withPermissionGraphBypass(async () => {
    const rows = await User.Search(['Username', '=', 'admin'] as any, { fields: ['Id'], limit: 1, includeSystemUsers: true } as any);
    return String((rows as any)?.[0]?.Id || '').trim();
  });
  expect(admin.length > 0).toBe(true);

  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('gempty'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'E',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const before = await grantRows(String(user.Id));
    expect(before.length > 0).toBe(true);
    setIdentity(admin);
    const jsCtx = ensureRequestContext();
    jsCtx.req = { depth: 0 };
    const message = await expectThrows(() =>
      User.UpdateById(String(user.Id), { Grants: [] } as any, ['Id'] as any)
    );
    expect(message.includes('company grant') || message.includes('Primary company')).toBe(true);
    setIdentity();
    const after = await grantRows(String(user.Id));
    expect(after.length).toBe(before.length);
  });
});

test('Role.UpdateById UserGrants writes a company grant with the role save', async () => {
  const mainId = await withPermissionGraphBypass(() => companyByCode('MAIN'));
  await withModelContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('grole'),
        PasswordHash: 'test',
        FirstName: 'G',
        LastName: 'O',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const role = await Role.Create(
      { Name: uid('role'), Code: uid('ROLE'), Description: 'role grants', IsActive: true, IsSystem: false } as any,
      ['Id'] as any
    );
    await Role.UpdateById(
      String(role.Id),
      {
        UserGrants: {
          create: [
            {
              UserId: { Id: user.Id },
              RoleId: { Id: role.Id },
              GrantAllCompanies: false,
              GrantCompanyId: mainId,
            },
          ],
        },
      } as any,
      ['Id'] as any
    );
    const after = await grantRows(String(user.Id));
    expect(after.some(row => row.RoleId === String(role.Id) && row.GrantCompanyId === mainId)).toBe(true);
  });
});
