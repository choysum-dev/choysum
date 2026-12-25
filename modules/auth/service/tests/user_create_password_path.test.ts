// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';
import { createServiceByModel } from '@/core/service/rpc';
import { withContext } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { ChoysumError } from '@/core/service/error';
import { clientTransportPasswordHash, verifyPassword } from '@/auth/service/models/user/_authz_shared';
import { uid } from '@/auth/service/tests/_request_context_fixtures';

async function mainCompanyId(): Promise<string> {
  type Company = typeof import('@/base/service/models/company').default;
  const CompanyService = createServiceByModel<Company>('base.Company');
  const companies = await (CompanyService as any).Search(['Code', '=', 'MAIN'] as any, {
    fields: ['Id'],
    limit: 1,
  } as any);
  return String(companies?.[0]?.Id || '').trim();
}

test('User.Create: password path seeds PasswordHash then finishes remaining columns', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const username = uid('pwdpath');
    const transport = clientTransportPasswordHash('secret1', username);
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        Password: transport,
        FirstName: 'Two',
        LastName: 'Phase',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id', 'Username', 'FirstName', 'LastName', 'HasUsablePassword'] as any,
    )) as {
      Id?: string;
      FirstName?: string;
      LastName?: string;
      HasUsablePassword?: boolean;
    };
    const id = String(created.Id || '').trim();
    expect(id).toBeTruthy();
    expect(created.FirstName).toBe('Two');
    expect(created.LastName).toBe('Phase');
    expect(created.HasUsablePassword).toBe(true);

    const secretRow = (await User.Browse(id, ['PasswordHash'] as any)) as { PasswordHash?: string };
    expect(verifyPassword(transport, String(secretRow.PasswordHash || ''))).toBe(true);
  });
});

test('User.Create: password path ignores writable CompanyIds and keeps computed grants', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const outOfScope = uid('c_extra');
    const username = uid('pwscope_ids');
    const transport = clientTransportPasswordHash('secret1', username);
    const created = await withContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, () =>
      User.Create(
        {
          Username: username,
          Email: `${username}@example.com`,
          Password: transport,
          FirstName: 'Extra',
          LastName: 'Company',
          CompanyId: companyId,
          CompanyIds: [companyId, outOfScope],
          IsActive: true,
        } as any,
        ['Id'] as any,
      ),
    );
    const id = String((created as any)?.Id || '').trim();
    expect(id).toBeTruthy();
    const row = await User.Browse(id, ['CompanyIds'] as any);
    const ids = Array.isArray((row as any)?.CompanyIds) ? (row as any).CompanyIds.map(String) : [];
    expect(ids.includes(companyId)).toBe(true);
    expect(ids.includes(outOfScope)).toBe(false);
  });
});

test('User.Create: password path keeps caller-provided Id', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('pw_id');
    const customId = uid('uid');
    const transport = clientTransportPasswordHash('secret1', username);
    const created = (await User.Create(
      {
        Id: customId,
        Username: username,
        Email: `${username}@example.com`,
        Password: transport,
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    expect(String(created.Id || '').trim()).toBe(customId);
  });
});

test('User.Create: without password rejects CompanyId outside enabled companies', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const outOfScope = uid('c_out_nopw');
    const username = uid('nopwscope');
    let err: unknown;
    try {
      await withContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, () =>
        User.Create(
          {
            Username: username,
            Email: `${username}@example.com`,
            FirstName: 'No',
            LastName: 'Password',
            CompanyId: outOfScope,
            CompanyIds: [outOfScope],
            IsActive: true,
          } as any,
          ['Id'] as any,
        ),
      );
    } catch (e) {
      err = e;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect((err as ChoysumError).code).toBe('company_scope_violation');
  });
});

test('User.Create: password path rejects CompanyId outside enabled companies', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const outOfScope = uid('c_out');
    const username = uid('pwscope');
    const transport = clientTransportPasswordHash('secret1', username);
    let err: unknown;
    try {
      await withContext({ activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any, () =>
        User.Create(
          {
            Username: username,
            Email: `${username}@example.com`,
            Password: transport,
            FirstName: 'Out',
            LastName: 'Scope',
            CompanyId: outOfScope,
            CompanyIds: [outOfScope],
            IsActive: true,
          } as any,
          ['Id'] as any,
        ),
      );
    } catch (e) {
      err = e;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect((err as ChoysumError).code).toBe('company_scope_violation');
  });
});

test('User.Create: server trusted hash bypasses client PasswordHash stripping', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('trust');
    const serverHash = '$2a$10$trusted.server.hash.fixture';
    const { withTrustedPasswordHashForCreate } = await import('../models/user/_password_write_trust_context');
    const created = (await withTrustedPasswordHashForCreate(serverHash, () =>
      User.Create(
        {
          Username: username,
          Email: `${username}@example.com`,
          PasswordHash: 'client-should-not-win',
          FirstName: 'Trust',
          LastName: 'Hash',
          CompanyId: companyId,
          CompanyIds: [companyId],
          IsActive: true,
        } as any,
        ['Id', 'PasswordHash', 'HasUsablePassword'] as any,
      )
    )) as { Id?: string; PasswordHash?: string; HasUsablePassword?: boolean };
    const id = String(created.Id || '').trim();
    expect(id).toBeTruthy();
    expect(created.PasswordHash).toBe(serverHash);
    expect(created.HasUsablePassword).toBe(true);
  });
});