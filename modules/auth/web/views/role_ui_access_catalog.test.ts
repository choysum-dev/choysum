// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  actionsForRoutes,
  applyRoleUiAccessSwitch,
  buildRoleUiAccessCatalog,
  buildRoleUiAccessIndex,
  buildRoleUiAccessLazyCatalog,
  buildRoleUiAccessMenuChildren,
  buildRoleUiAccessUngroupedChildren,
  countRoleUiAccessForNode,
  countRoleUiAccessGrantForNode,
  mergeRoleUiAccessJoins,
  mergeRoleUiAccessResources,
  defaultRoleUiAccessRecord,
  grantTargetForLeaf,
  isRoleUiAccessDenied,
  isRoleUiAccessSwitchOn,
  matchesRoleUiAccessRow,
  roleUiAccessWildcardCover,
  pagesForMenu,
  parseRoleUiAccessLeaf,
  applicationProductLabel,
  routePathBelongsToMenu,
  settingsAppNameFromMenu,
  ungroupedRoutes,
} from './role_ui_access_catalog';

const labels = {
  catalog: 'UI Permissions',
  global: 'Global',
  ungroupedRoutes: 'Ungrouped routes',
};

const sampleResources = [
  {
    Id: 'menu-access',
    Title: 'Access Control',
    Name: 'access',
    Type: 'MENU',
    ParentId: null,
    ParentPath: 'menu-access/',
    Sequence: 1,
  },
  {
    Id: 'menu-users',
    Title: 'Users',
    Name: 'users',
    Type: 'MENU',
    ParentId: 'menu-access',
    ParentPath: 'menu-access/menu-users/',
    Sequence: 1,
    UiPath: '/auth/users',
    MetaApplicationId: 'app-auth',
  },
  {
    Id: 'menu-roles',
    Title: 'Roles',
    Name: 'roles',
    Type: 'MENU',
    ParentId: 'menu-access',
    ParentPath: 'menu-access/menu-roles/',
    Sequence: 2,
    UiPath: '/auth/roles',
    MetaApplicationId: 'app-auth',
  },
  {
    Id: 'route-users',
    Title: 'User List',
    Name: 'users.list',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 1,
    UiPath: '/auth/users',
    Requires: ['auth.User.Search'],
    MetaApplicationId: 'app-auth',
  },
  {
    Id: 'route-user-detail',
    Title: 'User',
    Name: 'users.detail',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 2,
    UiPath: '/auth/users/:id',
    MetaApplicationId: 'app-auth',
  },
  {
    Id: 'route-user-create',
    Title: 'Create User',
    Name: 'users.create',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 3,
    UiPath: '/auth/users/new',
    MetaApplicationId: 'app-auth',
  },
  {
    Id: 'route-roles',
    Title: 'Role List',
    Name: 'roles.list',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 1,
    UiPath: '/auth/roles',
    MetaApplicationId: 'app-auth',
  },
  {
    Id: 'route-login',
    Title: 'Login',
    Name: 'login',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 1,
    UiPath: '/login',
  },
  {
    Id: 'action-create',
    Title: 'Create',
    Name: 'users.create',
    Type: 'ACTION',
    ParentId: null,
    Sequence: 1,
  },
  {
    Id: 'action-edit',
    Title: 'Edit',
    Name: 'users.edit',
    Type: 'ACTION',
    ParentId: null,
    Sequence: 2,
  },
  {
    Id: 'menu-base',
    Title: 'Base Data',
    Name: 'base',
    Type: 'MENU',
    ParentId: null,
    Sequence: 2,
  },
];

