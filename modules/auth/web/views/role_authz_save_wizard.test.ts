// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  analysisFromSaveAuthzResp,
  analysisNeedsWizard,
  groupMissingUiByType,
  roleSaveAuthzValues,
} from './role_authz_save_wizard';

test('analysisFromSaveAuthzResp maps backend incomplete lists onto the dialog', () => {
  const analysis = analysisFromSaveAuthzResp({
    Status: 'incomplete',
    MissingUi: [{ ResourceId: 'menu-child', Name: 'auth.menu.child', Type: 'MENU' }],
    MissingMethods: [{ RequireKey: 'rpc:/auth.User/Search' }],
    MethodConflicts: [{ RequireKey: 'rpc:/auth.User/UpdateById' }],
  });
  expect(analysis.missingUi).toEqual([
    { resourceId: 'menu-child', name: 'auth.menu.child', type: 'MENU' },
  ]);
  expect(analysis.missingMethods).toEqual([{ requireKey: 'rpc:/auth.User/Search' }]);
  expect(analysis.methodConflicts).toEqual([{ requireKey: 'rpc:/auth.User/UpdateById' }]);
  expect(analysisNeedsWizard(analysis)).toBe(true);
});

test('analysisFromSaveAuthzResp treats an empty saved payload as no wizard', () => {
  const analysis = analysisFromSaveAuthzResp({ Status: 'saved' });
  expect(analysisNeedsWizard(analysis)).toBe(false);
});

test('groupMissingUiByType keeps unknown types in the other bucket', () => {
  expect(groupMissingUiByType([{ resourceId: 'x', name: 'x', type: '' as any }])[0]?.type).toBe('');
});

test('groupMissingUiByType orders menus, routes, and actions', () => {
  expect(
    groupMissingUiByType([
      { resourceId: 'route-detail', name: 'base.route.country_detail', type: 'ROUTE' },
      { resourceId: 'menu-city', name: 'base.menu.city', type: 'MENU' },
      { resourceId: 'action-create', name: 'base.action.city_create', type: 'action' },
      { resourceId: 'route-create', name: 'base.route.country_create', type: 'ROUTE' },
    ]),
  ).toEqual([
    {
      type: 'MENU',
      items: [{ resourceId: 'menu-city', name: 'base.menu.city', type: 'MENU' }],
    },
    {
      type: 'ROUTE',
      items: [
        { resourceId: 'route-detail', name: 'base.route.country_detail', type: 'ROUTE' },
        { resourceId: 'route-create', name: 'base.route.country_create', type: 'ROUTE' },
      ],
    },
    {
      type: 'ACTION',
      items: [{ resourceId: 'action-create', name: 'base.action.city_create', type: 'action' }],
    },
  ]);
});

test('roleSaveAuthzValues copies Role write fields and drops display-only keys', () => {
  expect(
    roleSaveAuthzValues({
      Id: 'r1',
      Name: 'Ops',
      Code: 'ops',
      DisplayName: 'Ops',
      AccessUiResourceIds: ['route-list'],
      MethodAccesses: [{ Allow: true }],
      Users: [{ Id: 'u1' }],
      UserGrants: [{ Id: 'g1', UserId: 'u1' }],
    }),
  ).toEqual({
    Name: 'Ops',
    Code: 'ops',
    AccessUiResourceIds: ['route-list'],
    MethodAccesses: [{ Allow: true }],
    Users: [{ Id: 'u1' }],
    UserGrants: [{ Id: 'g1', UserId: 'u1' }],
  });
});

test('roleSaveAuthzValues rebuilds AccessUiResourceIds from UiResources tree rows', () => {
  expect(
    roleSaveAuthzValues({
      Name: 'Ops',
      Code: 'ops',
      AccessUiResourceIds: [],
      UiResources: [
        { Allow: true, MetaUiResourceId: { Id: 'route-list' } },
        { Allow: true, MetaApplicationId: 'app-base' },
        { Allow: false, MetaUiResourceId: 'route-denied' },
      ],
    }),
  ).toEqual({
    Name: 'Ops',
    Code: 'ops',
    AccessUiResourceIds: ['route-list'],
    UiResources: [
      { Allow: true, MetaUiResourceId: { Id: 'route-list' } },
      { Allow: true, MetaApplicationId: 'app-base' },
      { Allow: false, MetaUiResourceId: 'route-denied' },
    ],
  });
});
