// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createServiceByModel } from '@/core/service/rpc';
import { withContext } from '@/core/service/api/context';
import type CompanyModel from '@/base/service/models/company';
import type CurrencyModel from '@/base/service/models/currency';
import Partner from '@/partner/service/models/partner';

const Company = createServiceByModel<typeof CompanyModel>('base.Company');
const Currency = createServiceByModel<typeof CurrencyModel>('base.Currency');

let seq = 0;
function uid(prefix: string): string {
  seq += 1;
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}_${seq}`;
}

async function ensureCompanyId(): Promise<string> {
  const currencyRows = await Currency.Search([] as any, { fields: ['Id'] as any, limit: 1 } as any);
  const currencyId = currencyRows?.[0]?.Id ? String((currencyRows[0] as any).Id) : undefined;
  const created = await Company.Create(
    {
      Name: uid('PartnerCo'),
      Code: `${seq}${uid('PC')}`.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16).toUpperCase(),
      Timezone: 'UTC',
      CurrencyId: currencyId,
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  const companyId = String((created as any).Id);
  await admitAdminToCompany(companyId);
  return companyId;
}

async function admitAdminToCompany(companyId: string): Promise<void> {
  const { withPermissionGraphBypass } = await import('@/core/service/api/authz_bypass');
  const User = createServiceByModel<any>('auth.User');
  const Role = createServiceByModel<any>('auth.Role');
  const UserRole = createServiceByModel<any>('auth.UserRole');
  await withPermissionGraphBypass(async () => {
    const admins = (await User.Search(['Username', '=', 'admin'] as any, { fields: ['Id'] as any, limit: 1 } as any)) as any[];
    const adminId = String(admins?.[0]?.Id || '').trim();
    const roles = (await Role.Search(['Code', '=', 'auth.admin'] as any, { fields: ['Id'] as any, limit: 1 } as any)) as any[];
    const roleId = String(roles?.[0]?.Id || '').trim();
    if (!adminId || !roleId) throw new Error('bootstrap admin grant fixture missing');
    const existing = await UserRole.Search(
      {
        And: [
          ['UserId', '=', adminId],
          ['RoleId', '=', roleId],
          ['GrantAllCompanies', '=', false],
          ['GrantCompanyId', '=', companyId],
        ],
      } as any,
      { fields: ['Id'] as any, limit: 1 } as any
    );
    if (Array.isArray(existing) && existing.length > 0) return;
    const mainRows = await Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'] as any, limit: 1 } as any);
    const mainId = String(mainRows?.[0]?.Id || '').trim();
    const enabled = Array.from(new Set([mainId, companyId].filter(Boolean)));
    await withContext({ activeCompanyId: companyId, enabledCompanyIds: enabled } as any, async () => {
      await UserRole.Create(
        {
          UserId: { Id: adminId },
          RoleId: { Id: roleId },
          GrantAllCompanies: false,
          GrantCompanyId: companyId,
        } as any,
        ['Id'] as any
      );
    });
  });
}

function withCompany<T>(companyId: string, fn: () => Promise<T>): Promise<T> {
  return Promise.resolve(withContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, fn));
}

test('partner.Partner FindOrCreate is keyed by Code within the session company', async () => {
  const companyId = await ensureCompanyId();
  const code = uid('PCODE').replace(/[^a-zA-Z0-9]/g, '').slice(0, 20).toUpperCase() || 'PCODE';

  const created = await withCompany(companyId, () => Partner.FindOrCreate({ Code: code.toLowerCase(), Name: 'Acme' }));
  expect(created.Created).toBe(true);
  expect(created.PartnerId).not.toBe('');

  const again = await withCompany(companyId, () => Partner.FindOrCreate({ Code: code }));
  expect(again.Created).toBe(false);
  expect(again.PartnerId).toBe(created.PartnerId);
});

test('partner.Partner NameCreate derives a company-unique code', async () => {
  const companyId = await ensureCompanyId();
  const first = await withCompany(companyId, () => Partner.NameCreate('Northwind', undefined, { returnFields: ['Id'] }));
  const second = await withCompany(companyId, () => Partner.NameCreate('Northwind', undefined, { returnFields: ['Id'] }));
  expect(String((first as any).Id || '')).not.toBe('');
  expect(String((second as any).Id || '')).not.toBe('');
  expect(String((second as any).Id)).not.toBe(String((first as any).Id));
});

test('partner.Partner NameCreate allocates beyond five collisions', async () => {
  const companyId = await ensureCompanyId();
  const ids: string[] = [];
  await withCompany(companyId, async () => {
    for (let i = 0; i < 7; i++) {
      const row = await Partner.NameCreate('Acme', undefined, { returnFields: ['Id', 'Code'] });
      ids.push(String((row as any).Id));
    }
  });
  expect(new Set(ids).size).toBe(7);
});