const sampleMenuRoutes = [
  { MenuUiResourceId: 'menu-users', RouteUiResourceId: 'route-users' },
  { MenuUiResourceId: 'menu-users', RouteUiResourceId: 'route-user-detail' },
  { MenuUiResourceId: 'menu-users', RouteUiResourceId: 'route-user-create' },
  { MenuUiResourceId: 'menu-roles', RouteUiResourceId: 'route-roles' },
];
const sampleRouteActions = [
  { RouteUiResourceId: 'route-users', ActionUiResourceId: 'action-create' },
  { RouteUiResourceId: 'route-user-detail', ActionUiResourceId: 'action-create' },
  { RouteUiResourceId: 'route-user-detail', ActionUiResourceId: 'action-edit' },
];

function sampleIndex() {
  return buildRoleUiAccessIndex(sampleResources, sampleMenuRoutes, sampleRouteActions);
}

test('parseRoleUiAccessLeaf accepts selectable leaves and rejects folders', () => {
  const tree = buildRoleUiAccessCatalog(
    [{ Id: 'app-auth', Name: 'auth' }],
    sampleResources,
    sampleMenuRoutes,
    sampleRouteActions,
    labels,
  );
  expect(parseRoleUiAccessLeaf(tree[0])).toBeNull();
  expect(parseRoleUiAccessLeaf(tree[0]?.children?.[0])).toEqual({ scope: 'global' });
  expect(parseRoleUiAccessLeaf(tree[0]?.children?.[0]?.children?.[0])).toEqual({
    scope: 'application',
    applicationId: 'app-auth',
  });
  const menu = tree[0]?.children?.find((n) => n.__id === 'resource:menu-access');
  expect(parseRoleUiAccessLeaf(menu)).toEqual({ scope: 'menu', resourceId: 'menu-access' });
});

test('buildRoleUiAccessCatalog keeps ParentId menus and omits ROUTE/ACTION leaves', () => {
  const tree = buildRoleUiAccessCatalog(
    [
      { Id: 'app-auth', Name: 'auth' },
      { Id: 'app-base', Name: 'base' },
    ],
    sampleResources,
    sampleMenuRoutes,
    sampleRouteActions,
    labels,
  );

  expect(tree).toHaveLength(1);
  expect(tree[0]?.__id).toBe('catalog');
  expect(tree[0]?.__icon).toBeUndefined();
  expect(tree[0]?.children?.map((n) => n.__id)).toEqual([
    'global',
    'resource:menu-access',
    'resource:menu-base',
    'ungrouped-routes',
  ]);

  const general = tree[0]?.children?.find((n) => n.__id === 'global');
  expect(general?.__label).toBe('Global');
  expect(general?.__icon).toBeUndefined();
  expect(general?.__leafKnown).toBe(false);
  expect(general?.children?.map((n) => n.__id)).toEqual(['app:app-auth', 'app:app-base']);
  expect(general?.children?.map((n) => n.__label)).toEqual(['auth', 'base']);
  expect(general?.children?.every((n) => !n.__icon && n.__leafKnown && n.leaf?.scope === 'application')).toBe(
    true,
  );

  const access = tree[0]?.children?.find((n) => n.__id === 'resource:menu-access');
  expect(access?.__icon).toBe('menu');
  expect(access?.__leafKnown).toBe(false);
  expect(access?.leaf).toEqual({ scope: 'menu', resourceId: 'menu-access' });
  expect(access?.children?.map((n) => n.__id)).toEqual([
    'resource:menu-users',
    'resource:menu-roles',
  ]);

  const users = access?.children?.[0];
  expect(users?.children).toBeUndefined();
  expect(users?.leaf).toEqual({ scope: 'menu', resourceId: 'menu-users' });
  expect(users?.paneRouteIds).toEqual(['route-users', 'route-user-detail', 'route-user-create']);
  expect(users?.paneActionIds).toEqual(['action-create', 'action-edit']);

  const ungrouped = tree[0]?.children?.find((n) => n.__id === 'ungrouped-routes');
  expect(ungrouped?.children?.map((n) => n.__id)).toEqual(['resource:route-login']);
  expect(ungrouped?.children?.[0]?.leaf).toEqual({
    scope: 'ungrouped-route',
    resourceId: 'route-login',
  });
});

