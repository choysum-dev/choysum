// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Session from '@/auth/service/models/session';
import Token from '@/auth/service/models/token';
import User from '@/auth/service/models/user/user';
import { createServiceByModel } from '@/core/service/rpc';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { clientTransportPasswordHash } from '@/auth/service/models/user/_authz_shared';
import { ChoysumError } from '@/core/service/error';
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

async function seedUserId(): Promise<string> {
  const companyId = await mainCompanyId();
  expect(companyId).toBeTruthy();
  const username = uid('stval');
  const transport = clientTransportPasswordHash('secret1', username);
  const created = (await User.Create(
    {
      Username: username,
      Email: `${username}@example.com`,
      Password: transport,
      FirstName: 'Val',
      LastName: 'User',
      CompanyId: companyId,
      CompanyIds: [companyId],
      IsActive: true,
    } as any,
    ['Id'] as any,
  )) as { Id?: string };
  const userId = String(created.Id || '').trim();
  expect(userId).toBeTruthy();
  return userId;
}

test('Session: rejects Status outside active/expired/revoked on Create and Update', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    let err: unknown;
    try {
      await Session.Create(
        {
          UserId: { Id: userId } as any,
          AccessTokenId: uid('jti'),
          Status: 'legacy-status' as any,
          DeviceInfo: 'test',
          IpAddress: '127.0.0.1',
          ExpiresAt: expiresAt,
        } as any,
        ['Id'] as any,
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeTruthy();

    const sessionRow = await Session.Create(
      {
        UserId: { Id: userId } as any,
        AccessTokenId: uid('jti2'),
        Status: 'active',
        DeviceInfo: 'test',
        IpAddress: '127.0.0.1',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    );
    const sessionId = String((sessionRow as any)?.Id || '').trim();
    expect(sessionId).toBeTruthy();

    err = undefined;
    try {
      await Session.UpdateById(sessionId, { Status: 'not-a-status' as any } as any, ['Id'] as any);
    } catch (e) {
      err = e;
    }
    expect(err).toBeTruthy();
  });
});

test('Token: rejects TokenType outside access/refresh on Create and Update', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    let err: unknown;
    try {
      await Token.Create(
        {
          UserId: { Id: userId } as any,
          TokenId: uid('tok'),
          TokenType: 'legacy' as any,
          ExpiresAt: expiresAt,
        } as any,
        ['Id'] as any,
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeTruthy();

    const tokenRow = await Token.Create(
      {
        UserId: { Id: userId } as any,
        TokenId: uid('tok2'),
        TokenType: 'refresh',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    );
    const tokenId = String((tokenRow as any)?.Id || '').trim();
    expect(tokenId).toBeTruthy();

    err = undefined;
    try {
      await Token.UpdateById(tokenId, { TokenType: 'bearer' as any } as any, ['Id'] as any);
    } catch (e) {
      err = e;
    }
    expect(err).toBeTruthy();
    expect(err instanceof ChoysumError).toBe(true);
  });
});