// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * TokenFormView: DisplayName sheet title and computed Sessions OneToMany.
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
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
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
import TokenFormView from './TokenFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoySelectionField,
  ChoyBooleanField,
  ChoyVarcharField,
  ChoyDatetimeField,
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
    setup(props: any, { attrs, slots }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': props.prop,
            ...attrs,
          },
          slots.default?.(),
        );
    },
  });
}

const formData = {
  DisplayName: 'tok-row-1',
  UserId: { Id: 'u1', Username: 'ada' },
  TokenId: 'tok-jti-abcdef',
  TokenType: 'access',
  Revoked: false,
  Sessions: [{ Id: 's1' }],
};

test('TokenFormView identity has no stats and shows Sessions OneToMany', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/tokens/t1',
      fullPath: '/auth/tokens/t1',
      params: { id: 't1' },
      meta: { model: 'auth.Token', pageKind: 'record' },
    },
  });

  const store = {
    modelName: 'auth.Token',
    storeId: 'token-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyDatetimeField);
    stubField(ChoyManyToOneIdField);
    stubField(ChoyOneToManyField);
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

    mounted = mountApp(TokenFormView as any, {
      props: { store, recordId: 't1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=token-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(mounted.q('[data-testid=token-form-display-name]')).not.toBeNull();
    expect(mounted.q('[data-testid=token-form-display-name]')?.getAttribute('data-prop')).toBe(
      'DisplayName',
    );
    expect(mounted.q('[data-testid=token-form-identity-stats]')).toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();
    expect(mounted.q('[data-testid=token-form-sessions]')).not.toBeNull();
    expect(mounted.q('[data-testid=token-form-sessions]')?.getAttribute('data-prop')).toBe('Sessions');
    expect(
      mounted.q('[data-testid=token-form-sessions]')?.getAttribute('detail-to') ||
        mounted.q('[data-testid=token-form-sessions]')?.getAttribute('detailTo'),
    ).toBeFalsy();
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'TokenId'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyDatetimeField]').some(el => el.getAttribute('data-prop') === 'ExpiresAt'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'RevocationReason'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyDatetimeField]').some(el => el.getAttribute('data-prop') === 'RevokedAt'),
    ).toBe(true);
    expect(mounted.q('[data-testid=token-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=token-form-audit-tab]')?.querySelector('[data-testid=choy-form-audit-section]'),
    ).not.toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyManyToOneIdField]').some(el => el.getAttribute('data-prop') === 'CreatedUid'),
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