test('pagesForMenu uses persisted menu_route links only', () => {
  const index = sampleIndex();
  expect(pagesForMenu(index, 'menu-users')).toEqual([
    'route-users',
    'route-user-detail',
    'route-user-create',
  ]);
  expect(pagesForMenu(index, 'menu-roles')).toEqual(['route-roles']);
  expect(pagesForMenu(index, 'menu-access')).toEqual([]);
  expect(ungroupedRoutes(index)).toEqual(['route-login']);
  expect(actionsForRoutes(index, pagesForMenu(index, 'menu-users'))).toEqual([
    'action-create',
    'action-edit',
  ]);
  const exactOnly = buildRoleUiAccessIndex(
    sampleResources,
    [{ MenuUiResourceId: 'menu-users', RouteUiResourceId: 'route-users' }],
    sampleRouteActions,
  );
  expect(pagesForMenu(exactOnly, 'menu-users')).toEqual(['route-users']);
  expect(ungroupedRoutes(exactOnly)).toEqual([
    'route-login',
    'route-roles',
    'route-user-detail',
    'route-user-create',
  ]);
});

test('pagesForMenu lists a shared route on every linked menu', () => {
  const index = buildRoleUiAccessIndex(
    sampleResources,
    [
      ...sampleMenuRoutes,
      { MenuUiResourceId: 'menu-roles', RouteUiResourceId: 'route-users' },
    ],
    sampleRouteActions,
  );
  expect(pagesForMenu(index, 'menu-users')).toEqual([
    'route-users',
    'route-user-detail',
    'route-user-create',
  ]);
  expect(pagesForMenu(index, 'menu-roles')).toEqual(['route-roles', 'route-users']);
  expect(ungroupedRoutes(index)).toEqual(['route-login']);

  const tree = buildRoleUiAccessCatalog(
    [{ Id: 'app-auth', Name: 'auth' }],
    sampleResources,
    [
      ...sampleMenuRoutes,
      { MenuUiResourceId: 'menu-roles', RouteUiResourceId: 'route-users' },
    ],
    sampleRouteActions,
    labels,
  );
  const access = tree[0]?.children?.find((n) => n.__id === 'resource:menu-access');
  const users = access?.children?.find((n) => n.__id === 'resource:menu-users');
  const roles = access?.children?.find((n) => n.__id === 'resource:menu-roles');
  const rows = [{ Id: 'r1', MetaApplicationId: null, MetaUiResourceId: 'route-users' }];
  expect(countRoleUiAccessForNode(users, rows, index)).toBe(1);
  expect(countRoleUiAccessForNode(roles, rows, index)).toBe(1);
  expect(countRoleUiAccessForNode(access, rows, index)).toBe(1);
  expect(countRoleUiAccessGrantForNode(tree[0], rows, index)).toBe(1);
  expect(countRoleUiAccessGrantForNode(access, rows, index)).toBe(1);
  expect(countRoleUiAccessGrantForNode(users, rows, index)).toBe(1);
  expect(countRoleUiAccessGrantForNode(roles, rows, index)).toBe(1);
});

