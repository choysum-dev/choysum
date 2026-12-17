// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * TokenFormView: ChoyFormSheetHeader identity; stats open User detail and Session list.
 */

import { h, nextTick, reactive } from 'vue';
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
  ChoySection,
  ChoySelectionField,
  ChoyStatBox,
  ChoyStatInfo,
  ChoyVarcharField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import { replaceStoreFactory } from '@/core/web/stores/registry';
import {
  clearModelRouteIndex,
  rebuildModelRouteIndex,
} from '@/web/web/navigation/modelRouteIndex';
import { decodeForcedCondition } from '@/web/web/navigation/forcedConditionQuery';
import TokenFormView from './TokenFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyStatBox,
  ChoyManyToOneField,
  ChoySelectionField,
  ChoyBooleanField,
  ChoyVarcharField,
  ChoyDatetimeField,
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
  TokenId: 'tok-jti-abcdef',
  TokenType: 'access',
  Revoked: false,
};

test('TokenFormView identity hosts stats; opens user and sessions related nav', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/sessions',
      name: 'SessionList',
      meta: { model: 'auth.Session', pageKind: 'collection', viewKind: 'list' },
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
      path: '/auth/tokens/t1',
      fullPath: '/auth/tokens/t1',
      params: { id: 't1' },
      meta: { model: 'auth.Token', pageKind: 'record' },
    },
  });
  (router as any).getRoutes = () => routes;
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to as any);
  };

  const store = {
    modelName: 'auth.Token',
    storeId: 'token-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  const restoreSession = replaceStoreFactory('auth.Session', () => ({
    Count: async () => 0,
  }));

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
      setup(_: unknown, { slots, attrs }: any) {
        // Fire change so session Count refresh runs (stub store has no Count path).
        queueMicrotask(() => {
          attrs.onLoadSuccess?.({ record: formData });
          attrs.onChange?.({ formData });
        });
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
    expect(mounted.q('[data-testid=token-form-identity-stats]')).not.toBeNull();

    const setup = mounted.setupState() as {
      onFormLoadSuccess: (p: { record: Record<string, unknown> | null }) => void;
      onFormChange: (p: { formData: Record<string, unknown> }) => void;
      refreshSessionCount: (tokenId: string) => Promise<void>;
      openUserRecord: (fd: Record<string, unknown> | undefined) => void;
      openSessionsList: (fd: Record<string, unknown> | undefined) => void;
    };
    setup.onFormLoadSuccess({ record: formData });
    setup.onFormChange({ formData });
    await setup.refreshSessionCount('tok-jti-abcdef');
    setup.openUserRecord({ UserId: true });
    setup.openSessionsList({});
    await flushPromises();

    mounted.q('[data-testid=token-form-stat-user]')!.dispatchEvent(new Event('click'));
    mounted.q('[data-testid=token-form-stat-sessions]')!.dispatchEvent(new Event('click'));
    await flushPromises();

    expect(pushes).toHaveLength(2);
    expect(pushes[0]).toEqual({ name: 'UserDetail', params: { id: 'u1' } });
    const sessionTo = pushes[1] as { name: string; query: Record<string, unknown> };
    expect(sessionTo.name).toBe('SessionList');
    expect(decodeForcedCondition(sessionTo.query)).toEqual([
      'AccessTokenId',
      '=',
      'tok-jti-abcdef',
    ]);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSession();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
    clearModelRouteIndex();
  }
});

test('TokenFormView clears session count when record id changes', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = {
    modelName: 'auth.Token',
    storeId: 'token-form-record-switch',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  let releaseCount: (() => void) | undefined;
  const restoreSession = replaceStoreFactory('auth.Session', () => ({
    Count: async () => {
      await new Promise<void>(resolve => {
        releaseCount = resolve;
      });
      return 4;
    },
  }));
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/tokens/t1',
      params: { id: 't1' },
      meta: { model: 'auth.Token', pageKind: 'record' },
    },
  });

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubFormSheetHeader();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['value'],
      setup: () => () => null,
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({
              formData: { TokenId: 'jti-1' },
              viewMode: 'display',
              loading: false,
            }),
          ]);
      },
    });

    const props = reactive({ store, recordId: 't1' });
    mounted = mountApp(TokenFormView as any, {
      props,
      reactiveProps: true,
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const setup = mounted.setupState() as {
      refreshSessionCount: (tokenId: string) => Promise<void>;
      clearSessionCountForRecordSwitch: () => void;
      sessionCount: number | string | { value: number | string };
      sessionCountForTokenId: string | { value: string };
    };
    const unwrap = <T,>(v: T | { value: T }): T =>
      typeof v === 'object' && v != null && 'value' in v ? (v as { value: T }).value : (v as T);

    // Race: in-flight Count must not win after record switch.
    void setup.refreshSessionCount('jti-1');
    await nextTick();
    props.recordId = 't2';
    setup.clearSessionCountForRecordSwitch();
    await nextTick();
    await flushPromises();
    releaseCount?.();
    await flushPromises();
    expect(unwrap(setup.sessionCount)).toBe('');
    expect(unwrap(setup.sessionCountForTokenId)).toBe('');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSession();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
  }
});
test('TokenFormView clearSessionCountForRecordSwitch blanks count marker', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/tokens/t1',
      params: { id: 't1' },
      meta: { model: 'auth.Token', pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'auth.Token',
    storeId: 'token-form-clear-count',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubFormSheetHeader();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['value'],
      setup: () => () => null,
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({
              formData: { TokenId: 'jti-1' },
              viewMode: 'display',
              loading: false,
            }),
          ]);
      },
    });

    mounted = mountApp(TokenFormView as any, {
      props: { store, recordId: 't1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const setup = mounted.setupState() as {
      clearSessionCountForRecordSwitch: () => void;
      sessionCount: number | string | { value: number | string };
      sessionCountForTokenId: string | { value: string };
    };
    const unwrap = <T,>(v: T | { value: T }): T =>
      typeof v === 'object' && v != null && 'value' in v ? (v as { value: T }).value : (v as T);

    setup.clearSessionCountForRecordSwitch();
    expect(unwrap(setup.sessionCount)).toBe('');
    expect(unwrap(setup.sessionCountForTokenId)).toBe('');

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
