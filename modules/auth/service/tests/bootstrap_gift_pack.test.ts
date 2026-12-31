// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext as withModelContext } from '@/core/service/api/context';
import User from '@/auth/service/models/user/user';
import Role from '@/auth/service/models/role';
import UserRole from '@/auth/service/models/user_role';
import RoleRecordRule from '@/auth/service/models/role_record_rule';
import RoleFieldRule from '@/auth/service/models/role_field_rule';
import RoleMethodAccess from '@/auth/service/models/role_method_access';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaModelDataModel from '@/meta/service/models/model_data';
import type MetaServiceModel from '@/meta/service/models/service';
import { META_FIXTURE_RECORD_RULE_ALLOW } from './_meta_fixture_allow';
import { metaApplicationId, metaModelId } from './_meta_ids';

const MetaModelData = createServiceByModel<typeof MetaModelDataModel>('meta.MetaModelData');
const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');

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
  jsCtx.req = { depth: 0, fieldRuleMode: 'skip' };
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

function setIdentity(userId?: string): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.identity) jsCtx.identity = {};
  if (userId) jsCtx.identity.userId = userId;
  else delete jsCtx.identity.userId;
}

function setReq(patch: Record<string, any>): void {
  const jsCtx = ensureRequestContext();
  if (!jsCtx.req) jsCtx.req = {};
  Object.assign(jsCtx.req, patch);
}

function setupAllowlistForFixtures(): void {
  setReq({
    depth: 0,
    fieldRuleMode: 'skip',
    recordRuleMode: 'allowlist',
    recordRuleAllow: [
      'auth.User:read',
      'auth.User:write',
      'auth.User:create',
      'User:read',
      'User:write',
      'User:create',

      'auth.Role:read',
      'auth.Role:write',
      'auth.Role:create',
      'Role:read',
      'Role:write',
      'Role:create',

      'auth.UserRole:read',
      'auth.UserRole:write',
      'auth.UserRole:create',
      'UserRole:read',
      'UserRole:write',
      'UserRole:create',

      'auth.RoleRecordRule:read',
      'auth.RoleRecordRule:write',
      'auth.RoleRecordRule:create',
      'RoleRecordRule:read',
      'RoleRecordRule:write',
      'RoleRecordRule:create',

      'auth.RoleFieldRule:read',
      'auth.RoleFieldRule:write',
      'auth.RoleFieldRule:create',
      'RoleFieldRule:read',
      'RoleFieldRule:write',
      'RoleFieldRule:create',

      'auth.RoleMethodAccess:read',
      'auth.RoleMethodAccess:write',
      'auth.RoleMethodAccess:create',
      'RoleMethodAccess:read',
      'RoleMethodAccess:write',
      'RoleMethodAccess:create',

      ...META_FIXTURE_RECORD_RULE_ALLOW,
    ],
  });
}

function disableAllowlist(): void {
  setReq({ recordRuleMode: '', recordRuleAllow: [], fieldRuleMode: '' });
}