test('pagesForMenu keeps per-application create/detail routes on the materialized owner menu', () => {
  const resources = [
    {
      Id: 'menu-props-auth',
      Title: 'Property Definitions',
      Name: 'auth.menu.property_definitions',
      Type: 'MENU',
      Sequence: 1,
      UiPath: '/web/property-definitions/auth',
    },
    {
      Id: 'menu-props-sandbox',
      Title: 'Property Definitions',
      Name: 'sandbox.menu.property_definitions',
      Type: 'MENU',
      Sequence: 2,
      UiPath: '/web/property-definitions/sandbox',
    },
    {
      Id: 'route-props-auth',
      Title: 'Property Definitions',
      Name: 'auth.route.property_definition_list',
      Type: 'ROUTE',
      Sequence: 1,
      UiPath: '/web/property-definitions/auth',
    },
    {
      Id: 'route-props-create',
      Title: 'New Property Definition',
      Name: 'auth.route.property_definition_create',
      Type: 'ROUTE',
      Sequence: 2,
      UiPath: '/web/property-definitions/auth/new',
    },
    {
      Id: 'route-props-detail',
      Title: 'Property Definition',
      Name: 'auth.route.property_definition_detail',
      Type: 'ROUTE',
      Sequence: 3,
      UiPath: '/web/property-definitions/auth/:id',
    },
    {
      Id: 'route-props-sandbox-create',
      Title: 'New Property Definition',
      Name: 'sandbox.route.property_definition_create',
      Type: 'ROUTE',
      Sequence: 2,
      UiPath: '/web/property-definitions/sandbox/new',
    },
    {
      Id: 'route-login',
      Title: 'Login',
      Name: 'login',
      Type: 'ROUTE',
      UiPath: '/login',
    },
  ];
  const index = buildRoleUiAccessIndex(
    resources,
    [
      { MenuUiResourceId: 'menu-props-auth', RouteUiResourceId: 'route-props-auth' },
      { MenuUiResourceId: 'menu-props-auth', RouteUiResourceId: 'route-props-create' },
      { MenuUiResourceId: 'menu-props-auth', RouteUiResourceId: 'route-props-detail' },
      { MenuUiResourceId: 'menu-props-sandbox', RouteUiResourceId: 'route-props-sandbox-create' },
    ],
    [],
  );
  expect(routePathBelongsToMenu('/web/property-definitions/sandbox', '/web/property-definitions/sandbox/new')).toBe(
    true,
  );
  expect(routePathBelongsToMenu('/web/property-definitions/sandbox', '/web/property-definitions/auth/new')).toBe(false);
  expect(pagesForMenu(index, 'menu-props-auth')).toEqual([
    'route-props-auth',
    'route-props-create',
    'route-props-detail',
  ]);
  expect(pagesForMenu(index, 'menu-props-sandbox')).toEqual(['route-props-sandbox-create']);
  expect(ungroupedRoutes(index)).toEqual(['route-login']);
});

test('catalog labels prefer Title over resource Name', () => {
  const tree = buildRoleUiAccessCatalog(
    [],
    [
      {
        Id: 'menu-partner',
        Name: 'partner.menu.root',
        Title: 'Partner Management',
        Type: 'MENU',
        ParentId: null,
      },
    ],
    [],
    [],
    labels,
  );
  const dumped = JSON.stringify(tree);
  expect(dumped).toContain('Partner Management');
  expect(dumped).not.toContain('"__label":"partner.menu.root"');
});

test('applicationProductLabel prefers root menu title then module category', () => {
  expect(
    applicationProductLabel(
      'auth',
      [{ Name: 'auth', Category: 'User/Authentication' }],
      [{ Name: 'auth.menu.root', Title: 'Access Control', Type: 'MENU' }],
    ),
  ).toBe('Access Control');
  expect(applicationProductLabel('audit', [{ Name: 'audit', Category: 'Platform/Audit' }], [])).toBe(
    'Platform/Audit',
  );
  expect(applicationProductLabel('web', [{ Name: 'web', Category: '' }], [])).toBe('web');
  expect(settingsAppNameFromMenu('auth.menu.settings_app')).toBe('auth');
  expect(settingsAppNameFromMenu('web.menu.settings_app_core')).toBe('core');
});

