// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createServiceByModel } from '@/core/service/rpc';
import { withContext } from '@/core/service/api/context';
import type CompanyModel from '@/base/service/models/company';
import type CurrencyModel from '@/base/service/models/currency';
import type PartnerModel from '@/partner/service/models/partner';
import PartnerIdentifier from '@/partner_commercial/service/models/partner_identifier';

const Company = createServiceByModel<typeof CompanyModel>('base.Company');
const Currency = createServiceByModel<typeof CurrencyModel>('base.Currency');
const Partner = createServiceByModel<typeof PartnerModel>('partner.Partner');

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
      Name: uid('IdCo'),
      Code: `${seq}${uid('IC')}`.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16).toUpperCase(),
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

test('partner.PartnerIdentifier Lookup matches normalized type and value', async () => {
  const companyId = await ensureCompanyId();
  const found = await withCompany(companyId, async () => {
    const partner = await Partner.NameCreate(uid('Lookup'), undefined, { returnFields: ['Id'] });
    await PartnerIdentifier.Create(
      {
        PartnerId: String((partner as any).Id),
        CompanyId: companyId,
        IdentifierType: 'VAT',
        Value: 'ab-12',
      } as any,
      ['Id'] as any
    );
    return PartnerIdentifier.Lookup({ IdentifierType: ' Vat ', Value: ' ab-12 ' });
  });

  expect(found.Found).toBe(true);
  expect(found.PartnerIdentifierId).toBeTruthy();
  expect(found.PartnerId).toBeTruthy();

  const missing = await withCompany(companyId, () => PartnerIdentifier.Lookup({ IdentifierType: 'vat', Value: 'nope' }));
  expect(missing.Found).toBe(false);
});

test('partner.PartnerIdentifier Lookup ignores identifiers outside ValidFrom/ValidTo', async () => {
  const companyId = await ensureCompanyId();
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const notYet = await withCompany(companyId, async () => {
    const partner = await Partner.NameCreate(uid('FutureId'), undefined, { returnFields: ['Id'] });
    await PartnerIdentifier.Create(
      {
        PartnerId: String((partner as any).Id),
        CompanyId: companyId,
        IdentifierType: 'vat',
        Value: 'future-1',
        ValidFrom: future,
      } as any,
      ['Id'] as any
    );
    return PartnerIdentifier.Lookup({ IdentifierType: 'vat', Value: 'future-1' });
  });
  expect(notYet.Found).toBe(false);

  const expired = await withCompany(companyId, async () => {
    const partner = await Partner.NameCreate(uid('ExpiredId'), undefined, { returnFields: ['Id'] });
    await PartnerIdentifier.Create(
      {
        PartnerId: String((partner as any).Id),
        CompanyId: companyId,
        IdentifierType: 'vat',
        Value: 'expired-1',
        ValidTo: past,
      } as any,
      ['Id'] as any
    );
    return PartnerIdentifier.Lookup({ IdentifierType: 'vat', Value: 'expired-1' });
  });
  expect(expired.Found).toBe(false);

  const live = await withCompany(companyId, async () => {
    const partner = await Partner.NameCreate(uid('LiveId'), undefined, { returnFields: ['Id'] });
    await PartnerIdentifier.Create(
      {
        PartnerId: String((partner as any).Id),
        CompanyId: companyId,
        IdentifierType: 'vat',
        Value: 'live-1',
        ValidFrom: past,
        ValidTo: future,
      } as any,
      ['Id'] as any
    );
    return PartnerIdentifier.Lookup({ IdentifierType: 'vat', Value: 'live-1' });
  });
  expect(live.Found).toBe(true);
});
