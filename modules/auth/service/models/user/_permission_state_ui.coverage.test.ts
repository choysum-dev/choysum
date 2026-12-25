// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext, withUser } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';
import Role from '../role';
import RoleMethodAccess from '../role_method_access';
import RoleUiResource from '../role_ui_resource';
import User from './user';
import UserRole from '../user_role';
import { ensureRequestContext } from '@/auth/service/tests/_request_context_fixtures';
import { dropBootstrapUserGrant } from '@/auth/service/tests/_request_context_fixtures';
import { resolveChoysum } from '@/core/service/runtime/choysum_runtime';
import { createServiceByModel as createMetaUi } from '@/core/service/rpc';
import { Repository } from '@/core/service/orm/repository/repository';

const MetaUiResource = createMetaUi<any>('meta.MetaUiResource');

const Company = createServiceByModel<typeof CompanyModel>('base.Company');

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

function db(): any {
  const ambient: any = resolveChoysum();
  const globalRoot: any = ((globalThis as any).$choysum ??= {});
  const root = ambient || globalRoot;
  if (!root.db) root.db = {};
  if (ambient && ambient !== globalRoot) {
    globalRoot.db = root.db;
  }
  (globalThis as any).$choysum = globalRoot.db ? globalRoot : root;
  return root.db;
}

test('PermissionState SQL catalog and global UI star cover query fallbacks', async () => {
  ensureRequestContext();
  const companies = await withPermissionGraphBypass(() =>
    Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any)
  );
  const mainId = String((companies as any)?.[0]?.Id || '').trim();
  const store = db();
  const prevQuery = store.query;

  await withContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('psui'),
        PasswordHash: 'test',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const userId = String(user.Id);
    await dropBootstrapUserGrant(userId);
    await withPermissionGraphBypass(async () => UserRole.Delete(['UserId', '=', userId] as any));

    const role = await Role.Create(
      { Name: uid('psrole'), Code: uid('PSR'), Description: 'star', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    const roleId = String(role.Id);
    await UserRole.Create(
      {
        UserId: { Id: userId },
        RoleId: { Id: roleId },
        GrantAllCompanies: false,
        GrantCompanyId: mainId,
      } as any,
      ['Id'] as any
    );
    const menu = await withPermissionGraphBypass(() =>
      MetaUiResource.Create(
        { Name: uid('psmenu'), Type: 'MENU', Requires: [], Module: 'auth' } as any,
        ['Id'] as any
      )
    );
    await RoleUiResource.Create(
      { RoleId: { Id: roleId }, MetaUiResourceId: { Id: (menu as any).Id }, Allow: true } as any,
      ['Id'] as any
    );
    const jsCtx = ensureRequestContext();
    jsCtx.identity = { ...(jsCtx.identity || {}), userId };
    jsCtx.req = { ...(jsCtx.req || {}), depth: 0, fieldRuleMode: 'skip', recordRuleMode: '', recordRuleAllow: [] };

    let catalogQueries = 0;
    store.query = async (sql: string, params?: string) => {
      if (String(sql).includes('FROM meta_ui_resource') && String(sql).includes("type = 'ACTION'")) {
        return JSON.stringify([{ REQUIRES: '[]' }, { requires: 'not-json' }, { requires: [] }]);
      }
      if (String(sql).includes('FROM meta_model')) {
        return [{ APPLICATION: 'auth', NAME: 'User' }];
      }
      if (String(sql).includes('FROM meta_ui_resource')) {
        catalogQueries += 1;
        return [
          {
            ID: 'r1',
            NAME: 'Users',
            TYPE: 'MENU',
            REQUIRES: 'not-json',
            PARENT_ID: '',
            META_APPLICATION_ID: '',
          },
          { other: true },
        ];
      }
      return typeof prevQuery === 'function' ? prevQuery(sql, params ?? '[]') : [];
    };
    const catalog = await withUser(userId, () => User.GetPermissionState());
    expect(catalogQueries).toBeGreaterThan(0);
    expect(catalog.byCompany).toBeTruthy();
    expect(Array.isArray(catalog.byCompany[mainId]?.ui?.routes ?? catalog.byCompany['*']?.ui?.routes ?? [])).toBe(true);

    store.query = async (sql: string, params?: string) => {
      if (String(sql).includes('FROM meta_ui_resource') && String(sql).includes("type = 'ACTION'")) {
        return 'not-array';
      }
      if (String(sql).includes('FROM meta_model')) {
        throw new Error('model query failed');
      }
      if (String(sql).includes('FROM meta_ui_resource')) {
        throw new Error('catalog query failed');
      }
      return typeof prevQuery === 'function' ? prevQuery(sql, params ?? '[]') : [];
    };
    const fallback = await withUser(userId, () => User.GetPermissionState());
    expect(fallback.byCompany).toBeTruthy();

    store.query = async (sql: string, params?: string) => {
      if (String(sql).includes('meta_ui_resource') || String(sql).includes('meta_model')) {
        throw new Error('query boom');
      }
      return typeof prevQuery === 'function' ? prevQuery(sql, params ?? '[]') : [];
    };
    const thrown = await withUser(userId, () => User.GetPermissionState());
    expect(thrown.byCompany).toBeTruthy();

    store.query = async (sql: string, params?: string) => {
      if (String(sql).includes('FROM meta_ui_resource') && String(sql).includes("type = 'ACTION'")) {
        return [{ requires: 'not-json' }, null, 'skip'];
      }
      if (String(sql).includes('FROM meta_ui_resource')) {
        return [null, 'skip', { other: true, requires: '{bad' }];
      }
      return typeof prevQuery === 'function' ? prevQuery(sql, params ?? '[]') : [];
    };
    const oddRows = await withUser(userId, () => User.GetPermissionState());
    expect(oddRows.byCompany).toBeTruthy();

    store.query = async (sql: string, params?: string) => {
      return typeof prevQuery === 'function' ? prevQuery(sql, params ?? '[]') : [];
    };
  });


  store.query = prevQuery;
});