test('matchesRoleUiAccessRow filters exclusive scopes', () => {
  expect(
    matchesRoleUiAccessRow(
      { MetaApplicationId: null, MetaUiResourceId: null },
      { scope: 'global' },
    ),
  ).toBe(true);
  expect(
    matchesRoleUiAccessRow(
      { MetaApplicationId: 'app-auth', MetaUiResourceId: null },
      { scope: 'global' },
    ),
  ).toBe(false);
  expect(
    matchesRoleUiAccessRow(
      { MetaApplicationId: 'app-auth', MetaUiResourceId: null },
      { scope: 'application', applicationId: 'app-auth' },
    ),
  ).toBe(true);
  expect(
    matchesRoleUiAccessRow(
      { MetaApplicationId: 'app-auth', MetaUiResourceId: 'menu-1' },
      { scope: 'application', applicationId: 'app-auth' },
    ),
  ).toBe(false);
  expect(
    matchesRoleUiAccessRow(
      { MetaApplicationId: null, MetaUiResourceId: 'route-users' },
      { scope: 'resource', resourceId: 'route-users' },
    ),
  ).toBe(true);
});

test('countRoleUiAccessForNode rolls pane routes/actions and descendant menus', () => {
  const tree = buildRoleUiAccessCatalog(
    [{ Id: 'app-auth', Name: 'auth' }],
    sampleResources,
    sampleMenuRoutes,
    sampleRouteActions,
    labels,
  );
  const rows = [
    { Id: 'g1', MetaApplicationId: null, MetaUiResourceId: null },
    { Id: 'a1', MetaApplicationId: 'app-auth', MetaUiResourceId: null },
    { Id: 'r1', MetaApplicationId: null, MetaUiResourceId: 'route-users' },
    { Id: 'r2', MetaApplicationId: null, MetaUiResourceId: 'action-create' },
  ];
  expect(countRoleUiAccessForNode(tree[0], rows)).toBe(4);
  expect(countRoleUiAccessForNode(tree[0]?.children?.[0], rows)).toBe(2);
  const access = tree[0]?.children?.find((n) => n.__id === 'resource:menu-access');
  expect(countRoleUiAccessForNode(access, rows)).toBe(2);
  expect(countRoleUiAccessForNode(access, [])).toBe(0);
  const users = access?.children?.find((n) => n.__id === 'resource:menu-users');
  expect(countRoleUiAccessForNode(users, rows)).toBe(2);
});

test('buildRoleUiAccessLazyCatalog keeps root menus unloaded and counts from the index', () => {
  const index = sampleIndex();
  const tree = buildRoleUiAccessLazyCatalog([{ Id: 'app-auth', Name: 'auth' }], index, labels);
  const access = tree[0]?.children?.find((n) => n.__id === 'resource:menu-access');
  expect(access?.children).toBeUndefined();
  expect(access?.__leafKnown).toBe(false);
  expect(tree[0]?.children?.find((n) => n.__id === 'ungrouped-routes')?.children).toBeUndefined();
  expect(buildRoleUiAccessMenuChildren(index, 'menu-access').map((n) => n.__id)).toEqual([
    'resource:menu-users',
    'resource:menu-roles',
  ]);
  expect(buildRoleUiAccessUngroupedChildren(index).map((n) => n.__id)).toEqual(['resource:route-login']);

  const rows = [
    { Id: 'g1', MetaApplicationId: null, MetaUiResourceId: null },
    { Id: 'a1', MetaApplicationId: 'app-auth', MetaUiResourceId: null },
    { Id: 'r1', MetaApplicationId: null, MetaUiResourceId: 'route-users' },
    { Id: 'r2', MetaApplicationId: null, MetaUiResourceId: 'action-create' },
  ];
  expect(countRoleUiAccessForNode(tree[0], rows, index)).toBe(4);
  expect(countRoleUiAccessForNode(access, rows, index)).toBe(2);
  const merged = mergeRoleUiAccessResources(index, [{ Id: 'menu-users', Title: 'Users', Type: 'MENU' }]);
  expect(merged.resourcesById.get('menu-users')?.Title).toBe('Users');
  expect(merged.resourcesById.get('menu-users')?.ParentId).toBe('menu-access');
});

