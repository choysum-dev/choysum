// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  clearResourceDeclarations,
  defineAction,
  defineMenu,
  defineModelActions,
  defineRoute,
  getResourceDeclaration,
  getResourceDeclarationFromMeta,
  listResourceDeclarations,
} from './index';
import { createTranslate } from '../../service/i18n';

test('resource declaration helpers: defineRoute maps title to pageTitle and injects resourceId and routeSequence', () => {
  clearResourceDeclarations();
  const route = defineRoute('auth.route.user_list', {
    actions: ['auth.action.user_create'],
    defaultRoles: ['auth.user', ' auth.user '],
    override: true,
    requires: [{ model: 'auth.User' }, { model: 'auth.User', method: 'Browse' }],
    sequence: 30,
    path: '/auth/users',
    name: 'UserList',
    title: 'User List',
  } as any);

  expect((route as any).meta?.resourceId).toBe('auth.route.user_list');
  expect((route as any).meta?.routeSequence).toBe(30);
  expect((route as any).meta?.pageTitle).toBe('User List');
  // Collection route ids (*_list) default KeepAlive.
  expect((route as any).meta?.keepAlive).toBe(true);
  expect(getResourceDeclarationFromMeta((route as any).meta)).toEqual({
    id: 'auth.route.user_list',
    kind: 'route',
    title: 'User List',
    sequence: 30,
    path: '/auth/users',
    actions: ['auth.action.user_create'],
    requires: [
      { kind: 'rpc', model: 'auth.User' },
      { kind: 'rpc', model: 'auth.User', method: 'Browse' },
    ],
    defaultRoles: ['auth.user'],
    override: true,
  });
  expect(getResourceDeclaration('auth.route.user_list')).toEqual(getResourceDeclarationFromMeta((route as any).meta));
  expect((route as any).actions).toBeUndefined();
});

test('resource declaration helpers: defineRoute preserves explicit pageTitle override', () => {
  clearResourceDeclarations();
  const route = defineRoute('auth.route.user_detail', {
    path: '/auth/users/:id',
    title: 'User Details',
    meta: { pageTitle: 'User Details - Dynamic Override' },
  } as any);

  expect((route as any).meta?.pageTitle).toBe('User Details - Dynamic Override');
  // Detail routes do not default KeepAlive.
  expect((route as any).meta?.keepAlive).toBeUndefined();
});

test('resource declaration helpers: defineRoute KeepAlive default and explicit override', () => {
  clearResourceDeclarations();
  const list = defineRoute('base.route.company_list', {
    path: 'base/companies',
    title: 'Company List',
  } as any);
  expect((list as any).meta?.keepAlive).toBe(true);

  const kanban = defineRoute('auth.route.token_kanban', {
    path: 'auth/tokens/kanban',
    title: 'Token Board',
  } as any);
  expect((kanban as any).meta?.keepAlive).toBe(true);

  // Browse ids without *_list/_kanban/_chart must set keepAlive explicitly.
  const catalog = defineRoute('meta.route.module_catalog', {
    path: 'meta/modules',
    title: 'Catalog',
  } as any);
  expect((catalog as any).meta?.keepAlive).toBeUndefined();

  const optedOut = defineRoute('base.route.address_list', {
    path: 'base/addresses',
    title: 'Address List',
    meta: { keepAlive: false },
  } as any);
  expect((optedOut as any).meta?.keepAlive).toBe(false);
});

test('resource declaration helpers: normalizes term reference titles to English fallbacks plus metadata', () => {
  clearResourceDeclarations();
  const { _lt } = createTranslate('auth');
  const reference = _lt('Users', { scope: 'auth.route.users' });
  const route = defineRoute('auth.route.users', {
    path: '/auth/users',
    title: reference,
  } as any);
  const menu = defineMenu('auth.menu.users', {
    path: '/auth/users',
    title: reference,
  });

  expect((route as any).meta.pageTitle).toBe('Users');
  expect((route as any).meta.pageTitleText).toEqual(reference);
  expect(menu.title).toBe('Users');
  expect(menu.titleText).toEqual(reference);
  expect(getResourceDeclaration('auth.route.users')).toMatchObject({
    title: 'Users',
    titleText: reference,
  });
});

