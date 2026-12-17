// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * SessionFormView: ChoyFormSheetHeader identity; stats open User detail and Token list.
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
  ChoyManyToOneField,
  ChoySection,
  ChoySelectionField,
  ChoyStatBox,
  ChoyStatInfo,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import {
  clearModelRouteIndex,
  rebuildModelRouteIndex,
} from '@/web/web/navigation/modelRouteIndex';
import { decodeForcedCondition } from '@/web/web/navigation/forcedConditionQuery';
import SessionFormView from './SessionFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyStatBox,
  ChoyManyToOneField,
  ChoySelectionField,
  ChoyVarcharField,
  ChoyDatetimeField,
  ChoyTextField,
] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          { 'data-stub': Comp.name || 'Stub', ...attrs },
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

const formData = {
  UserId: { Id: 'u1', Username: 'ada' },
  AccessTokenId: 'tok-jti-abcdef',
  Status: 'active',
};

test('SessionFormView identity hosts stats; opens user and token related nav', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/tokens',
      name: 'TokenList',
      meta: { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' },
    },
    {
      path: '/auth/users/:id',
      name: 'UserDetail',
      meta: { model: 'auth.User', pageKind: 'record' },
    },
  ];
  rebuildModelRouteIndex(routes as any);

  const pushes: unknown[] = [];
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/sessions/s1',
      fullPath: '/auth/sessions/s1',
      params: { id: 's1' },
      meta: { model: 'auth.Session', pageKind: 'record' },
    },
  });
  (router as any).getRoutes = () => routes;
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to as any);
  };

  const store = {
    modelName: 'auth.Session',
    storeId: 'session-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubFormSheetHeader();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['value', 'label', 'icon', 'disabled'],
      setup(_props: any, { emit, attrs }: any) {
        return () =>
          h('button', {
            type: 'button',
            'data-stub': 'ChoyStatInfo',
            'data-testid': attrs['data-testid'],
            onClick: () => emit('click'),
          });
      },
    });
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
    expect(mounted.q('[data-testid=session-form-identity-stats]')).not.toBeNull();

    mounted.q('[data-testid=session-form-stat-user]')!.dispatchEvent(new Event('click'));
    mounted.q('[data-testid=session-form-stat-token]')!.dispatchEvent(new Event('click'));
    await flushPromises();

    expect(pushes).toHaveLength(2);
    expect(pushes[0]).toEqual({ name: 'UserDetail', params: { id: 'u1' } });
    const tokenTo = pushes[1] as { name: string; query: Record<string, unknown> };
    expect(tokenTo.name).toBe('TokenList');
    expect(decodeForcedCondition(tokenTo.query)).toEqual(['TokenId', '=', 'tok-jti-abcdef']);

    const setup = mounted.setupState() as {
      openUserRecord: (fd: Record<string, unknown> | undefined) => void;
      openAccessTokenList: (fd: Record<string, unknown> | undefined) => void;
    };
    setup.openUserRecord({});
    setup.openAccessTokenList({});
    expect(pushes).toHaveLength(2);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
    clearModelRouteIndex();
  }
});

test('SessionFormView identity labels and short token id display', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = {
    modelName: 'auth.Session',
    storeId: 'session-form-identity-labels',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const sparseForm = {
    UserId: { Id: 'u9', DisplayName: 'Display Only' },
    AccessTokenId: '1234567890abcdef',
    Status: 'active',
  };
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/sessions/s9',
      params: { id: 's9' },
      meta: { model: 'auth.Session', pageKind: 'record' },
    },
  });

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubFormSheetHeader();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['value', 'label', 'icon', 'disabled'],
      setup(props: any, { attrs }: any) {
        return () =>
          h('span', {
            'data-stub': 'ChoyStatInfo',
            'data-testid': attrs['data-testid'],
            'data-value': String(props.value ?? ''),
          });
      },
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData: sparseForm, viewMode: 'display', loading: false }),
          ]);
      },
    });

    mounted = mountApp(SessionFormView as any, {
      props: { store, recordId: 's9' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=session-form-stat-user]')?.getAttribute('data-value')).toBe(
      'Display Only',
    );
    expect(mounted.q('[data-testid=session-form-stat-token]')?.getAttribute('data-value')).toBe(
      '12345678…',
    );

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
  }
});
