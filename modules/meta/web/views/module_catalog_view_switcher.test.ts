// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { moduleCatalogViewSwitcherOptions } from './module_catalog_view_switcher';

test('moduleCatalogViewSwitcherOptions uses index when meta.model is set', () => {
  const opts = moduleCatalogViewSwitcherOptions(
    { model: 'meta.MetaModuleCatalog' },
    { kanban: 'Kanban View', list: 'List View' },
  );
  expect(opts).toEqual([
    { value: 'kanban', label: 'Kanban View' },
    { value: 'list', label: 'List View' },
  ]);
});

test('moduleCatalogViewSwitcherOptions adds option.to escapes without meta.model', () => {
  const opts = moduleCatalogViewSwitcherOptions(
    { model: '  ' },
    { kanban: 'Kanban View', list: 'List View' },
  );
  expect(opts).toEqual([
    { value: 'kanban', label: 'Kanban View', to: '/meta/modules' },
    { value: 'list', label: 'List View', to: '/meta/modules/list' },
  ]);
  expect(moduleCatalogViewSwitcherOptions(null, { kanban: 'K', list: 'L' })[0]?.to).toBe(
    '/meta/modules',
  );
});