test('resource declaration helpers: defineRoute strips actions from returned route config', () => {
  clearResourceDeclarations();
  const route = defineRoute('auth.route.user_detail', {
    path: '/auth/users/:id',
    actions: ['auth.action.user_edit', 'auth.action.user_delete'],
  } as any);

  expect((route as any).meta?.resourceId).toBe('auth.route.user_detail');
  expect((route as any).actions).toBeUndefined();
});

test('resource declaration helpers: defineMenu maps sequence to order and injects resourceId', () => {
  clearResourceDeclarations();
  const menu = defineMenu('auth.menu.user_list', {
    title: 'User List',
    defaultRoles: ['auth.user'],
    requires: [{ model: 'auth.User' }],
    sequence: 30,
    path: '/auth/users',
  });

  expect(menu.id).toBe('auth.menu.user_list');
  expect(menu.order).toBe(30);
  expect((menu.meta as any)?.resourceId).toBe('auth.menu.user_list');
  expect(getResourceDeclarationFromMeta(menu.meta as any)).toMatchObject({
    id: 'auth.menu.user_list',
    kind: 'menu',
    title: 'User List',
    sequence: 30,
    path: '/auth/users',
    requires: [{ kind: 'rpc', model: 'auth.User' }],
    defaultRoles: ['auth.user'],
    override: false,
  });
});

test('resource declaration helpers: defineAction returns stable id and registers explicit action declaration', () => {
  clearResourceDeclarations();
  const action = defineAction('auth.action.user_export', {
    defaultRoles: ['auth.user'],
    requires: [{ model: 'auth.User', method: 'Export' }],
    title: 'Export Users',
  });

  expect(action).toBe('auth.action.user_export');
  expect(getResourceDeclaration('auth.action.user_export')).toEqual({
    id: 'auth.action.user_export',
    kind: 'action',
    title: 'Export Users',
    sequence: undefined,
    requires: [{ kind: 'rpc', model: 'auth.User', method: 'Export' }],
    defaultRoles: ['auth.user'],
    override: false,
  });
});

test('resource declaration helpers: lists registered declarations for route menu and action uniformly', () => {
  clearResourceDeclarations();
  defineRoute('demo.route.list', {
    path: '/demo',
    requires: [{ model: 'demo.Model' }],
  } as any);
  defineMenu('demo.menu.list', {
    path: '/demo',
  });
  defineAction('demo.action.open', {
    title: 'Open',
  });

  expect(listResourceDeclarations().map(item => item.id)).toEqual(['demo.route.list', 'demo.menu.list', 'demo.action.open']);
});

test('resource declaration helpers: defineModelActions accepts display config and generates snake ids', () => {
  clearResourceDeclarations();
  const actions = defineModelActions('auth.UserRole', {
    entityTitle: 'User Role',
    titles: { delete: 'Deactivate User Role' },
    exclude: ['delete'],
  });

  expect(actions.create).toBe('auth.action.user_role_create');
  expect(actions.edit).toBe('auth.action.user_role_edit');
  expect(actions.copy).toBe('auth.action.user_role_copy');
  expect(actions.restore).toBe('auth.action.user_role_restore');
  expect(actions.delete).toBeUndefined();
  expect(getResourceDeclaration('auth.action.user_role_create')).toMatchObject({
    id: 'auth.action.user_role_create',
    kind: 'action',
    title: 'Create User Role',
    requires: [],
    defaultRoles: [],
    override: false,
  });
  expect(getResourceDeclaration('auth.action.user_role_edit')).toMatchObject({
    title: 'Edit User Role',
  });
});

test('resource declaration helpers: defineModelActions registers term reference titles for model actions', () => {
  clearResourceDeclarations();
  const { _lt } = createTranslate('base', { scope: 'web/views/CountryListView' });
  const reference = _lt('Country');
  const actions = defineModelActions('base.Country', { entityTitle: reference });

  expect(actions.create).toBe('base.action.country_create');
  expect(getResourceDeclaration('base.action.country_create')).toMatchObject({
    id: 'base.action.country_create',
    kind: 'action',
    title: 'Create Country',
    titleText: createTranslate('base', { scope: 'web/views/CountryListView' })._lt('Create Country'),
    requires: [],
    defaultRoles: [],
  });
});

test('resource declaration helpers: defineModelActions returns empty map on invalid model id', () => {
  clearResourceDeclarations();
  expect(defineModelActions('invalid')).toEqual({});
  expect(defineModelActions('auth.')).toEqual({});
  expect(defineModelActions('.User')).toEqual({});
});

