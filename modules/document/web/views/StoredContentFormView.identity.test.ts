// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * StoredContentFormView: DisplayName sheet title; BlobData stays off the Form.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyCol,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import StoredContentFormView from './StoredContentFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [ChoyGrid, ChoyCol, ChoySection, ChoyJsonField, ChoyManyToOneIdField, ChoyTabs, ChoyTab] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          { 'data-stub': Comp.name || 'Stub', 'data-prop': attrs.prop, ...attrs },
          slots.default?.(),
        );
    },
  });
}

test('StoredContentFormView identity omits BlobData and hosts DisplayName', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/document/stored-contents/s1', fullPath: '/document/stored-contents/s1', params: { id: 's1' } },
  });
  const store = {
    modelName: 'document.StoredContent',
    storeId: 'stored-content-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {}, softDelete: false },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubSfc(ChoyVarcharField as any, {
      name: 'ChoyVarcharField',
      props: ['store', 'prop', 'readonly'],
      setup(props: any) {
        return () => h('div', { 'data-stub': 'ChoyVarcharField', 'data-prop': props.prop });
      },
    });
    stubSfc(ChoySelectionField as any, {
      name: 'ChoySelectionField',
      props: ['store', 'prop'],
      setup(props: any) {
        return () => h('div', { 'data-stub': 'ChoySelectionField', 'data-prop': props.prop });
      },
    });
    stubSfc(ChoyFormSheetHeader as any, {
      name: 'ChoyFormSheetHeader',
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormSheetHeader', 'data-testid': 'choy-form-sheet-header' }, [
            slots.title ? h('div', { 'data-testid': 'choy-form-sheet-title' }, slots.title()) : null,
          ]);
      },
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'createTo', 'titleProp'],
      setup(props: any, { slots, attrs }: any) {
        return () =>
          h(
            'div',
            {
              'data-stub': 'ChoyFormView',
              'data-view-mode': props.viewMode || attrs['view-mode'],
              'data-title-prop': props.titleProp || attrs['title-prop'],
            },
            slots.default?.(),
          );
      },
    });

    mounted = mountApp(StoredContentFormView as any, {
      props: { store, recordId: 's1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=stored-content-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-view-mode')).toBe('display');
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('DisplayName');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'DisplayName'),
    ).toBe(true);
    expect(mounted.q('[data-stub=ChoySelectionField]')?.getAttribute('data-prop')).toBe('Provider');
    expect(mounted.qa('[data-prop=BlobData]').length).toBe(0);
    expect(mounted.qa('[data-stub=ChoyBinaryField]').length).toBe(0);
    expect(mounted.q('[data-testid=stored-content-form-audit-tab]')).not.toBeNull();
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoySelectionField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
