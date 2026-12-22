// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * PartnerFormView: Name sheet title, untitled primary section, audit last.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyOneToManyKanbanField,
  ChoySection,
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
import PartnerFormView from './PartnerFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyBooleanField,
  ChoyIntField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyVarcharField,
  ChoyDatetimeField,
  ChoyOneToManyKanbanField,
  ChoyTab,
  ChoyTabs,
] as any[];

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

function stubFormSheetHeader() {
  stubSfc(ChoyFormSheetHeader as any, {
    name: 'ChoyFormSheetHeader',
    props: ['emphasizeTitle', 'class'],
    setup(_: unknown, { slots }: any) {
      return () =>
        h('div', { 'data-stub': 'ChoyFormSheetHeader', 'data-testid': 'choy-form-sheet-header' }, [
          slots.title
            ? h('div', { 'data-testid': 'choy-form-sheet-title' }, slots.title())
            : null,
        ]);
    },
  });
}

function stubField(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'readonly', 'hideLabel'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', {
          'data-stub': Comp.name || 'Stub',
          'data-prop': props.prop,
          ...attrs,
        });
    },
  });
}

test('PartnerFormView identity hosts Name and keeps audit last', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/partner/partners/p1',
      fullPath: '/partner/partners/p1',
      params: { id: 'p1' },
      meta: { model: 'partner.Partner', pageKind: 'record' },
    },
  });

  const store = {
    modelName: 'partner.Partner',
    storeId: 'partner-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubField(ChoyManyToOneIdField);
    stubField(ChoyBooleanField);
    stubField(ChoyIntField);
    stubField(ChoyDatetimeField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ viewMode: 'display', loading: false }),
            slots.footer?.(),
          ]);
      },
    });

    mounted = mountApp(PartnerFormView as any, {
      props: { store, recordId: 'p1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=partner-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'Name'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'Code'),
    ).toBe(true);
    expect(mounted.q('[data-anchor="partner.detail.tab-panels"]')).not.toBeNull();
    expect(mounted.q('[data-testid=partner-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=partner-form-audit-tab]')?.querySelector('[data-testid=choy-form-audit-section]'),
    ).not.toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