test('resource declaration helpers: throws on invalid resource requires, default roles, and actions', () => {
  clearResourceDeclarations();
  expect(() =>
    defineRoute('demo.route.invalid_requires', {
      path: '/demo',
      requires: { model: 'demo.Model' } as any,
    } as any)
  ).toThrow('invalid_resource_requires');

  expect(() =>
    defineRoute('demo.route.blank_model', {
      path: '/demo',
      requires: [{ model: ' ' }],
    } as any)
  ).toThrow('invalid_resource_requires');

  expect(() =>
    defineRoute('demo.route.non_object_require', {
      path: '/demo',
      requires: ['auth.User'] as any,
    } as any)
  ).toThrow('invalid_resource_requires');

  expect(() =>
    defineRoute('demo.route.numeric_model', {
      path: '/demo',
      requires: [{ model: 1 as any }],
    } as any)
  ).toThrow('invalid_resource_requires');

  expect(() =>
    defineRoute('demo.route.object_method', {
      path: '/demo',
      requires: [{ model: 'demo.Model', method: {} as any }],
    } as any)
  ).toThrow('invalid_resource_requires');

  expect(() =>
    defineRoute('demo.route.http_kind', {
      path: '/demo',
      requires: [{ kind: 'http' as any, model: 'demo.Model' }],
    } as any)
  ).toThrow('invalid_resource_requires');

  expect(() =>
    defineRoute('demo.route.invalid_roles', {
      path: '/demo',
      defaultRoles: 'auth.user' as any,
    } as any)
  ).toThrow('invalid_resource_default_roles');

  expect(() =>
    defineRoute('demo.route.non_string_roles', {
      path: '/demo',
      defaultRoles: [1] as any,
    } as any)
  ).toThrow('invalid_resource_default_roles');

  expect(() =>
    defineRoute('demo.route.invalid_actions', {
      path: '/demo',
      actions: 1 as any,
    } as any)
  ).toThrow('invalid_resource_actions');

  expect(() =>
    defineRoute('demo.route.non_string_actions', {
      path: '/demo',
      actions: [null] as any,
    } as any)
  ).toThrow('invalid_resource_actions');
});

test('resource declaration helpers: accepts nullish list fields and blank/duplicate string entries as empty', () => {
  clearResourceDeclarations();
  const route = defineRoute('demo.route.nullish_lists', {
    path: '/demo',
    requires: null as any,
    defaultRoles: null as any,
    actions: undefined,
    sequence: '',
  } as any);

  expect(getResourceDeclarationFromMeta((route as any).meta)).toMatchObject({
    requires: [],
    defaultRoles: [],
    actions: [],
    sequence: undefined,
  });
  expect((route as any).meta?.routeSequence).toBeUndefined();

  const menu = defineMenu('demo.menu.nullish_sequence', {
    title: 'Demo',
    sequence: '' as any,
  });
  expect(menu.order).toBeUndefined();
  expect(getResourceDeclarationFromMeta(menu.meta as any)?.sequence).toBeUndefined();
});

test('resource declaration helpers: dedupes requires and rejects invalid sequence values', () => {
  clearResourceDeclarations();
  const route = defineRoute('demo.route.dedupe_requires', {
    path: '/demo',
    requires: [
      { model: 'demo.Model', method: 'Browse' },
      { model: 'demo.Model', method: 'Browse' },
      { model: 'demo.Model' },
    ],
    defaultRoles: ['role.a', '', 'role.a', '  role.b  '],
    actions: ['a1', 'a1', '  a2  ', ''],
    sequence: 0,
  } as any);

  expect(getResourceDeclarationFromMeta((route as any).meta)).toMatchObject({
    requires: [
      { kind: 'rpc', model: 'demo.Model', method: 'Browse' },
      { kind: 'rpc', model: 'demo.Model' },
    ],
    defaultRoles: ['role.a', 'role.b'],
    actions: ['a1', 'a2'],
    sequence: 0,
  });

  expect(() =>
    defineRoute('demo.route.bad_sequence', {
      path: '/demo',
      sequence: -1,
    } as any)
  ).toThrow();

  expect(() =>
    defineRoute('demo.route.obj_sequence', {
      path: '/demo',
      sequence: true as any,
    } as any)
  ).toThrow();
});
