// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * SessionFormView: DisplayName sheet title and computed Access Token ManyToOne.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneField,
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
import SessionFormView from './SessionFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySelectionField,
  ChoyVarcharField,
  ChoyDatetimeField,
  ChoyJsonField,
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
          slots.stats
            ? h('div', { 'data-testid': 'choy-form-sheet-stats' }, slots.stats())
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
          'data-readonly': props.readonly === true || props.readonly === '' ? 'true' : null,
          ...attrs,
        });
    },
  });
}

const formData = {
  DisplayName: 's1',
  UserId: { Id: 'u1', Username: 'ada' },
  AccessTokenRecordId: { Id: 'tok-row-1', DisplayName: 'tok-row-1' },
  Status: 'active',
};

test('SessionFormView identity has no stats and shows AccessTokenRecordId', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/sessions/s1',
      fullPath: '/auth/sessions/s1',
      params: { id: 's1' },
      meta: { model: 'auth.Session', pageKind: 'record' },
    },
  });

  const store = {
    modelName: 'auth.Session',
    storeId: 'session-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubField(ChoyManyToOneIdField);
    stubField(ChoyDatetimeField);
    stubField(ChoyJsonField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData, viewMode: 'display', loading: false }),
          ]);
      },
    });

    mounted = mountApp(SessionFormView as any, {
      props: { store, recordId: 's1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=session-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(mounted.q('[data-testid=session-form-display-name]')).not.toBeNull();
    expect(mounted.q('[data-testid=session-form-display-name]')?.getAttribute('data-prop')).toBe(
      'DisplayName',
    );
    expect(mounted.q('[data-testid=session-form-identity-stats]')).toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyManyToOneField]').some(el => el.getAttribute('data-prop') === 'AccessTokenRecordId'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'AccessTokenId'),
    ).toBe(false);
    expect(
      mounted.qa('[data-stub=ChoyDatetimeField]').some(el => el.getAttribute('data-prop') === 'ExpiresAt'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyJsonField]').some(el => el.getAttribute('data-prop') === 'DeviceInfo'),
    ).toBe(true);
    expect(
      mounted
        .qa('[data-stub=ChoyVarcharField]')
        .some(el => el.getAttribute('data-prop') === 'IpAddress' && el.getAttribute('data-readonly') === 'true'),
    ).toBe(true);
    expect(mounted.q('[data-testid=session-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=session-form-audit-tab]')?.querySelector('[data-testid=choy-form-audit-section]'),
    ).not.toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyManyToOneIdField]').some(el => el.getAttribute('data-prop') === 'CreatedUid'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyManyToOneIdField]').some(el => el.getAttribute('data-prop') === 'UpdatedUid'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyDatetimeField]').some(el => el.getAttribute('data-prop') === 'DeletedAt'),
    ).toBe(true);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
