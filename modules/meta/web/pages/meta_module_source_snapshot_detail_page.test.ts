// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { useMetaModuleSourceSnapshotDetailPage } from './meta_module_source_snapshot_detail_page';

test('useMetaModuleSourceSnapshotDetailPage binds fixed meta.MetaModuleSourceSnapshot store', () => {
  const created: Array<{ name: string; opts: Record<string, unknown> }> = [];
  const api = useMetaModuleSourceSnapshotDetailPage({
    scopeManager: { id: 'menu' },
    createStore: ((name: string, opts: Record<string, unknown>) => {
      created.push({ name, opts });
      return { id: name } as any;
    }) as any,
  });
  expect(api.metaModuleSourceSnapshotStore.value).toEqual({ id: 'meta.MetaModuleSourceSnapshot' });
  expect(created).toEqual([
    {
      name: 'meta.MetaModuleSourceSnapshot',
      opts: { storeId: 'MetaModuleSourceSnapshot_meta_admin', scopeManager: { id: 'menu' } },
    },
  ]);
});
