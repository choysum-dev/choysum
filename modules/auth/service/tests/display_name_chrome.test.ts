// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Role from '@/auth/service/models/role';
import RoleFieldRule from '@/auth/service/models/role_field_rule';
import RoleMethodAccess from '@/auth/service/models/role_method_access';
import RoleRecordRule from '@/auth/service/models/role_record_rule';
import RoleUiResource from '@/auth/service/models/role_ui_resource';
import Session from '@/auth/service/models/session';
import Token from '@/auth/service/models/token';
import User from '@/auth/service/models/user/user';
import UserRole from '@/auth/service/models/user_role';
import { createServiceByModel } from '@/core/service/rpc';
import { withContext } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { clientTransportPasswordHash } from '@/auth/service/models/user/_authz_shared';
import type MetaServiceModel from '@/meta/service/models/service';
import { metaModelId } from '@/auth/service/tests/_meta_ids';
import { uid } from '@/auth/service/tests/_request_context_fixtures';

const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');

async function resolveBrowseServiceId(modelId: string): Promise<string> {
  const rows = await MetaService.Search({ And: [['ModelId', '=', modelId]] } as any, {
    fields: ['Id', 'Name'],
    limit: 5000,
  } as any);
  const hit = (rows || []).find(
    (r: any) =>
      String((r as any).Name || '')
        .trim()
        .toLowerCase() === 'browse',
  ) as any;
  const id = String(hit?.Id || '').trim();
  if (!id) throw new Error(`meta browse service not found for model ${modelId}`);
  return id;
}