function clearAuthzCaches(): void {
  const jsCtx = ensureRequestContext();
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

async function resolveRoleByCode(code: string): Promise<string> {
  const rows = await Role.Search({ And: [['Code', '=', code]] } as any, { fields: ['Id'], limit: 1 } as any);
  const id = String((rows as any)?.[0]?.Id || '').trim();
  if (!id) throw new Error(`bootstrap role not found: ${code}`);
  return id;
}

async function resolveUserByUsername(username: string): Promise<{ id: string; companyId: string }> {
  const rows = await User.Search({ And: [['Username', '=', username]] } as any, { fields: ['Id', 'CompanyId'], limit: 1 } as any);
  const hit = (rows as any)?.[0] as any;
  const id = String(hit?.Id || '').trim();
  const companyId = String(hit?.CompanyId || '').trim();
  if (!id || !companyId) throw new Error(`bootstrap user not found: ${username}`);
  return { id, companyId };
}

async function resolveApplicationId(name: string): Promise<string> {
  const id = await metaApplicationId(name);
  if (!id) throw new Error(`MetaApplication not found: ${name}`);
  return id;
}

async function createBareUser(companyId: string): Promise<string> {
  const created = await User.Create(
    {
      Username: uid('bare'),
      PasswordHash: 'test',
      FirstName: 'B',
      LastName: 'U',
      CompanyId: companyId,
      CompanyIds: [companyId],
      IsActive: true,
    } as any,
    ['Id'] as any
  );
  return String((created as any)?.Id || '').trim();
}

test('host xml_ids materialize platform FieldDefault/AppSetting/PropertyDefinition packs', async () => {
  resetRequestContext();
  const expected: Array<{ module: string; name: string; model: string }> = [
    { module: 'base', name: 'rma_user_field_default_get', model: 'RoleMethodAccess' },
    { module: 'base', name: 'rfr_user_field_default_read', model: 'RoleFieldRule' },
    { module: 'base', name: 'rma_user_property_definition_search', model: 'RoleMethodAccess' },
    { module: 'base', name: 'rfr_user_property_definition_read', model: 'RoleFieldRule' },
    { module: 'base', name: 'rrr_user_property_definition_read', model: 'RoleRecordRule' },
    { module: 'auth', name: 'rma_user_field_default_get', model: 'RoleMethodAccess' },
    { module: 'auth', name: 'rrr_user_property_definition_read', model: 'RoleRecordRule' },
  ];
  const absentSysAdmin: Array<{ module: string; name: string }> = [
    { module: 'base', name: 'rma_admin_field_default_search' },
    { module: 'base', name: 'rfr_admin_field_default_read' },
    { module: 'base', name: 'rma_admin_app_setting_get' },
    { module: 'base', name: 'rfr_admin_app_setting_read' },
    { module: 'base', name: 'rma_admin_property_definition_search' },
    { module: 'base', name: 'rfr_admin_property_definition_read' },
    { module: 'base', name: 'rma_user_field_default_set' },
    { module: 'base', name: 'rfr_user_field_default_write' },
  ];
  await withPermissionGraphBypass(async () => {
    for (const { module, name, model } of expected) {
      const rows = await MetaModelData.Search(
        {
          And: [
            ['Module', '=', module],
            ['Name', '=', name],
          ],
        } as any,
        { fields: ['Id', 'Application', 'ModelName'], limit: 1 } as any
      );
      expect(Array.isArray(rows) && rows.length === 1).toBe(true);
      expect(String((rows as any)[0].Application)).toBe('auth');
      expect(String((rows as any)[0].ModelName)).toBe(model);
    }
    for (const { module, name } of absentSysAdmin) {
      const rows = await MetaModelData.Search(
        {
          And: [
            ['Module', '=', module],
            ['Name', '=', name],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect(Array.isArray(rows) && rows.length === 0).toBe(true);
    }
  });
});

test('gift pack: auth.user can FieldDefault/Get and is denied FieldDefault/Set and Delete', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  const out = await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const userId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const roleId = await withPermissionGraphBypass(async () => resolveRoleByCode('auth.user'));
      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          {
            UserId: { Id: userId } as any,
            RoleId: { Id: roleId } as any,
            GrantAllCompanies: true,
          } as any,
          ['Id'] as any
        );
      });
      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();
      const allowGet = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.FieldDefault/Get',
      });
      const denySet = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.FieldDefault/Set',
      });
      const denyDelete = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.FieldDefault/Delete',
      });
      return { allowGet, denySet, denyDelete };
    },
    { merge: false }
  );
  expect(out.allowGet?.allowed).toBe(true);
  expect(out.denySet?.allowed).toBe(false);
  expect(out.denyDelete?.allowed).toBe(false);
});

