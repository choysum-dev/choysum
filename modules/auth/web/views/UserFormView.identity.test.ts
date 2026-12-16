// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * UserFormView: summary stats live in Identity (not Form #trailing).
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyManyToManyField,
  ChoyManyToManyTagsField,
  ChoyOneToManyField,
  ChoySection,
  ChoyStatBox,
  ChoyStatInfo,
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
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import UserFormView from './UserFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoyTabs,
  ChoyTab,
  ChoyVarcharField,
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyImageField,
  ChoyManyToManyField,
  ChoyManyToManyTagsField,
  ChoyOneToManyField,
  ChoySection,
  ChoyStatBox,
  ChoyStatInfo,
] as any[];

function stubPassthrough(Comp: any, testId?: string) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            ...(testId ? { 'data-testid': testId } : {}),
            ...attrs,
          },
          slots.default?.(),
        );
    },
  });
}

test('UserFormView identity hosts summary stats; Form trailing does not', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/users/u1',
      fullPath: '/auth/users/u1',
      params: { id: 'u1' },
      meta: { model: 'auth.User', pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'auth.User',
    storeId: 'user-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: true }),
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-testid': 'user-form-chrome' }, [
            h('div', { 'data-testid': 'user-form-trailing' }, slots.trailing?.()),
            slots.default?.(),
          ]);
      },
    });

    mounted = mountApp(UserFormView as any, {
      props: { store, recordId: 'u1' },
      plugins: [pinia, router as any],
      provide: {
        [CollaborationCapsKey as any]: { document: true },
      },
    });
    await flushPromises();

    expect(mounted.q('[data-testid=user-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=user-form-identity-stats]')).not.toBeNull();
    const trailing = mounted.q('[data-testid=user-form-trailing]');
    expect(trailing).not.toBeNull();
    expect(trailing!.querySelector('[data-testid=user-form-identity-stats]')).toBeNull();
    expect(trailing!.querySelector('[data-stub=ChoyStatBox]')).toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView create mode omits identity summary stats', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/users/new',
      fullPath: '/auth/users/new',
      params: {},
      meta: { model: 'auth.User', pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'auth.User',
    storeId: 'user-form-identity-create',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => null,
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () => h('div', { 'data-stub': 'ChoyFormView' }, [slots.default?.()]);
      },
    });

    mounted = mountApp(UserFormView as any, {
      props: { store, viewMode: 'create' },
      plugins: [pinia, router as any],
      provide: {
        [CollaborationCapsKey as any]: { document: true },
      },
    });
    await flushPromises();

    expect(mounted.q('[data-testid=user-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=user-form-identity-stats]')).toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormView as any);
  }
});
