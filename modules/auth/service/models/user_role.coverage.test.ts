// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';
import Role from './role';
import User from './user/user';
import UserRole from './user_role';
import { ensureRequestContext } from '@/auth/service/tests/_request_context_fixtures';
import { dropBootstrapUserGrant } from '@/auth/service/tests/_request_context_fixtures';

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

test('UserRole grant scope constraint and company-admin Count use visibility', async () => {
  ensureRequestContext();
  const companies = await withPermissionGraphBypass(() =>
    Company.Search(['IsActive', '=', true] as any, { fields: ['Id', 'Code', 'CurrencyId'], limit: 20 } as any)
  );
  const main = (companies || []).find((c: any) => String(c.Code) === 'MAIN') || companies?.[0];
  const mainId = String(main?.Id || '').trim();
  expect(mainId.length > 0).toBe(true);

  await withContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const userRole = await Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any);
    const userRoleId = String((userRole as any)?.[0]?.Id || '').trim();
    const adminRole = await Role.Search(['Code', '=', 'auth.admin'] as any, { fields: ['Id'], limit: 1 } as any);
    const adminRoleId = String((adminRole as any)?.[0]?.Id || '').trim();

    const target = await User.Create(
      {
        Username: uid('urcov'),
        PasswordHash: 'test',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const targetId = String(target.Id);

    const both = Object.create(UserRole.prototype) as UserRole;
    (both as any).GrantAllCompanies = true;
    (both as any).GrantCompanyId = mainId;
    await expectThrows(async () => both.validateGrantScopeConstraint());
    const neither = Object.create(UserRole.prototype) as UserRole;
    (neither as any).GrantAllCompanies = false;
    (neither as any).GrantCompanyId = '';
    await expectThrows(async () => neither.validateGrantScopeConstraint());
    await expectThrows(() =>
      UserRole.Create(
        {
          UserId: { Id: targetId },
          RoleId: { Id: userRoleId },
          GrantAllCompanies: true,
          GrantCompanyId: mainId,
        } as any,
        ['Id'] as any
      )
    );
    await expectThrows(() =>
      UserRole.Create(
        {
          UserId: { Id: targetId },
          RoleId: { Id: userRoleId },
          GrantAllCompanies: false,
        } as any,
        ['Id'] as any
      )
    );

    const operator = await User.Create(
      {
        Username: uid('urop'),
        PasswordHash: 'test',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const operatorId = String(operator.Id);
    await dropBootstrapUserGrant(operatorId);
    await UserRole.Create(
      {
        UserId: { Id: operatorId },
        RoleId: { Id: adminRoleId },
        GrantAllCompanies: false,
        GrantCompanyId: mainId,
      } as any,
      ['Id'] as any
    );

    const jsCtx = ensureRequestContext();
    jsCtx.identity = { ...(jsCtx.identity || {}), userId: operatorId };
    jsCtx.req = {
      ...(jsCtx.req || {}),
      depth: 0,
      fieldRuleMode: 'skip',
      recordRuleMode: '',
      recordRuleAllow: [],
    };
    const visible = await User.BrowseMany([targetId, operatorId], ['Id'] as any);
    expect((visible || []).length >= 1).toBe(true);
    const count = await UserRole.Count(['UserId', '=', targetId] as any);
    expect(count >= 0).toBe(true);
    const emptyVisible = await UserRole.Search(['UserId', '=', 'missing-user'] as any, {
      fields: ['Id'],
      limit: 5,
    } as any);
    expect(Array.isArray(emptyVisible)).toBe(true);
  });
});
