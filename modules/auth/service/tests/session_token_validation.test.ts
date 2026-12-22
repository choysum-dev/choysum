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

test('Session: normalizes allowed Status on CreateMany and Update', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const rows = await Session.CreateMany(
      [
        {
          UserId: { Id: userId } as any,
          AccessTokenId: uid('jti_a'),
          Status: '  active  ',
          DeviceInfo: { label: 'test' },
          IpAddress: '127.0.0.1',
          ExpiresAt: expiresAt,
        },
      ] as any,
      ['Id', 'Status'] as any,
    );
    expect((rows as any)?.[0]?.Status).toBe('active');

    const sessionId = String((rows as any)?.[0]?.Id || '').trim();
    const updated = await Session.Update(
      ['Id', '=', sessionId] as any,
      { Status: 'expired' } as any,
      ['Id', 'Status'] as any,
    );
    expect((updated as any)?.[0]?.Status).toBe('expired');
  });
});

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
          DeviceInfo: { label: 'test' },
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
          DeviceInfo: { label: 'test' },
        IpAddress: '127.0.0.1',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    );
    const sessionId = String((sessionRow as any)?.Id || '').trim();
    expect(sessionId).toBeTruthy();

    err = undefined;
    try {
      await Session.Update(['Id', '=', sessionId] as any, { Status: 'not-a-status' as any } as any, ['Id'] as any);
    } catch (e) {
      err = e;
    }
    expect(err).toBeTruthy();

    err = undefined;
    try {
      await Session.UpdateById(sessionId, { Status: 'not-a-status' as any } as any, ['Id'] as any);
    } catch (e) {
      err = e;
    }
    expect(err).toBeTruthy();
  });
});

test('Session: UpdateById normalizes allowlisted Status', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const row = await Session.Create(
      {
        UserId: { Id: userId } as any,
        AccessTokenId: uid('jti_upd'),
        Status: 'active',
          DeviceInfo: { label: 'test' },
        IpAddress: '127.0.0.1',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    );
    const sessionId = String((row as any)?.Id || '').trim();
    const updated = await Session.UpdateById(sessionId, { Status: '  revoked  ' } as any, ['Id', 'Status'] as any);
    expect((updated as any)?.Status).toBe('revoked');
  });
});

test('Token: UpdateById normalizes allowlisted TokenType', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const row = await Token.Create(
      {
        UserId: { Id: userId } as any,
        TokenId: uid('tok_upd'),
        TokenType: 'access',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    );
    const tokenId = String((row as any)?.Id || '').trim();
    const updated = await Token.UpdateById(tokenId, { TokenType: ' refresh ' } as any, ['Id', 'TokenType'] as any);
    expect((updated as any)?.TokenType).toBe('refresh');
  });
});

test('Token: CreateMany and Update accept allowlisted TokenType values', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const created = await Token.CreateMany(
      [
        {
          UserId: { Id: userId } as any,
          TokenId: uid('tok_a'),
          TokenType: 'access',
          ExpiresAt: expiresAt,
        },
      ] as any,
      ['Id', 'TokenType'] as any,
    );
    const tokenId = String((created as any)?.[0]?.Id || '').trim();
    const updated = await Token.Update(
      ['Id', '=', tokenId] as any,
      { TokenType: 'refresh' } as any,
      ['Id', 'TokenType'] as any,
    );
    expect((updated as any)?.[0]?.TokenType).toBe('refresh');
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

test('Session: DeviceInfo stores and returns a jsonobject', async () => {
  await withPermissionGraphBypass(async () => {
    const userId = await seedUserId();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const fingerprint = { userAgent: 'test-agent', timezone: 'Asia/Shanghai' };
    const row = (await Session.Create(
      {
        UserId: { Id: userId } as any,
        AccessTokenId: uid('jti_dev'),
        Status: 'active',
        DeviceInfo: fingerprint,
        IpAddress: '127.0.0.1',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    const sessionId = String(row?.Id || '').trim();
    expect(sessionId).toBeTruthy();

    const browsed = (await Session.Browse(sessionId, ['DeviceInfo'] as any)) as {
      DeviceInfo?: Record<string, unknown>;
    };
    expect(browsed.DeviceInfo).toEqual(fingerprint);
  });
});

test('User.Login persists object DeviceInfo on the session', async () => {
  const companyId = await mainCompanyId();
  const username = uid('devinfo');
  const transport = clientTransportPasswordHash('secret1', username);
  let userId = '';
  await withPermissionGraphBypass(async () => {
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        Password: transport,
        FirstName: 'Dev',
        LastName: 'Info',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id'] as any,
    )) as { Id?: string };
    userId = String(created.Id || '').trim();
  });
  expect(userId).toBeTruthy();

  const fingerprint = { userAgent: 'login-agent', timezone: 'UTC' };
  const tokens = (await User.Login({
    UsernameOrEmail: username,
    Password: transport,
    RememberMe: false,
    IpAddress: '127.0.0.1',
    DeviceInfo: fingerprint,
  } as any)) as { accessToken?: string };
  expect(String(tokens.accessToken || '').trim()).toBeTruthy();

  await withPermissionGraphBypass(async () => {
    const rows = (await Session.Search(['UserId', '=', userId] as any, {
      fields: ['Id', 'DeviceInfo'],
      limit: 1,
      orderBy: { field: 'CreatedAt', order: 'desc' },
    } as any)) as Array<{ DeviceInfo?: Record<string, unknown> }>;
    expect(rows[0]?.DeviceInfo).toEqual(fingerprint);
  });
});