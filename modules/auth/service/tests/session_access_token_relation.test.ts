// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Session from '@/auth/service/models/session';
import Token from '@/auth/service/models/token';
import User from '@/auth/service/models/user/user';
import { createServiceByModel } from '@/core/service/rpc';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { clientTransportPasswordHash } from '@/auth/service/models/user/_authz_shared';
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
  const username = uid('satrel');
  const transport = clientTransportPasswordHash('secret1', username);
  const created = (await User.Create(
    {
      Username: username,
      Email: `${username}@example.com`,
      Password: transport,
      FirstName: 'Rel',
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

test('Session.AccessTokenRecordId and Token.Sessions resolve by login access-token JTI', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const loginJti = uid('jti_login');
    const laterJti = uid('jti_later');

    const loginToken = (await Token.Create(
      {
        UserId: { Id: userId } as any,
        TokenId: loginJti,
        TokenType: 'access',
        ExpiresAt: expiresAt,
      } as any,
      ['Id', 'TokenId'] as any,
    )) as { Id?: string };
    const loginTokenId = String(loginToken.Id || '').trim();
    expect(loginTokenId).toBeTruthy();

    const laterToken = (await Token.Create(
      {
        UserId: { Id: userId } as any,
        TokenId: laterJti,
        TokenType: 'access',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const laterTokenId = String(laterToken.Id || '').trim();
    expect(laterTokenId).toBeTruthy();

    const refreshToken = (await Token.Create(
      {
        UserId: { Id: userId } as any,
        TokenId: uid('jti_refresh'),
        TokenType: 'refresh',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const refreshTokenId = String(refreshToken.Id || '').trim();
    expect(refreshTokenId).toBeTruthy();

    const sessionRow = (await Session.Create(
      {
        UserId: { Id: userId } as any,
        AccessTokenId: loginJti,
        Status: 'active',
        DeviceInfo: { label: 'relation-test' },
        IpAddress: '127.0.0.1',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const sessionId = String(sessionRow.Id || '').trim();
    expect(sessionId).toBeTruthy();

    const session = (await Session.Browse(sessionId, [
      'AccessTokenId',
      'AccessTokenRecordId',
    ] as any)) as {
      AccessTokenId?: string;
      AccessTokenRecordId?: { Id?: string; TokenId?: string } | string | null;
    };
    expect(String(session.AccessTokenId || '')).toBe(loginJti);
    const related =
      session.AccessTokenRecordId && typeof session.AccessTokenRecordId === 'object'
        ? session.AccessTokenRecordId
        : { Id: String(session.AccessTokenRecordId || '') };
    expect(String(related.Id || '')).toBe(loginTokenId);

    const loginBrowse = (await Token.Browse(loginTokenId, ['TokenId', 'Sessions'] as any)) as {
      Sessions?: Array<{ Id?: string }>;
    };
    expect((loginBrowse.Sessions || []).map(row => String(row?.Id || ''))).toEqual([sessionId]);

    const laterBrowse = (await Token.Browse(laterTokenId, ['Sessions'] as any)) as {
      Sessions?: Array<{ Id?: string }>;
    };
    expect(laterBrowse.Sessions || []).toEqual([]);

    const refreshBrowse = (await Token.Browse(refreshTokenId, ['Sessions'] as any)) as {
      Sessions?: Array<{ Id?: string }>;
    };
    expect(refreshBrowse.Sessions || []).toEqual([]);
  });
});