test('countRoleUiAccessGrantForNode rolls unexpanded ancestor counts from ParentPath', () => {
  const rootOnly = buildRoleUiAccessIndex(
    sampleResources.filter((row) => row.Id === 'menu-access' || row.Id === 'menu-base'),
    [],
    [],
  );
  const tree = buildRoleUiAccessLazyCatalog([{ Id: 'app-auth', Name: 'auth' }], rootOnly, labels);
  const access = tree[0]?.children?.find((n) => n.__id === 'resource:menu-access');
  expect(access?.__leafKnown).toBe(true);
  expect(tree[0]?.children?.some((n) => n.__id === 'ungrouped-routes')).toBe(true);

  let lookup = mergeRoleUiAccessResources(rootOnly, [
    sampleResources.find((row) => row.Id === 'menu-users')!,
    sampleResources.find((row) => row.Id === 'route-users')!,
    sampleResources.find((row) => row.Id === 'route-user-detail')!,
    sampleResources.find((row) => row.Id === 'action-create')!,
  ]);
  lookup = mergeRoleUiAccessJoins(lookup, sampleMenuRoutes, [
    ...sampleRouteActions,
    { RouteUiResourceId: 'route-users', ActionUiResourceId: 'menu-users' },
    { RouteUiResourceId: '', ActionUiResourceId: 'action-create' },
  ]);
  const rows = [
    { Id: 'g1', MetaApplicationId: null, MetaUiResourceId: null },
    { Id: 'a1', MetaApplicationId: 'app-auth', MetaUiResourceId: null },
    { Id: 'r1', MetaApplicationId: null, MetaUiResourceId: 'route-users' },
    { Id: 'r2', MetaApplicationId: null, MetaUiResourceId: 'action-create' },
  ];
  expect(countRoleUiAccessGrantForNode(tree[0], rows, lookup)).toBe(4);
  expect(countRoleUiAccessGrantForNode(tree[0]?.children?.[0], rows, lookup)).toBe(2);
  expect(countRoleUiAccessGrantForNode(access, rows, lookup)).toBe(2);
  expect(countRoleUiAccessGrantForNode(access, [], lookup)).toBe(0);
});

test('applyRoleUiAccessSwitch upserts Allow and deletes the scope row', () => {
  const target = { scope: 'resource' as const, resourceId: 'menu-users' };
  const on = applyRoleUiAccessSwitch([], target, true);
  expect(on).toEqual([
    { Allow: true, MetaApplicationId: null, MetaUiResourceId: 'menu-users' },
  ]);
  expect(isRoleUiAccessSwitchOn(on, target)).toBe(true);

  const denied = [{ Allow: false, MetaApplicationId: null, MetaUiResourceId: 'menu-users' }];
  expect(isRoleUiAccessDenied(denied, target)).toBe(true);
  expect(isRoleUiAccessSwitchOn(denied, target)).toBe(false);
  const allowed = applyRoleUiAccessSwitch(denied, target, true);
  expect(allowed[0]?.Allow).toBe(true);

  expect(applyRoleUiAccessSwitch(allowed, target, false)).toEqual([]);
});

test('defaultRoleUiAccessRecord prefills exclusive scope ids', () => {
  expect(defaultRoleUiAccessRecord({ scope: 'global' })).toEqual({
    Allow: true,
    MetaApplicationId: null,
    MetaUiResourceId: null,
  });
  expect(
    defaultRoleUiAccessRecord({ scope: 'application', applicationId: 'app-auth' }),
  ).toEqual({
    Allow: true,
    MetaApplicationId: 'app-auth',
    MetaUiResourceId: null,
  });
  expect(
    defaultRoleUiAccessRecord({
      scope: 'resource',
      resourceId: 'route-users',
    }),
  ).toEqual({
    Allow: true,
    MetaApplicationId: null,
    MetaUiResourceId: 'route-users',
  });
  expect(
    defaultRoleUiAccessRecord({
      scope: 'menu',
      resourceId: 'menu-users',
    } as any),
  ).toEqual({
    Allow: true,
    MetaApplicationId: null,
    MetaUiResourceId: 'menu-users',
  });
});