test('PermissionState denies a child menu when an ancestor is denied', async () => {
  ensureRequestContext();
  const companies = await withPermissionGraphBypass(() =>
    Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any)
  );
  const mainId = String((companies as any)?.[0]?.Id || '').trim();
  const MetaUiResource = createServiceByModel<any>('meta.MetaUiResource');
  const marker = uid('psanc');

  await withContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('psancu'),
        PasswordHash: 'test',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const userId = String(user.Id);
    await dropBootstrapUserGrant(userId);
    await withPermissionGraphBypass(async () => UserRole.Delete(['UserId', '=', userId] as any));

    const role = await Role.Create(
      { Name: uid('psancrole'), Code: uid('PSAR'), Description: 'ancestor-deny', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    const roleId = String(role.Id);
    await UserRole.Create(
      {
        UserId: { Id: userId },
        RoleId: { Id: roleId },
        GrantAllCompanies: false,
        GrantCompanyId: mainId,
      } as any,
      ['Id'] as any
    );
    await RoleMethodAccess.Create(
      {
        RoleId: { Id: roleId },
        Allow: true,
        MetaServiceId: null,
        MetaModelId: null,
        MetaApplicationId: null,
      } as any,
      ['Id'] as any
    );

    const parent = await withPermissionGraphBypass(() =>
      MetaUiResource.Create(
        { Name: `${marker}.parent`, Type: 'MENU', Requires: [], Module: 'auth' } as any,
        ['Id'] as any
      )
    );
    const child = await withPermissionGraphBypass(() =>
      MetaUiResource.Create(
        { Name: `${marker}.child`, Type: 'MENU', ParentId: { Id: (parent as any).Id }, Requires: [], Module: 'auth' } as any,
        ['Id'] as any
      )
    );
    await RoleUiResource.Create(
      { RoleId: { Id: roleId }, MetaUiResourceId: { Id: (parent as any).Id }, Allow: false } as any,
      ['Id'] as any
    );
    await RoleUiResource.Create(
      { RoleId: { Id: roleId }, MetaUiResourceId: { Id: (child as any).Id }, Allow: true } as any,
      ['Id'] as any
    );

    const jsCtx = ensureRequestContext();
    jsCtx.identity = { ...(jsCtx.identity || {}), userId };
    jsCtx.req = { ...(jsCtx.req || {}), depth: 0, fieldRuleMode: 'skip', recordRuleMode: '', recordRuleAllow: [] };
    const ps = await withUser(userId, () => User.GetPermissionState());
    const menus = ps.byCompany[mainId]?.ui?.menus ?? ps.byCompany['*']?.ui?.menus ?? [];
    expect(menus.includes(`${marker}.child`)).toBe(false);
  });
});

