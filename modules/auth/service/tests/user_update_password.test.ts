// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';
import { createServiceByModel } from '@/core/service/rpc';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { withContext } from '@/core/service/api/context';
import { clientTransportPasswordHash } from '@/auth/service/models/user/_authz_shared';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`.slice(0, 24);
}

async function mainCompanyId(): Promise<string> {
  type Company = typeof import('@/base/service/models/company').default;
  const CompanyService = createServiceByModel<Company>('base.Company');
  const companies = await (CompanyService as any).Search(['Code', '=', 'MAIN'] as any, {
    fields: ['Id'],
    limit: 1,
  } as any);
  return String(companies?.[0]?.Id || '').trim();
}

test('User.Update: rejects Password outside install', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const username = uid('rej');
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        FirstName: 'A',
        LastName: 'User',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const id = String(created.Id || '').trim();
    let err: any;
    try {
      await User.Update(['Id', '=', id] as any, { Password: 'secret1' } as any, ['Id'] as any);
    } catch (e) {
      err = e;
    }
    expect(String(err?.message || err || '')).toMatch(/Use ChangePassword or SetPassword/);
  });
});

test('User.Update: rejects $CH$ password when condition matches multiple users', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const u1 = uid('ch1');
    const u2 = uid('ch2');
    const a = (await User.Create(
      {
        Username: u1,
        Email: `${u1}@example.com`,
        FirstName: 'A',
        LastName: 'User',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const b = (await User.Create(
      {
        Username: u2,
        Email: `${u2}@example.com`,
        FirstName: 'B',
        LastName: 'User',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const idA = String(a.Id || '').trim();
    const idB = String(b.Id || '').trim();
    expect(idA && idB).toBeTruthy();
    const transport = clientTransportPasswordHash('secret1', u1);
    let err: any;
    try {
      await withContext({ install_mode: true } as any, () =>
        User.Update(
          { And: [['Id', 'in', [idA, idB]]] } as any,
          { Password: transport } as any,
          ['Id'] as any,
        ),
      );
    } catch (e) {
      err = e;
    }
    expect(String(err?.message || err || '')).toMatch(/Client-hashed password cannot update multiple users/i);
  });
});

test('User.Update: password plus other fields when condition matches HasUsablePassword false', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const username = uid('upw');
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        FirstName: 'Before',
        LastName: 'User',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id', 'Username', 'HasUsablePassword', 'FirstName'] as any,
    )) as { Id?: string; Username?: string; HasUsablePassword?: boolean; FirstName?: string };
    const id = String(created.Id || '').trim();
    expect(id).toBeTruthy();
    expect(created.HasUsablePassword).toBe(false);

    const transport = clientTransportPasswordHash('secret1', username);
    await withContext({ install_mode: true } as any, () =>
      User.Update(
        { And: [['Id', '=', id], ['HasUsablePassword', '=', false]] } as any,
        { Password: transport, FirstName: 'Ada' } as any,
        ['Id'] as any,
      ),
    );

    const row = (await User.Browse(id, ['FirstName', 'HasUsablePassword'] as any)) as {
      FirstName?: string;
      HasUsablePassword?: boolean;
    };
    expect(row.FirstName).toBe('Ada');
    expect(row.HasUsablePassword).toBe(true);
  });
});