test('PR-C-2 gift pack: bootstrap seeds auth.admin global RR+FR and auth.user lookup packs', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId = uid('CFIX');
  await withModelContext(
    { activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any,
    async () => {
      const sysAdminRoleId = await resolveRoleByCode('auth.admin');
      const baseUserRoleId = await resolveRoleByCode('auth.user');
      const authAppId = await resolveApplicationId('auth');
      const baseAppId = await resolveApplicationId('base');
      const metaAppId = await resolveApplicationId('meta');

      const sysAdminRr = await RoleRecordRule.Search(
        {
          And: [
            ['RoleId', '=', sysAdminRoleId],
            ['Kind', '=', 'grant'],
            ['MetaModelId', 'is', null],
            ['MetaApplicationId', 'is', null],
            ['PermRead', '=', true],
            ['PermWrite', '=', true],
            ['PermCreate', '=', true],
            ['PermDelete', '=', true],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((sysAdminRr || []).length > 0).toBe(true);

      const sysAdminFr = await RoleFieldRule.Search(
        {
          And: [
            ['RoleId', '=', sysAdminRoleId],
            ['MetaModelId', 'is', null],
            ['MetaApplicationId', 'is', null],
            ['MetaFieldId', 'is', null],
            ['Op', '=', 'read'],
            ['Allow', '=', true],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((sysAdminFr || []).length > 0).toBe(true);

      const sysAdminFrWrite = await RoleFieldRule.Search(
        {
          And: [
            ['RoleId', '=', sysAdminRoleId],
            ['MetaModelId', 'is', null],
            ['MetaApplicationId', 'is', null],
            ['MetaFieldId', 'is', null],
            ['Op', '=', 'write'],
            ['Allow', '=', true],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((sysAdminFrWrite || []).length > 0).toBe(true);

      const passwordHashDenyXmlIds = [
        'rfr_admin_auth_user_password_hash_deny__read',
        'rfr_admin_auth_user_password_hash_deny__write',
        'rfr_user_auth_user_password_hash_deny__read',
        'rfr_user_auth_user_password_hash_deny__write',
      ];
      for (const name of passwordHashDenyXmlIds) {
        const rows = await MetaModelData.Search(
          {
            And: [
              ['Module', '=', 'auth'],
              ['Name', '=', name],
            ],
          } as any,
          { fields: ['Id'], limit: 1 } as any
        );
        expect(Array.isArray(rows) && rows.length === 0).toBe(true);
      }

      for (const appId of [authAppId, baseAppId, metaAppId]) {
        const rr = await RoleRecordRule.Search(
          {
            And: [
              ['RoleId', '=', baseUserRoleId],
              ['Kind', '=', 'grant'],
              ['MetaApplicationId', '=', appId],
              ['MetaModelId', 'is', null],
              ['PermRead', '=', true],
            ],
          } as any,
          { fields: ['Id'], limit: 1 } as any
        );
        expect((rr || []).length).toBe(0);

        const fr = await RoleFieldRule.Search(
          {
            And: [
              ['RoleId', '=', baseUserRoleId],
              ['MetaApplicationId', '=', appId],
              ['MetaModelId', 'is', null],
              ['MetaFieldId', 'is', null],
              ['Op', '=', 'read'],
              ['Allow', '=', true],
            ],
          } as any,
          { fields: ['Id'], limit: 1 } as any
        );
        expect((fr || []).length).toBe(0);
      }

      const companyModelId = await metaModelId('base', 'Company');
      expect(Boolean(companyModelId)).toBe(true);
      const companyRr = await RoleRecordRule.Search(
        {
          And: [
            ['RoleId', '=', baseUserRoleId],
            ['Kind', '=', 'grant'],
            ['MetaModelId', '=', companyModelId],
            ['PermRead', '=', true],
            ['PermWrite', '=', false],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((companyRr || []).length > 0).toBe(true);
      const companyFr = await RoleFieldRule.Search(
        {
          And: [
            ['RoleId', '=', baseUserRoleId],
            ['MetaModelId', '=', companyModelId],
            ['MetaFieldId', 'is', null],
            ['Op', '=', 'read'],
            ['Allow', '=', true],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((companyFr || []).length > 0).toBe(true);

      const languageModelId = await metaModelId('base', 'Language');
      expect(Boolean(languageModelId)).toBe(true);
      const languageRr = await RoleRecordRule.Search(
        {
          And: [
            ['RoleId', '=', baseUserRoleId],
            ['Kind', '=', 'grant'],
            ['MetaModelId', '=', languageModelId],
            ['PermRead', '=', true],
            ['PermWrite', '=', false],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((languageRr || []).length > 0).toBe(true);
      const languageFr = await RoleFieldRule.Search(
        {
          And: [
            ['RoleId', '=', baseUserRoleId],
            ['MetaModelId', '=', languageModelId],
            ['MetaFieldId', 'is', null],
            ['Op', '=', 'read'],
            ['Allow', '=', true],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((languageFr || []).length > 0).toBe(true);

      const propertyModelId = await metaModelId('base', 'PropertyDefinition');
      expect(Boolean(propertyModelId)).toBe(true);
      const propertyRr = await RoleRecordRule.Search(
        {
          And: [
            ['RoleId', '=', baseUserRoleId],
            ['Kind', '=', 'grant'],
            ['MetaModelId', '=', propertyModelId],
            ['PermRead', '=', true],
          ],
        } as any,
        { fields: ['Id'], limit: 1 } as any
      );
      expect((propertyRr || []).length > 0).toBe(true);

      const userModelId = await metaModelId('auth', 'User');
      expect(Boolean(userModelId)).toBe(true);
      const userRr = await RoleRecordRule.Search(
        {
          And: [
            ['RoleId', '=', baseUserRoleId],
            ['Kind', '=', 'grant'],
            ['MetaModelId', '=', userModelId],
            ['PermRead', '=', true],
            ['PermWrite', '=', true],
          ],
        } as any,
        { fields: ['Id', 'Condition'], limit: 1 } as any
      );
      expect((userRr || []).length > 0).toBe(true);
      const userCond = JSON.stringify((userRr as any)?.[0]?.Condition ?? '');
      expect(userCond.includes('$userId')).toBe(true);
      expect(userCond.includes('Id')).toBe(true);

      // Token/Session self-service grants must be owner-scoped (not TRUE).
      for (const modelName of ['Token', 'Session']) {
        const modelId = await metaModelId('auth', modelName);
        expect(Boolean(modelId)).toBe(true);
        const ownerRr = await RoleRecordRule.Search(
          {
            And: [
              ['RoleId', '=', baseUserRoleId],
              ['Kind', '=', 'grant'],
              ['MetaModelId', '=', modelId],
              ['PermCreate', '=', true],
              ['PermWrite', '=', true],
            ],
          } as any,
          { fields: ['Id', 'Condition'], limit: 1 } as any
        );
        expect((ownerRr || []).length > 0).toBe(true);
        const condText = JSON.stringify((ownerRr as any)?.[0]?.Condition ?? '');
        expect(condText.includes('$userId')).toBe(true);
        expect(condText.includes('UserId')).toBe(true);
      }
    },
    { merge: false }
  );
});

test('PR-C-2 gift pack: admin with auth.admin can read Company rows and columns', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();

  const companyId = uid('CADM');
  const out = await withModelContext(
    { activeCompanyId: companyId, enabledCompanyIds: [companyId] } as any,
    async () => {
      const admin = await resolveUserByUsername('admin');
      setIdentity(admin.id);
      clearAuthzCaches();
      disableAllowlist();

      return await withModelContext(
        { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
        async () => {
          const rr = await User.GetRecordRuleCondition({ Model: 'base.Company', Op: 'read' });
          const fr = await User.GetFieldRuleSpec('base.Company');
          const frUser = await User.GetFieldRuleSpec('auth.User');
          const ps = await User.GetPermissionState();
          return { rr, fr, frUser, ps };
        },
        { merge: false }
      );
    },
    { merge: false }
  );

  expect(String((out.rr as any)?.kind || '')).not.toBe('false');
  expect(Array.isArray((out.fr as any)?.denyReadFields)).toBe(true);
  expect(((out.fr as any)?.denyReadFields || []).includes('Name')).toBe(false);
  expect(((out.fr as any)?.denyWriteFields || []).includes('Name')).toBe(false);
  // PasswordHash is @Field({ secret: true }); interactive field rules deny it for every role.
  expect(((out.frUser as any)?.denyReadFields || []).includes('PasswordHash')).toBe(true);
  expect(((out.frUser as any)?.denyWriteFields || []).includes('PasswordHash')).toBe(true);
  expect(out.ps?.byCompany?.['*']?.ui?.routes).toEqual(['*']);
});

test('PR-C-2 gift pack: auth.user can read Company columns but not write them', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const c1 = { Id: uid('C1') };

  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createBareUser(c1.Id);
      const baseUserRoleId = await resolveRoleByCode('auth.user');
      await UserRole.Create(
        {
          UserId: { Id: userId } as any,
          RoleId: { Id: baseUserRoleId } as any,
          GrantAllCompanies: true,
        } as any,
        ['Id'] as any
      );

      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();

      return await withModelContext(
        { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
        async () => {
          const rrRead = await User.GetRecordRuleCondition({ Model: 'base.Company', Op: 'read' });
          const rrWrite = await User.GetRecordRuleCondition({ Model: 'base.Company', Op: 'write' });
          const frCompany = await User.GetFieldRuleSpec('base.Company');
          const frUser = await User.GetFieldRuleSpec('auth.User');
          return { rrRead, rrWrite, frCompany, frUser };
        },
        { merge: false }
      );
    },
    { merge: false }
  );

  expect(String((out.rrRead as any)?.kind || '')).not.toBe('false');
  expect(String((out.rrWrite as any)?.kind || '')).toBe('false');
  expect(((out.frCompany as any)?.denyReadFields || []).includes('Name')).toBe(false);
  expect(((out.frCompany as any)?.denyWriteFields || []).includes('Name')).toBe(true);

  // Profile writes are field-allowlisted; sensitive auth.User fields stay deny-write.
  // PasswordHash is secret: interactive field rules deny read and write for every role.
  expect(((out.frUser as any)?.denyWriteFields || []).includes('LanguageId')).toBe(false);
  expect(((out.frUser as any)?.denyWriteFields || []).includes('Timezone')).toBe(false);
  expect(((out.frUser as any)?.denyReadFields || []).includes('PasswordHash')).toBe(true);
  expect(((out.frUser as any)?.denyWriteFields || []).includes('PasswordHash')).toBe(true);
  expect(((out.frUser as any)?.denyWriteFields || []).includes('IsActive')).toBe(true);
  expect(((out.frUser as any)?.denyWriteFields || []).includes('CompanyId')).toBe(true);
  expect(((out.frUser as any)?.denyWriteFields || []).includes('CompanyIds')).toBe(true);
});

test('gift pack: stacking auth.admin with a deny role keeps admin Method/Field allow', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  const out = await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const userId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const adminRoleId = await withPermissionGraphBypass(async () => resolveRoleByCode('auth.admin'));
      const denyRole = await withPermissionGraphBypass(async () => {
        const created = await Role.Create(
          {
            Name: uid('deny_role'),
            Code: uid('DENY'),
            Description: 'stacked deny pack',
            IsActive: true,
            IsBuiltIn: false,
          } as any,
          ['Id'] as any
        );
        return String((created as any)?.Id || '');
      });
      const browseName = await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          { UserId: { Id: userId } as any, RoleId: { Id: adminRoleId } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
        await UserRole.Create(
          { UserId: { Id: userId } as any, RoleId: { Id: denyRole } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
        const userModelId = await metaModelId('auth', 'User');
        const browseRows = await MetaService.Search({ And: [['ModelId', '=', userModelId]] } as any, {
          fields: ['Id', 'Name'],
          limit: 5000,
        } as any);
        const browse = (browseRows || []).find(
          (r: any) =>
            String(r?.Name || '')
              .trim()
              .toLowerCase() === 'browse'
        );
        const browseId = String((browse as any)?.Id || '').trim();
        const name = String((browse as any)?.Name || '').trim();
        if (!browseId || !name) throw new Error('auth.User browse service not found');
        await RoleMethodAccess.Create(
          {
            RoleId: { Id: denyRole } as any,
            MetaServiceId: browseId,
            MetaModelId: null,
            MetaApplicationId: null,
            Allow: false,
          } as any,
          ['Id'] as any
        );
        await RoleFieldRule.Create(
          {
            RoleId: { Id: denyRole } as any,
            MetaModelId: userModelId,
            MetaFieldId: null,
            MetaApplicationId: null,
            Op: 'read',
            Allow: false,
          } as any,
          ['Id'] as any
        );
        return name;
      });
      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();
      const method = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: `/auth.User/${browseName}`,
      });
      const fr = await User.GetFieldRuleSpec('auth.User');
      return { method, fr };
    },
    { merge: false }
  );

  expect(out.method?.allowed).toBe(true);
  expect(((out.fr as any)?.denyReadFields || []).includes('Username')).toBe(false);
  expect(((out.fr as any)?.denyReadFields || []).includes('PasswordHash')).toBe(true);
});

test('PR-C-2 gift pack: role without packs remains deny-default empty', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const c1 = { Id: uid('C1') };

  const out = await withModelContext(
    { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
    async () => {
      const userId = await createBareUser(c1.Id);
      await withPermissionGraphBypass(async () => {
        await UserRole.Delete(['UserId', '=', userId] as any);
      });
      const bareRole = await Role.Create(
        {
          Name: uid('bare_role'),
          Code: uid('BARE'),
          Description: 'no gift pack',
          IsActive: true,
          IsBuiltIn: false,
        } as any,
        ['Id'] as any
      );
      await UserRole.Create(
        {
          UserId: { Id: userId } as any,
          RoleId: { Id: bareRole.Id } as any,
          GrantAllCompanies: false,
          GrantCompanyId: c1.Id,
        } as any,
        ['Id'] as any
      );

      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();

      return await withModelContext(
        { activeCompanyId: c1.Id, enabledCompanyIds: [c1.Id] } as any,
        async () => {
          const rr = await User.GetRecordRuleCondition({ Model: 'base.Company', Op: 'read' });
          const fr = await User.GetFieldRuleSpec('base.Company');
          return { rr, fr };
        },
        { merge: false }
      );
    },
    { merge: false }
  );

  expect(String((out.rr as any)?.kind || '')).toBe('false');
  expect(String((out.rr as any)?.reason || '')).toContain('no_grant');
  expect(((out.fr as any)?.denyReadFields || []).includes('Name')).toBe(true);
  expect(String((out.fr as any)?.reason || '')).toContain('deny_by_default');
});

test('gift pack: auth.user can Browse self and cannot Browse another user', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  const out = await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const selfId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const otherId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const roleId = await withPermissionGraphBypass(async () => resolveRoleByCode('auth.user'));
      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          { UserId: { Id: selfId } as any, RoleId: { Id: roleId } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
        await UserRole.Create(
          { UserId: { Id: otherId } as any, RoleId: { Id: roleId } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
      });
      setIdentity(selfId);
      clearAuthzCaches();
      disableAllowlist();
      const self = await User.Browse(selfId, ['Id', 'Username'] as any);
      let otherFailed = false;
      try {
        await User.Browse(otherId, ['Id', 'Username'] as any);
      } catch {
        otherFailed = true;
      }
      const searched = await User.Search([] as any, { fields: ['Id'], limit: 10 } as any);
      const counted = await User.Count([] as any);
      const browse = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.User/Browse',
      });
      const search = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.User/Search',
      });
      const count = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.User/Count',
      });
      const permissionState = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.User/GetPermissionState',
      });
      const switchCompany = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.User/SwitchCompanyScope',
      });
      const changePassword = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.User/ChangePassword',
      });
      return { self, otherFailed, searched, counted, browse, search, count, permissionState, switchCompany, changePassword, selfId };
    },
    { merge: false }
  );

  expect(String((out.self as any)?.Id || '')).toBe(out.selfId);
  expect(out.otherFailed).toBe(true);
  expect((out.searched || []).map((row: any) => String(row?.Id || ''))).toEqual([out.selfId]);
  expect(Number(out.counted)).toBe(1);
  expect(out.browse?.allowed).toBe(true);
  expect(out.search?.allowed).toBe(true);
  expect(out.count?.allowed).toBe(true);
  expect(out.permissionState?.allowed).toBe(true);
  expect(out.switchCompany?.allowed).toBe(true);
  expect(out.changePassword?.allowed).toBe(true);
});

test('gift pack: auth.user can read PropertyDefinition rows and cannot Search Role or MetaModel', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  const out = await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const userId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const roleId = await withPermissionGraphBypass(async () => resolveRoleByCode('auth.user'));
      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          { UserId: { Id: userId } as any, RoleId: { Id: roleId } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
      });
      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();
      const propertyRr = await User.GetRecordRuleCondition({ Model: 'base.PropertyDefinition', Op: 'read' });
      const propertyFr = await User.GetFieldRuleSpec('base.PropertyDefinition');
      const propertySearch = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.PropertyDefinition/Search',
      });
      const propertyBrowse = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.PropertyDefinition/Browse',
      });
      const propertyCount = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.PropertyDefinition/Count',
      });
      const roleSearch = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.Role/Search',
      });
      const metaModelSearch = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/meta.MetaModel/Search',
      });
      return {
        propertyRr,
        propertyFr,
        propertySearch,
        propertyBrowse,
        propertyCount,
        roleSearch,
        metaModelSearch,
      };
    },
    { merge: false }
  );

  expect(String((out.propertyRr as any)?.kind || '')).not.toBe('false');
  expect(((out.propertyFr as any)?.denyReadFields || []).includes('TargetModel')).toBe(false);
  expect(out.propertySearch?.allowed).toBe(true);
  expect(out.propertyBrowse?.allowed).toBe(false);
  expect(out.propertyCount?.allowed).toBe(false);
  expect(out.roleSearch?.allowed).toBe(false);
  expect(out.metaModelSearch?.allowed).toBe(false);
});

