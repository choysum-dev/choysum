// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { useMetaModuleSourceSnapshotListPage } from './meta_module_source_snapshot_list_page';

test('useMetaModuleSourceSnapshotListPage binds fixed meta.MetaModuleSourceSnapshot store and title', () => {
  const created: string[] = [];
  const api = useMetaModuleSourceSnapshotListPage({
    scopeManager: {},
    createStore: ((name: string) => {
      created.push(name);
      return { id: name } as any;
    }) as any,
    translate: m => m,
  });
  expect(api.pageTitle.value).toBe('Source Snapshots');
  expect(api.metaModuleSourceSnapshotStore.value).toEqual({ id: 'meta.MetaModuleSourceSnapshot' });
  expect(created).toEqual(['meta.MetaModuleSourceSnapshot']);
});
