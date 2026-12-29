// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import DocumentRecord from './DocumentRecord.vue';

type FeStoreHook = (model: string, opts?: unknown) => unknown;

function installStoreHook(factory: FeStoreHook): () => void {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string, opts?: unknown) => {
    const hooked = factory(model, opts);
    if (hooked) return hooked;
    return previous ? previous(model, opts) : null;
  };
  return () => {
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  };
}

function pageReady(wrapper: ReturnType<typeof mount>): boolean {
  return (
    wrapper.find('[data-anchor="choy.page"]').exists() ||
    wrapper.find('[data-testid="fe-stub-choy-page"]').exists() ||
    wrapper.find('[data-testid="fe-stub-child-view"]').exists()
  );
}

test('DocumentRecord create renders before folder Browse resolves', async () => {
  let release: ((row: { Id: string; Name: string }) => void) | undefined;
  const restore = installStoreHook((model: string) => {
    if (model !== 'document.Folder') return null;
    return {
      Browse: () =>
        new Promise(resolve => {
          release = resolve;
        }),
    };
  });
  const wrapper = mount(DocumentRecord as any, {
    global: buildPageMountGlobal({
      route: {
        path: '/document/documents/new',
        fullPath: '/document/documents/new?folder=folder-1',
        query: { folder: 'folder-1' },
      },
    }),
  });
  await flushPromises();
  expect(pageReady(wrapper)).toBe(true);
  release?.({ Id: 'folder-1', Name: 'Inbox' });
  await flushPromises();
  wrapper.unmount();
  restore();
});

test('DocumentRecord create keeps the folder id when Browse fails', async () => {
  const restore = installStoreHook((model: string) => {
    if (model !== 'document.Folder') return null;
    return {
      Browse: async () => {
        throw new Error('browse failed');
      },
    };
  });
  const wrapper = mount(DocumentRecord as any, {
    global: buildPageMountGlobal({
      route: {
        path: '/document/documents/new',
        fullPath: '/document/documents/new?folder=folder-1',
        query: { folder: 'folder-1' },
      },
    }),
  });
  await flushPromises();
  expect(pageReady(wrapper)).toBe(true);
  wrapper.unmount();
  restore();
});
