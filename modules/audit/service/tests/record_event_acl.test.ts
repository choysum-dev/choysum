// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { dial } from '@/core/service/orm/model/model_pool';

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

function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = { depth: 0, fieldRuleMode: 'skip', recordRuleMode: 'skip' };
  jsCtx.identity = {};
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

test('auth.user CheckMethodAccess allows SearchByRecord and denies Search/Browse/Create/Append/Copy', async () => {
  resetRequestContext();
  const User = dial('auth.User') as any;
  const Role = dial('auth.Role') as any;
  const UserRole = dial('auth.UserRole') as any;

  const adminRows = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'admin'], { fields: ['Id', 'CompanyId'], limit: 1 })
  );
  const companyId = String(adminRows?.[0]?.CompanyId || '').trim();
  if (!companyId) throw new Error('bootstrap admin company not found');

  const out = await withModelContext(
    { activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any,
    async () => {
      const created = await withPermissionGraphBypass(async () =>
        User.Create(
          {
            Username: uid('audacl'),
            PasswordHash: 'test',
            FirstName: 'A',
            LastName: 'U',
            CompanyId: companyId,
            CompanyIds: [companyId],
            IsActive: true,
          },
          ['Id']
        )
      );
      const userId = String(created?.Id || '').trim();
      const roleRows = await withPermissionGraphBypass(async () =>
        Role.Search(['Code', '=', 'auth.user'], { fields: ['Id'], limit: 1 })
      );
      const roleId = String(roleRows?.[0]?.Id || '').trim();
      if (!userId || !roleId) throw new Error('auth.user fixture failed');
      await withPermissionGraphBypass(async () =>
        UserRole.Create(
          { UserId: { Id: userId }, RoleId: { Id: roleId }, GrantAllCompanies: true },
          ['Id']
        )
      );

      const jsCtx = ensureRequestContext();
      jsCtx.identity = { userId, tokenId: 'tok', userVersion: 1, permStateVersion: 1 };
      jsCtx.req = { depth: 0, fieldRuleMode: '', recordRuleMode: '' };

      async function allowed(service: string): Promise<boolean> {
        const result = await User.CheckMethodAccess({
          CompanyId: companyId,
          ServiceFullName: service,
        });
        return result?.allowed === true;
      }

      return {
        searchByRecord: await allowed('/audit.RecordEvent/SearchByRecord'),
        search: await allowed('/audit.RecordEvent/Search'),
        browse: await allowed('/audit.RecordEvent/Browse'),
        create: await allowed('/audit.RecordEvent/Create'),
        append: await allowed('/audit.RecordEvent/Append'),
        copy: await allowed('/audit.RecordEvent/Copy'),
      };
    },
    { merge: false }
  );

  try {
    expect(out.searchByRecord).toBe(true);
    expect(out.search).toBe(false);
    expect(out.browse).toBe(false);
    expect(out.create).toBe(false);
    expect(out.append).toBe(false);
    expect(out.copy).toBe(false);
  } finally {
    resetRequestContext();
  }
});
