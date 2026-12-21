// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  analyzeRoleAuthzSave,
  analysisNeedsWizard,
  applyRoleAuthzSaveSuggestions,
  buildWizardCatalog,
  evaluateDraftMethod,
  evaluateDraftUiResource,
  type RpcRequireTarget,
  type WizardResource,
} from './role_authz_save_wizard';

const parent: WizardResource = {
  id: 'menu-parent',
  name: 'auth.menu.parent',
  type: 'MENU',
  parentId: '',
  appId: 'app-auth',
  requires: [],
};
const child: WizardResource = {
  id: 'menu-child',
  name: 'auth.menu.child',
  type: 'MENU',
  parentId: 'menu-parent',
  appId: 'app-auth',
  requires: [],
};
const route: WizardResource = {
  id: 'route-list',
  name: 'auth.route.user_list',
  type: 'ROUTE',
  parentId: '',
  appId: 'app-auth',
  requires: ['rpc:/auth.User/Search'],
};
const action: WizardResource = {
  id: 'action-edit',
  name: 'auth.action.user_edit',
  type: 'ACTION',
  parentId: '',
  appId: 'app-auth',
  requires: ['rpc:/auth.User/UpdateById'],
};

const catalog = buildWizardCatalog(
  [parent, child, route, action].map((row) => ({
    Id: row.id,
    Name: row.name,
    Type: row.type,
    ParentId: row.parentId,
    MetaApplicationId: row.appId,
    Requires: row.requires,
  })),
  [{ MenuUiResourceId: 'menu-child', RouteUiResourceId: 'route-list' }],
  [{ RouteUiResourceId: 'route-list', ActionUiResourceId: 'action-edit' }],
);

const searchTarget: RpcRequireTarget = {
  requireKey: 'rpc:/auth.User/Search',
  modelKey: 'auth.User',
  method: 'Search',
  serviceId: 'svc-search',
  modelId: 'model-user',
  applicationId: 'app-auth',
};
const updateTarget: RpcRequireTarget = {
  requireKey: 'rpc:/auth.User/UpdateById',
  modelKey: 'auth.User',
  method: 'UpdateById',
  serviceId: 'svc-update',
  modelId: 'model-user',
  applicationId: 'app-auth',
};
const targets = new Map<string, RpcRequireTarget>([
  [searchTarget.requireKey, searchTarget],
  [updateTarget.requireKey, updateTarget],
]);

test('evaluateDraftUiResource: resource allow wins over global deny', () => {
  expect(
    evaluateDraftUiResource(
      [
        { MetaApplicationId: null, MetaUiResourceId: null, Allow: false },
        { MetaApplicationId: null, MetaUiResourceId: 'route-list', Allow: true },
      ],
      route,
    ),
  ).toBe('allow');
});

test('analyzeRoleAuthzSave: action grant suggests route, menu, and ancestors', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [{ MetaUiResourceId: 'action-edit', Allow: true }],
      MethodAccesses: [],
    },
    catalog,
    targets,
  );
  expect(analysis.missingUi.map((row) => row.resourceId).sort()).toEqual(['menu-child', 'menu-parent', 'route-list']);
  expect(analysis.missingMethods.map((row) => row.requireKey).sort()).toEqual([
    'rpc:/auth.User/Search',
    'rpc:/auth.User/UpdateById',
  ]);
  expect(analysisNeedsWizard(analysis)).toBe(true);
});

test('analyzeRoleAuthzSave: denied parent is not suggested', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [
        { MetaUiResourceId: 'menu-child', Allow: true },
        { MetaUiResourceId: 'menu-parent', Allow: false },
      ],
      MethodAccesses: [],
    },
    catalog,
    targets,
  );
  expect(analysis.missingUi.map((row) => row.resourceId)).toEqual([]);
});

test('analyzeRoleAuthzSave: Method deny is a conflict and is not overwritten', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [{ MetaUiResourceId: 'route-list', Allow: true }],
      MethodAccesses: [{ MetaServiceId: 'svc-search', Allow: false }],
    },
    catalog,
    targets,
  );
  expect(analysis.methodConflicts).toEqual([{ requireKey: 'rpc:/auth.User/Search' }]);
  expect(analysis.missingMethods).toEqual([]);
  const draft = {
    UiResources: [{ MetaUiResourceId: 'route-list', Allow: true }],
    MethodAccesses: [{ MetaServiceId: 'svc-search', Allow: false }],
  };
  applyRoleAuthzSaveSuggestions(draft, analysis);
  expect(draft.MethodAccesses).toEqual([{ MetaServiceId: 'svc-search', Allow: false }]);
});

test('applyRoleAuthzSaveSuggestions writes UI and Method allows', () => {
  const analysis = analyzeRoleAuthzSave(
    {
      UiResources: [{ MetaUiResourceId: 'route-list', Allow: true }],
      MethodAccesses: [],
    },
    catalog,
    targets,
  );
  const draft = {
    UiResources: [{ MetaUiResourceId: 'route-list', Allow: true }] as Array<Record<string, any>>,
    MethodAccesses: [] as Array<Record<string, any>>,
  };
  applyRoleAuthzSaveSuggestions(draft, analysis);
  expect(draft.UiResources.some((row) => row.MetaUiResourceId === 'menu-child' && row.Allow === true)).toBe(true);
  expect(draft.UiResources.some((row) => row.MetaUiResourceId === 'menu-parent' && row.Allow === true)).toBe(true);
  expect(draft.MethodAccesses.some((row) => row.MetaServiceId === 'svc-search' && row.Allow === true)).toBe(true);
});

test('evaluateDraftMethod: model allow covers a named service', () => {
  expect(evaluateDraftMethod([{ MetaModelId: 'model-user', Allow: true }], searchTarget)).toBe('allow');
});