test('gift pack: auth.user can look up Language and UpdateById self; Count stays denied', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  const out = await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const userId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const roleId = await withPermissionGraphBypass(async () => resolveRoleByCode('auth.user'));
      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          { UserId: { Id: userId } as any, RoleId: { Id: roleId } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
      });
      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();
      const languageRr = await User.GetRecordRuleCondition({ Model: 'base.Language', Op: 'read' });
      const languageFr = await User.GetFieldRuleSpec('base.Language');
      const languageSearch = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.Language/Search',
      });
      const languageBrowse = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.Language/Browse',
      });
      const languageNameSearch = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.Language/NameSearch',
      });
      const languageCount = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.Language/Count',
      });
      const updateById = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/auth.User/UpdateById',
      });
      const companyCount = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/base.Company/Count',
      });
      return {
        languageRr,
        languageFr,
        languageSearch,
        languageBrowse,
        languageNameSearch,
        languageCount,
        updateById,
        companyCount,
      };
    },
    { merge: false }
  );

  expect(String((out.languageRr as any)?.kind || '')).not.toBe('false');
  expect(((out.languageFr as any)?.denyReadFields || []).includes('Name')).toBe(false);
  expect(out.languageSearch?.allowed).toBe(true);
  expect(out.languageBrowse?.allowed).toBe(true);
  expect(out.languageNameSearch?.allowed).toBe(true);
  expect(out.languageCount?.allowed).toBe(false);
  expect(out.updateById?.allowed).toBe(true);
  expect(out.companyCount?.allowed).toBe(false);
});

