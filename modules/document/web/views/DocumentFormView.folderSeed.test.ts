// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBinaryField,
  ChoyCol,
  ChoyComments,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToManyTagsField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import DocumentFormView from './DocumentFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyBinaryField,
  ChoyCol,
  ChoyComments,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyGrid,
  ChoyManyToManyTagsField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () => h('div', { 'data-stub': Comp.name || 'Stub', ...attrs }, slots.default?.());
    },
  });
}

test('DocumentFormView fills the seeded folder name without replacing a later folder choice', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents/new',
      fullPath: '/document/documents/new?folder=folder-1',
      query: { folder: 'folder-1' },
    },
  });
  const draft: Record<string, unknown> = { FolderId: { Id: 'folder-1' } };
  const store = {
    modelName: 'document.Document',
    storeId: 'document-form-folder-seed',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSfc(ChoyFormView as any, {
    name: 'ChoyFormView',
    setup(_: unknown, { slots, expose }: any) {
      expose({ getFormData: () => draft });
      return () => h('div', { 'data-stub': 'ChoyFormView' }, [slots.default?.(), slots.footer?.()]);
    },
  });

  const mounted = mountApp(DocumentFormView as any, {
    props: {
      store,
      initialValues: { FolderId: { Id: 'folder-1' } },
    },
    plugins: [pinia, router as any],
    reactiveProps: true,
  });
  try {
    await flushPromises();
    expect(draft.FolderId).toEqual({ Id: 'folder-1' });

    mounted.props.initialValues = { FolderId: { Id: 'folder-1', Name: 'Inbox' } };
    await flushPromises();
    expect(draft.FolderId).toEqual({ Id: 'folder-1', Name: 'Inbox' });

    draft.FolderId = { Id: 'folder-2' };
    mounted.props.initialValues = { FolderId: { Id: 'folder-1', DisplayName: 'Inbox' } };
    await flushPromises();
    expect(draft.FolderId).toEqual({ Id: 'folder-2' });

    draft.FolderId = { Id: 'folder-1', Name: 'Keep' };
    mounted.props.initialValues = { FolderId: { Id: 'folder-1', Name: 'Inbox' } };
    await flushPromises();
    expect(draft.FolderId).toEqual({ Id: 'folder-1', Name: 'Keep' });

    draft.FolderId = 'folder-1';
    mounted.props.initialValues = { FolderId: 'folder-1' };
    await flushPromises();
    expect(draft.FolderId).toBe('folder-1');
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('DocumentFormView folder value click opens the library folder', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents/doc-1',
      fullPath: '/document/documents/doc-1',
      query: {},
    },
  });
  const pushed: unknown[] = [];
  router.push = async (to: unknown) => {
    pushed.push(to);
  };
  const store = {
    modelName: 'document.Document',
    storeId: 'document-form-folder-click',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSfc(ChoyFormView as any, {
    name: 'ChoyFormView',
    setup(_: unknown, { slots, expose }: any) {
      expose({ getFormData: () => ({}) });
      return () => h('div', { 'data-stub': 'ChoyFormView' }, [slots.default?.(), slots.footer?.()]);
    },
  });
  stubSfc(ChoyManyToOneField as any, {
    name: 'ChoyManyToOneField',
    emits: ['value-click'],
    setup(_: unknown, { emit }: any) {
      return () =>
        h('div', [
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'folder-value',
              onClick: (event: Event) => emit('value-click', { id: 'folder-9', event }),
            },
            'Folder',
          ),
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'folder-value-empty',
              onClick: (event: Event) => emit('value-click', { id: '  ', event }),
            },
            'Empty',
          ),
        ]);
    },
  });

  const mounted = mountApp(DocumentFormView as any, {
    props: { store, recordId: 'doc-1' },
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    (mounted.q('[data-testid="folder-value-empty"]') as HTMLElement | null)?.dispatchEvent(
      new Event('click', { bubbles: true }),
    );
    await flushPromises();
    expect(pushed).toEqual([]);
    (mounted.q('[data-testid="folder-value"]') as HTMLElement | null)?.dispatchEvent(
      new Event('click', { bubbles: true }),
    );
    await flushPromises();
    expect(pushed).toEqual([{ path: '/document/documents', query: { folder: 'folder-9' } }]);
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
    restoreSfc(ChoyManyToOneField as any);
  }
});
