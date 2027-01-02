// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { ChoySearchView } from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import CatalogActiveSearchView from './CatalogActiveSearchView.vue';

test('CatalogActiveSearchView forwards the store, Active only preset, and query updates', async () => {
  const store = { storeId: 'catalog-active-search', metadata: { fields: {} } };
  const updates: unknown[] = [];
  let mounted: MountAppResult | null = null;
  try {
    stubSfc(ChoySearchView as any, {
      name: 'ChoySearchView',
      props: ['store', 'defaultFilters', 'initialEmit'],
      emits: ['query-update'],
      setup(props: any, { emit }: any) {
        return () =>
          h(
            'button',
            {
              'data-stub': 'ChoySearchView',
              'data-store-id': props.store?.storeId || '',
              'data-filter-name': props.defaultFilters?.[0]?.name || '',
              'data-filter-selected': String(props.defaultFilters?.[0]?.selected),
              'data-initial-emit': String(props.initialEmit),
              onClick: () => emit('query-update', { queryState: { search: 'active' } }),
            },
            'search',
          );
      },
    });
    mounted = mountApp(CatalogActiveSearchView as any, {
      props: { store },
      on: {
        onQueryUpdate: (payload: unknown) => updates.push(payload),
      },
    });
    await flushPromises();

    const stub = mounted.q('[data-stub=ChoySearchView]');
    expect(stub?.getAttribute('data-store-id')).toBe('catalog-active-search');
    expect(stub?.getAttribute('data-filter-name')).toBe('Active only');
    expect(stub?.getAttribute('data-filter-selected')).toBe('false');
    expect(stub?.getAttribute('data-initial-emit')).toBe('true');

    stub?.dispatchEvent(new Event('click'));
    await flushPromises();
    expect(updates).toEqual([{ queryState: { search: 'active' } }]);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSfc(ChoySearchView as any);
  }
});
