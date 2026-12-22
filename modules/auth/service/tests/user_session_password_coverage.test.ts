// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';
import { createServiceByModel } from '@/core/service/rpc';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { withContext } from '@/core/service/api/context';
import { clientTransportPasswordHash } from '@/auth/service/models/user/_authz_shared';
import { uid, ensureRequestContext, resetRequestContext } from '@/auth/service/tests/_request_context_fixtures';

async function mainCompanyId(): Promise<string> {
  type Company = typeof import('@/base/service/models/company').default;
  const CompanyService = createServiceByModel<Company>('base.Company');
  const companies = await (CompanyService as any).Search(['Code', '=', 'MAIN'] as any, {
    fields: ['Id'],
    limit: 1,
  } as any);
  return String(companies?.[0]?.Id || '').trim();
}

function setIdentity(userId: string, companyId: string): void {
  const jsCtx = ensureRequestContext();
  jsCtx.identity = { ...(jsCtx.identity || {}), userId };
  jsCtx.req = {
    ...(jsCtx.req || {}),
    depth: 0,
    fieldRuleMode: 'skip',
    recordRuleMode: 'skip',
    activeCompanyId: companyId,
    enabledCompanyIds: [companyId],
  };
}

test('User.Create in install_mode hashes plaintext Password on single insert path', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('instpw');
    const created = (await withContext({ install_mode: true } as any, () =>
      User.Create(
        {
          Username: username,
          Email: `${username}@example.com`,
          Password: 'bootstrap-plain-pass',
          FirstName: 'Install',
          LastName: 'Password',
          CompanyId: companyId,
          CompanyIds: [companyId],
          IsActive: true,
        } as any,
        ['Id', 'Username', 'HasUsablePassword'] as any,
      ),
    )) as { Id?: string; HasUsablePassword?: boolean };
    expect(String(created.Id || '').trim()).toBeTruthy();
    expect(created.HasUsablePassword).toBe(true);
  });
});

test('User.Create without Password uses unusable-hash two-phase path', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('nopw');
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        FirstName: 'No',
        LastName: 'Password',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id', 'Username', 'HasUsablePassword'] as any,
    )) as { Id?: string; HasUsablePassword?: boolean };
    expect(String(created.Id || '').trim()).toBeTruthy();
    expect(created.HasUsablePassword).toBe(false);
  });
});

test('User.Create password path with omitted returnFields still returns a row', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('retnull');
    const transport = clientTransportPasswordHash('secret1', username);
    const created = (await User.Create({
      Username: username,
      Email: `${username}@example.com`,
      Password: transport,
      FirstName: 'Ret',
      LastName: 'Null',
      CompanyId: companyId,
      CompanyIds: [companyId],
      IsActive: true,
    } as any)) as { Id?: string };
    expect(String(created?.Id || '').trim()).toBeTruthy();
  });
});

test('User.Update applies plaintext password across multiple matched users', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const marker = uid('mpw');
    const ids: string[] = [];
    for (const suffix of ['a', 'b']) {
      const username = `${marker}_${suffix}`;
      const created = (await User.Create(
        {
          Username: username,
          Email: `${username}@example.com`,
          Password: clientTransportPasswordHash('oldpass', username),
          FirstName: marker,
          LastName: suffix,
          CompanyId: companyId,
          CompanyIds: [companyId],
          IsActive: true,
        } as any,
        ['Id'] as any,
      )) as { Id?: string };
      ids.push(String(created.Id || '').trim());
    }
    expect(ids.filter(Boolean)).toHaveLength(2);

    await withContext({ install_mode: true } as any, () =>
      User.Update(
        ['FirstName', '=', marker] as any,
        { Password: 'shared-new-pass' } as any,
        ['Id'] as any,
      ),
    );
    for (const id of ids) {
      const row = (await User.Browse(id, ['HasUsablePassword'] as any)) as { HasUsablePassword?: boolean };
      expect(row.HasUsablePassword).toBe(true);
    }
  });
});

test('User.Login then Logout covers all-devices and single-session revoke', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('logout');
    const password = 'logout-secret-1';
    const transport = clientTransportPasswordHash(password, username);
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        Password: transport,
        FirstName: 'Log',
        LastName: 'Out',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const userId = String(created.Id || '').trim();
    expect(userId).toBeTruthy();

    const first = (await User.Login({
      UsernameOrEmail: username,
      Password: transport,
      RememberMe: false,
      IpAddress: '127.0.0.1',
      DeviceInfo: { label: 'logout-all' },
    } as any)) as { accessToken?: string };
    expect(String(first.accessToken || '').trim()).toBeTruthy();
    await User.Logout({ Token: first.accessToken, AllDevices: true } as any);

    const second = (await User.Login({
      UsernameOrEmail: username,
      Password: transport,
      RememberMe: false,
      IpAddress: '127.0.0.1',
      DeviceInfo: { label: 'logout-one' },
    } as any)) as { accessToken?: string };
    expect(String(second.accessToken || '').trim()).toBeTruthy();
    await User.Logout({ Token: second.accessToken, AllDevices: false } as any);
  });
});

test('User.ChangePassword and SetPassword hit field-rule bypass write paths', async () => {
  resetRequestContext();
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('chgpw');
    const oldTransport = clientTransportPasswordHash('old-secret', username);
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        Password: oldTransport,
        FirstName: 'Chg',
        LastName: 'Pw',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const userId = String(created.Id || '').trim();

    await withContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, async () => {
      setIdentity(userId, companyId);
      const changed = await User.ChangePassword({
        CurrentPassword: oldTransport,
        NewPassword: clientTransportPasswordHash('new-secret', username),
      } as any);
      expect((changed as { Ok?: boolean })?.Ok).toBe(true);

      // Bootstrap admin identity typically has SetPassword RMA in unit installs.
      const adminRows = await User.Search(['Username', '=', 'admin'] as any, {
        fields: ['Id'],
        limit: 1,
      } as any);
      const adminId = String((adminRows as any)?.[0]?.Id || '').trim();
      if (adminId) {
        setIdentity(adminId, companyId);
        const set = await User.SetPassword({
          UserId: userId,
          Password: clientTransportPasswordHash('admin-set', username),
        } as any);
        expect((set as { Ok?: boolean })?.Ok).toBe(true);
      }
    });
  });
});
