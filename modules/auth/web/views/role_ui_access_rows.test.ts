// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  actionsFromRouteChilds,
  flattenMenuGrantRows,
  normalizeAccessUiResourceIds,
  routesFromMenuChilds,
  toggleAccessUiResourceId,
} from './role_ui_access_rows';

test('normalizeAccessUiResourceIds accepts strings and { Id } rows', () => {
  expect(normalizeAccessUiResourceIds([' a ', { Id: 'b' }, '', 'a'])).toEqual(['a', 'b']);
  expect(normalizeAccessUiResourceIds(null)).toEqual([]);
});

test('toggleAccessUiResourceId adds and removes without dropping other grants', () => {
  expect(toggleAccessUiResourceId(['keep'], 'menu-1', true)).toEqual(['keep', 'menu-1']);
  expect(toggleAccessUiResourceId(['keep', 'menu-1'], 'menu-1', false)).toEqual(['keep']);
  expect(toggleAccessUiResourceId(['keep'], 'menu-1', false)).toEqual(['keep']);
});

test('routesFromMenuChilds keeps ROUTE children and ignores child menus', () => {
  expect(
    routesFromMenuChilds([
      { Id: 'child-menu', Type: 'MENU', Name: 'Child' },
      { Id: 'route-b', Type: 'ROUTE', Name: 'B', Sequence: 2 },
      { Id: 'route-c', Type: 'ROUTE', Title: 'C', Sequence: 0 },
      { Id: 'route-a', Type: 'ROUTE', Name: 'A', Sequence: 1 },
      { Id: 'route-d', Type: 'ROUTE', IdOnly: true },
    ]).map((row) => row.Id),
  ).toEqual(['route-c', 'route-d', 'route-a', 'route-b']);
});


test('flattenMenuGrantRows lists menu then each route and its actions', () => {
  const rows = flattenMenuGrantRows(
    { Id: 'menu-1', Type: 'MENU', Title: 'Users' },
    [
      {
        route: { Id: 'route-1', Type: 'ROUTE', Title: 'User list' },
        actions: actionsFromRouteChilds([
          { Id: 'act-1', Type: 'ACTION', Title: 'Create', Sequence: 1 },
        ]),
      },
    ],
  );
  expect(rows.map((row) => row.Id)).toEqual(['menu-1', 'route-1', 'act-1']);
});