test('PermissionState global UI and method allows take the SQL star fast path', async () => {
  ensureRequestContext();
  const companies = await withPermissionGraphBypass(() =>
    Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any)
  );
  const mainId = String((companies as any)?.[0]?.Id || '').trim();
  const store = db();
  const prevQuery = store.query;

  await withContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const user = await User.Create(
      {
        Username: uid('psstar'),
        PasswordHash: 'test',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const userId = String(user.Id);
    await dropBootstrapUserGrant(userId);
    await withPermissionGraphBypass(async () => UserRole.Delete(['UserId', '=', userId] as any));

    const role = await Role.Create(
      { Name: uid('psstarrole'), Code: uid('PSSR'), Description: 'star-fast', IsActive: true, IsBuiltIn: false } as any,
      ['Id'] as any
    );
    const roleId = String(role.Id);
    await UserRole.Create(
      {
        UserId: { Id: userId },
        RoleId: { Id: roleId },
        GrantAllCompanies: false,
        GrantCompanyId: mainId,
      } as any,
      ['Id'] as any
    );
    await RoleUiResource.Create(
      {
        RoleId: { Id: roleId },
        Allow: true,
        MetaApplicationId: null,
        MetaUiResourceId: null,
      } as any,
      ['Id'] as any
    );
    await RoleMethodAccess.Create(
      {
        RoleId: { Id: roleId },
        Allow: true,
        MetaServiceId: null,
        MetaModelId: null,
        MetaApplicationId: null,
      } as any,
      ['Id'] as any
    );

    const jsCtx = ensureRequestContext();
    jsCtx.identity = { ...(jsCtx.identity || {}), userId };
    jsCtx.req = { ...(jsCtx.req || {}), depth: 0, fieldRuleMode: 'skip', recordRuleMode: '', recordRuleAllow: [] };

    const starred = await withUser(userId, () => User.GetPermissionState());
    expect(starred.byCompany[mainId]?.ui?.routes ?? starred.byCompany['*']?.ui?.routes).toEqual(['*']);
    expect(starred.byCompany[mainId]?.ui?.actions ?? starred.byCompany['*']?.ui?.actions).toEqual(['*']);

    store.query = async (sql: string, params?: string) => {
      const text = String(sql);
      if (text.includes("type = 'ACTION'")) {
        return [{ REQUIRES: '["rpc:/auth.User/Browse"]' }, { requires: 'not-json' }, { requires: [] }];
      }
      if (text.includes('FROM meta_model')) {
        throw new Error('model query failed');
      }
      if (typeof prevQuery === 'function') return prevQuery(sql, params ?? '[]');
      return '[]';
    };
    const lowered = await withUser(userId, () => User.GetPermissionState());
    expect(lowered.byCompany).toBeTruthy();

    store.query = async (sql: string, params?: string) => {
      if (String(sql).includes("type = 'ACTION'")) return 'not-array';
      if (typeof prevQuery === 'function') return prevQuery(sql, params ?? '[]');
      return '[]';
    };
    const searched = await withUser(userId, () => User.GetPermissionState());
    expect(searched.byCompany).toBeTruthy();

    store.query = async (sql: string, params?: string) => {
      if (String(sql).includes("type = 'ACTION'")) return 'not-array';
      if (typeof prevQuery === 'function') return prevQuery(sql, params ?? '[]');
      return '[]';
    };
    let searchThrew = false;
    const prevRepoSearch = Repository.prototype.search;
    Repository.prototype.search = async function (condition: unknown, options?: unknown) {
      if (JSON.stringify(condition ?? '').includes('ACTION')) {
        searchThrew = true;
        throw new Error('action requires search failed');
      }
      return prevRepoSearch.call(this, condition as any, options as any);
    };
    const prevSearch = MetaUiResource.Search;
    Object.defineProperty(MetaUiResource, 'Search', {
      configurable: true,
      writable: true,
      value: async () => {
        searchThrew = true;
        throw new Error('action requires search failed');
      },
    });
    try {
      const noQuery = await withUser(userId, () => User.GetPermissionState());
      expect(noQuery.byCompany).toBeTruthy();
      expect(searchThrew).toBe(true);
    } finally {
      Repository.prototype.search = prevRepoSearch;
      Object.defineProperty(MetaUiResource, 'Search', {
        configurable: true,
        writable: true,
        value: prevSearch,
      });
    }
  });

  store.query = prevQuery;
});