test('grantTargetForLeaf and wildcard cover handle empty and application rows', () => {
  expect(grantTargetForLeaf(null)).toBeNull();
  expect(grantTargetForLeaf({ scope: 'global' })).toEqual({ scope: 'global' });
  expect(grantTargetForLeaf({ scope: 'application', applicationId: 'app-auth' })).toEqual({
    scope: 'application',
    applicationId: 'app-auth',
  });
  expect(grantTargetForLeaf({ scope: 'menu', resourceId: 'menu-users' })).toEqual({
    scope: 'resource',
    resourceId: 'menu-users',
  });
  expect(roleUiAccessWildcardCover([], null)).toBeNull();
  expect(
    roleUiAccessWildcardCover(
      [{ Allow: true, MetaApplicationId: 'app-auth', MetaUiResourceId: null }],
      { resourceId: 'menu-users', applicationId: 'app-auth' },
    ),
  ).toBe('application');
  expect(
    roleUiAccessWildcardCover(
      [{ Allow: true, MetaApplicationId: null, MetaUiResourceId: null }],
      { resourceId: 'menu-users' },
    ),
  ).toBe('global');
});

test('ungrouped-route grant counts include pane actions and parseLeaf rejects empty ids', () => {
  const index = buildRoleUiAccessIndex(
    [
      { Id: 'route-orphan', Type: 'ROUTE', Name: 'orphan' },
      { Id: 'action-orphan', Type: 'ACTION', Name: 'run' },
    ],
    [],
    [{ RouteUiResourceId: 'route-orphan', ActionUiResourceId: 'action-orphan' }],
  );
  expect(
    countRoleUiAccessGrantForNode(
      {
        __id: 'resource:route-orphan',
        leaf: { scope: 'ungrouped-route', resourceId: 'route-orphan' },
        paneActionIds: ['action-orphan'],
      } as any,
      [{ MetaUiResourceId: 'action-orphan', Allow: true }],
      index,
    ),
  ).toBe(1);
  expect(parseRoleUiAccessLeaf({ leaf: { scope: 'menu', resourceId: '' } } as any)).toBeNull();
  expect(parseRoleUiAccessLeaf({ leaf: { scope: 'application', applicationId: '' } } as any)).toBeNull();
  expect(parseRoleUiAccessLeaf({ leaf: { scope: 'other' } } as any)).toBeNull();
  const menuIndex = buildRoleUiAccessIndex(
    [
      { Id: 'menu-root', Type: 'MENU', Name: 'root' },
      { Id: 'menu-not-action', Type: 'MENU', Name: 'folder' },
    ],
    [],
    [{ RouteUiResourceId: 'route-x', ActionUiResourceId: 'menu-not-action' }],
  );
  expect(
    countRoleUiAccessGrantForNode(
      { __id: 'catalog' } as any,
      [{ MetaUiResourceId: 'menu-root', Allow: true }],
      menuIndex,
    ),
  ).toBe(1);
});


test('routePathBelongsToMenu treats :param segments as wildcards', () => {
  expect(routePathBelongsToMenu('/web/property-definitions/:app', '/web/property-definitions/base/new')).toBe(
    true,
  );
  expect(routePathBelongsToMenu('/web/roles', '/web/users')).toBe(false);
});

test('resource titles fall back through TitleText.src and Id', () => {
  const index = buildRoleUiAccessIndex(
    [
      { Id: 't1', Name: '', Title: '', TitleText: { src: 'FromSrc' }, Type: 'MENU', MetaApplicationId: 'app-auth' },
      { Id: 't2', Name: '', Title: '', Type: 'MENU', MetaApplicationId: 'app-auth' },
    ],
    [],
    [],
  );
  const tree = buildRoleUiAccessLazyCatalog([{ Id: 'app-auth', Name: 'auth' }], index, labels);
  expect(JSON.stringify(tree)).toContain('FromSrc');
  expect(JSON.stringify(tree)).toContain('t2');
});