test('gift pack: auth.user can look up Company Browse/NameSearch and State/City/UoMCategory', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  const out = await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const userId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const roleId = await withPermissionGraphBypass(async () => resolveRoleByCode('auth.user'));
      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          { UserId: { Id: userId } as any, RoleId: { Id: roleId } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
      });
      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();

      const check = async (fullName: string) =>
        User.CheckMethodAccess({
          CompanyId: admin.companyId,
          ServiceFullName: fullName,
        });

      return {
        companyBrowse: await check('/base.Company/Browse'),
        companyNameSearch: await check('/base.Company/NameSearch'),
        companyCount: await check('/base.Company/Count'),
        stateRr: await User.GetRecordRuleCondition({ Model: 'base.State', Op: 'read' }),
        stateFr: await User.GetFieldRuleSpec('base.State'),
        stateSearch: await check('/base.State/Search'),
        stateBrowse: await check('/base.State/Browse'),
        stateNameSearch: await check('/base.State/NameSearch'),
        stateCount: await check('/base.State/Count'),
        cityRr: await User.GetRecordRuleCondition({ Model: 'base.City', Op: 'read' }),
        cityFr: await User.GetFieldRuleSpec('base.City'),
        citySearch: await check('/base.City/Search'),
        cityBrowse: await check('/base.City/Browse'),
        cityNameSearch: await check('/base.City/NameSearch'),
        cityCount: await check('/base.City/Count'),
        uomCategoryRr: await User.GetRecordRuleCondition({ Model: 'base.UoMCategory', Op: 'read' }),
        uomCategoryFr: await User.GetFieldRuleSpec('base.UoMCategory'),
        uomCategorySearch: await check('/base.UoMCategory/Search'),
        uomCategoryBrowse: await check('/base.UoMCategory/Browse'),
        uomCategoryNameSearch: await check('/base.UoMCategory/NameSearch'),
        uomCategoryCount: await check('/base.UoMCategory/Count'),
      };
    },
    { merge: false }
  );

  expect(out.companyBrowse?.allowed).toBe(true);
  expect(out.companyNameSearch?.allowed).toBe(true);
  expect(out.companyCount?.allowed).toBe(false);

  expect(String((out.stateRr as any)?.kind || '')).not.toBe('false');
  expect(((out.stateFr as any)?.denyReadFields || []).includes('Name')).toBe(false);
  expect(out.stateSearch?.allowed).toBe(true);
  expect(out.stateBrowse?.allowed).toBe(true);
  expect(out.stateNameSearch?.allowed).toBe(true);
  expect(out.stateCount?.allowed).toBe(false);

  expect(String((out.cityRr as any)?.kind || '')).not.toBe('false');
  expect(((out.cityFr as any)?.denyReadFields || []).includes('Name')).toBe(false);
  expect(out.citySearch?.allowed).toBe(true);
  expect(out.cityBrowse?.allowed).toBe(true);
  expect(out.cityNameSearch?.allowed).toBe(true);
  expect(out.cityCount?.allowed).toBe(false);

  expect(String((out.uomCategoryRr as any)?.kind || '')).not.toBe('false');
  expect(((out.uomCategoryFr as any)?.denyReadFields || []).includes('Name')).toBe(false);
  expect(out.uomCategorySearch?.allowed).toBe(true);
  expect(out.uomCategoryBrowse?.allowed).toBe(true);
  expect(out.uomCategoryNameSearch?.allowed).toBe(true);
  expect(out.uomCategoryCount?.allowed).toBe(false);
});