function allowAuthzWrites(jsCtx: { req?: Record<string, unknown> }): void {
  jsCtx.req = {
    ...(jsCtx.req || {}),
    depth: 0,
    fieldRuleMode: 'skip',
    recordRuleMode: 'skip',
  };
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

test('auth chrome DisplayName: Role uses Name; ACL rule rows prefix the record id', async () => {
  const root: any = (globalThis as any).$choysum;
  if (!root?.request?.context) {
    throw new Error('display name tests require QuickJS request context');
  }
  allowAuthzWrites(root.request.context);

  const roleName = uid('DispRole');
  const roleCode = uid('disp_role').replace(/[^a-zA-Z0-9._]/g, '').slice(0, 50);
  const role = (await Role.Create(
    {
      Name: roleName,
      Code: roleCode,
      Description: 'display name fixture',
      IsActive: true,
      IsSystem: false,
    } as any,
    ['Id', 'Name'] as any,
  )) as { Id?: string; Name?: string };
  const roleId = String(role.Id || '').trim();
  expect(roleId).toBeTruthy();

  const browsed = (await Role.Browse(roleId, ['DisplayName', 'Name'] as any)) as {
    DisplayName?: string;
    Name?: string;
  };
  expect(String(browsed.DisplayName || '')).toBe(String(role.Name || roleName));

  const userModelId = await metaModelId('auth', 'User');
  expect(userModelId).toBeTruthy();

  const browseId = await resolveBrowseServiceId(userModelId);
  const method = await RoleMethodAccess.Create(
    {
      RoleId: { Id: roleId } as any,
      MetaServiceId: browseId,
      MetaModelId: null,
      MetaApplicationId: null,
      Allow: true,
    } as any,
    ['Id'] as any,
  );
  const methodId = String((method as any)?.Id || '').trim();
  const methodRow = (await withContext({ lang: 'en_US' }, () =>
    RoleMethodAccess.Browse(methodId, ['DisplayName', 'RoleId'] as any),
  )) as {
    DisplayName?: string;
  };
  expect(String(methodRow.DisplayName || '')).toBe(`Method Access · ${methodId}`);
  expect(String(methodRow.DisplayName || '')).not.toContain(roleCode);
  const methodZh = (await withContext({ lang: 'zh_CN' }, () =>
    RoleMethodAccess.Browse(methodId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  const methodZhHit = String(
    (globalThis as any).$choysum?.i18n?.t?.('auth', 'zh_CN', 'service/models/role_method_access', 'Method Access', 'literal') || '',
  );
  expect(String(methodZh.DisplayName || '')).toBe(`${methodZhHit || 'Method Access'} · ${methodId}`);

  const record = await RoleRecordRule.Create(
    {
      RoleId: { Id: roleId } as any,
      MetaModelId: userModelId,
      MetaApplicationId: null,
      Kind: 'grant',
      PermRead: true,
    } as any,
    ['Id'] as any,
  );
  const recordId = String((record as any)?.Id || '').trim();
  const recordRow = (await withContext({ lang: 'en_US' }, () =>
    RoleRecordRule.Browse(recordId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  expect(String(recordRow.DisplayName || '')).toBe(`Record Rule · ${recordId}`);
  expect(String(recordRow.DisplayName || '')).not.toContain(roleCode);
  const recordZh = (await withContext({ lang: 'zh_CN' }, () =>
    RoleRecordRule.Browse(recordId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  const recordZhHit = String(
    (globalThis as any).$choysum?.i18n?.t?.('auth', 'zh_CN', 'service/models/role_record_rule', 'Record Rule', 'literal') || '',
  );
  expect(String(recordZh.DisplayName || '')).toBe(`${recordZhHit || 'Record Rule'} · ${recordId}`);

  await RoleFieldRule.Create(
    {
      RoleId: { Id: roleId } as any,
      MetaModelId: null,
      MetaFieldId: null,
      MetaApplicationId: null,
      Op: 'read',
      Allow: true,
    } as any,
    ['Id'] as any,
  );
  const fieldRule = await RoleFieldRule.Create(
    {
      RoleId: { Id: roleId } as any,
      MetaModelId: null,
      MetaFieldId: null,
      MetaApplicationId: null,
      Op: 'write',
      Allow: false,
    } as any,
    ['Id'] as any,
  );
  const fieldRuleId = String((fieldRule as any)?.Id || '').trim();
  const fieldRuleRow = (await withContext({ lang: 'en_US' }, () =>
    RoleFieldRule.Browse(fieldRuleId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  expect(String(fieldRuleRow.DisplayName || '')).toBe(`Field Rule · ${fieldRuleId}`);
  expect(String(fieldRuleRow.DisplayName || '')).not.toContain(roleCode);
  expect(String(fieldRuleRow.DisplayName || '')).not.toContain('write');
  const fieldZh = (await withContext({ lang: 'zh_CN' }, () =>
    RoleFieldRule.Browse(fieldRuleId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  const fieldZhHit = String(
    (globalThis as any).$choysum?.i18n?.t?.('auth', 'zh_CN', 'service/models/role_field_rule', 'Field Rule', 'literal') || '',
  );
  expect(String(fieldZh.DisplayName || '')).toBe(`${fieldZhHit || 'Field Rule'} · ${fieldRuleId}`);

  const ui = await RoleUiResource.Create(
    {
      RoleId: { Id: roleId } as any,
      MetaUiResourceId: null,
      MetaApplicationId: null,
      Allow: false,
    } as any,
    ['Id'] as any,
  );
  const uiId = String((ui as any)?.Id || '').trim();
  const uiRow = (await RoleUiResource.Browse(uiId, ['DisplayName', 'Allow'] as any)) as {
    DisplayName?: string;
    Allow?: boolean;
  };
  expect(uiRow.Allow).toBe(false);
  const uiEn = (await withContext({ lang: 'en_US' }, () =>
    RoleUiResource.Browse(uiId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  expect(String(uiEn.DisplayName || '')).toBe(`UI Resource · ${uiId}`);
  expect(String(uiEn.DisplayName || '')).not.toContain(roleCode);
  const uiZh = (await withContext({ lang: 'zh_CN' }, () =>
    RoleUiResource.Browse(uiId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  const uiZhHit = String(
    (globalThis as any).$choysum?.i18n?.t?.('auth', 'zh_CN', 'service/models/role_ui_resource', 'UI Resource', 'literal') || '',
  );
  expect(String(uiZh.DisplayName || '')).toBe(`${uiZhHit || 'UI Resource'} · ${uiId}`);

  const adminUsers = await User.Search(['Username', '=', 'admin'] as any, { fields: ['Id'], limit: 1 } as any);
  const adminUserId = String((adminUsers as any)?.[0]?.Id || '').trim();
  expect(adminUserId).toBeTruthy();
  const grant = await UserRole.Create(
    {
      UserId: { Id: adminUserId } as any,
      RoleId: { Id: roleId } as any,
      GrantAllCompanies: true,
    } as any,
    ['Id'] as any,
  );
  const grantId = String((grant as any)?.Id || '').trim();
  expect(grantId).toBeTruthy();
  const grantEn = (await withContext({ lang: 'en_US' }, () =>
    UserRole.Browse(grantId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  expect(String(grantEn.DisplayName || '')).toBe(`Role Grant · ${grantId}`);
  const grantZh = (await withContext({ lang: 'zh_CN' }, () =>
    UserRole.Browse(grantId, ['DisplayName'] as any),
  )) as { DisplayName?: string };
  const grantZhHit = String(
    (globalThis as any).$choysum?.i18n?.t?.('auth', 'zh_CN', 'service/models/user_role', 'Role Grant', 'literal') || '',
  );
  expect(String(grantZh.DisplayName || '')).toBe(`${grantZhHit || 'Role Grant'} · ${grantId}`);
});

test('auth chrome DisplayName: Session and Token titles prefix the record id', async () => {
  const root: any = (globalThis as any).$choysum;
  if (!root?.request?.context) {
    throw new Error('display name tests require QuickJS request context');
  }
  allowAuthzWrites(root.request.context);

  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    expect(companyId).toBeTruthy();
    const username = uid('sess');
    const transport = clientTransportPasswordHash('secret1', username);
    const created = (await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        Password: transport,
        FirstName: 'Ada',
        LastName: 'Lovelace',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: true,
      } as any,
      ['Id', 'Username'] as any,
    )) as { Id?: string; Username?: string };
    const userId = String(created.Id || '').trim();
    expect(userId).toBeTruthy();

    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const sessionRow = await Session.Create(
      {
        UserId: { Id: userId } as any,
        AccessTokenId: uid('jti'),
        Status: 'active',
        DeviceInfo: { label: 'display-name-test' },
        IpAddress: '127.0.0.1',
        ExpiresAt: expiresAt,
      } as any,
      ['Id'] as any,
    );
    const sessionId = String((sessionRow as any)?.Id || '').trim();
    expect(sessionId).toBeTruthy();

    const session = (await withContext({ lang: 'en_US' }, () =>
      Session.Browse(sessionId, ['DisplayName', 'Status'] as any),
    )) as {
      DisplayName?: string;
      Status?: string;
    };
    expect(String(session.DisplayName || '')).toBe(`Session · ${sessionId}`);
    expect(String(session.DisplayName || '')).not.toContain(username);
    expect(String(session.DisplayName || '')).not.toContain('active');

    const sessionZh = (await withContext({ lang: 'zh_CN' }, () =>
      Session.Browse(sessionId, ['DisplayName'] as any),
    )) as { DisplayName?: string };
    const sessionZhHit = String(
      (globalThis as any).$choysum?.i18n?.t?.('auth', 'zh_CN', 'service/models/session', 'Session', 'literal') || '',
    );
    expect(String(sessionZh.DisplayName || '')).toBe(`${sessionZhHit || 'Session'} · ${sessionId}`);

    const tokenJti = uid('tok');
    const tokenRow = await withContext({ lang: 'en_US' }, () =>
      Token.Create(
        {
          UserId: { Id: userId } as any,
          TokenId: tokenJti,
          TokenType: 'access',
          ExpiresAt: expiresAt,
        } as any,
        ['Id', 'DisplayName', 'TokenType', 'TokenId'] as any,
      ),
    );
    const createdTokenId = String((tokenRow as any)?.Id || '').trim();
    expect(createdTokenId).toBeTruthy();
    expect(String((tokenRow as any).DisplayName || '')).toBe(`Token · ${createdTokenId}`);
    expect(String((tokenRow as any).DisplayName || '')).not.toContain(username);
    expect(String((tokenRow as any).DisplayName || '')).not.toContain('access');
    expect(String((tokenRow as any).DisplayName || '')).not.toContain(tokenJti);

    const tokenZh = (await withContext({ lang: 'zh_CN' }, () =>
      Token.Browse(createdTokenId, ['DisplayName'] as any),
    )) as { DisplayName?: string };
    const tokenZhHit = String(
      (globalThis as any).$choysum?.i18n?.t?.('auth', 'zh_CN', 'service/models/token', 'Token', 'literal') || '',
    );
    expect(String(tokenZh.DisplayName || '')).toBe(`${tokenZhHit || 'Token'} · ${createdTokenId}`);
  });
});

test('RoleMethodAccess and RoleUiResource reject invalid Allow values', async () => {
  const root: any = (globalThis as any).$choysum;
  if (!root?.request?.context) {
    throw new Error('mode validation tests require QuickJS request context');
  }
  allowAuthzWrites(root.request.context);

  const role = (await Role.Create(
    {
      Name: uid('AllowRole'),
      Code: uid('allow_role').replace(/[^a-zA-Z0-9._]/g, '').slice(0, 50),
      Description: 'allow validation',
      IsActive: true,
      IsSystem: false,
    } as any,
    ['Id'] as any,
  )) as { Id?: string };
  const roleId = String(role.Id || '').trim();

  let methodErr: unknown;
  try {
    await RoleMethodAccess.Create(
      {
        RoleId: { Id: roleId } as any,
        MetaServiceId: null,
        MetaModelId: null,
        MetaApplicationId: null,
        Allow: 'maybe',
      } as any,
      ['Id'] as any,
    );
  } catch (e) {
    methodErr = e;
  }
  expect(methodErr).toBeTruthy();
  expect(String((methodErr as { message?: string }).message || '')).toMatch(/must be a boolean/i);

  let uiErr: unknown;
  try {
    await RoleUiResource.Create(
      {
        RoleId: { Id: roleId } as any,
        MetaUiResourceId: null,
        MetaApplicationId: null,
        Allow: 'maybe',
      } as any,
      ['Id'] as any,
    );
  } catch (e) {
    uiErr = e;
  }
  expect(uiErr).toBeTruthy();
  expect(String((uiErr as { message?: string }).message || '')).toMatch(/must be a boolean/i);
});