test('gift pack: auth.user cannot EnsureImportExternalId; auth.admin still can', async () => {
  resetRequestContext();
  setupAllowlistForFixtures();
  const mapping = await withPermissionGraphBypass(async () =>
    MetaModelData.Search(
      {
        And: [
          ['Module', '=', 'auth'],
          ['Name', '=', 'rma_user_ensure_import_external_id'],
        ],
      } as any,
      { fields: ['Id'], limit: 1 } as any
    )
  );
  expect(Array.isArray(mapping) && mapping.length === 0).toBe(true);

  const admin = await withPermissionGraphBypass(async () => resolveUserByUsername('admin'));
  const out = await withModelContext(
    { activeCompanyId: admin.companyId, enabledCompanyIds: [admin.companyId] } as any,
    async () => {
      const userId = await withPermissionGraphBypass(async () => createBareUser(admin.companyId));
      const roleId = await withPermissionGraphBypass(async () => resolveRoleByCode('auth.user'));
      await withPermissionGraphBypass(async () => {
        await UserRole.Create(
          { UserId: { Id: userId } as any, RoleId: { Id: roleId } as any, GrantAllCompanies: true } as any,
          ['Id'] as any
        );
      });
      setIdentity(userId);
      clearAuthzCaches();
      disableAllowlist();
      const baseUser = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/meta.MetaModelData/EnsureImportExternalId',
      });
      setIdentity(admin.id);
      clearAuthzCaches();
      const sysAdmin = await User.CheckMethodAccess({
        CompanyId: admin.companyId,
        ServiceFullName: '/meta.MetaModelData/EnsureImportExternalId',
      });
      return { baseUser, sysAdmin };
    },
    { merge: false }
  );

  expect(out.baseUser?.allowed).toBe(false);
  expect(out.sysAdmin?.allowed).toBe(true);
});
