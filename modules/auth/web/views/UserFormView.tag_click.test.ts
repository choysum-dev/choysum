// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * UserFormView: empty company tag id is a no-op; non-empty id navigates.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCard,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyManyToManyField,
  ChoyManyToManyTagsField,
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
  ChoyFormView,
  ChoyCard,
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
] as any[];

test('UserFormView onCompanyTagClick ignores empty id and pushes non-empty', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const pushes: unknown[] = [];
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/users/u1',
      fullPath: '/auth/users/u1',
      params: { id: 'u1' },
      meta: { model: 'auth.User', pageKind: 'record' },
    },
  });
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to);
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubSfc(Comp, {
        name: Comp.name || 'Stub',
        setup: () => () => h('div', { 'data-stub': Comp.name || 'Stub' }),
      });
    }

    const store = {
      modelName: 'auth.User',
      storeId: 'user-form-tag',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
    };
    mounted = mountApp(UserFormView as any, {
      props: { store, recordId: 'u1' },
      plugins: [pinia, router as any],
      provide: {
        [CollaborationCapsKey as any]: { document: true },
      },
    });
    await flushPromises();

    const ss = mounted.setupState() as {
      onCompanyTagClick: (payload: { id?: string }) => void;
    };
    expect(typeof ss.onCompanyTagClick).toBe('function');
    ss.onCompanyTagClick({ id: '  ' });
    ss.onCompanyTagClick({ id: '' });
    expect(pushes.length).toBe(0);
    ss.onCompanyTagClick({ id: 'co-1' });
    await flushPromises();
    expect(pushes.length).toBe(1);
    expect(pushes[0]).toEqual({ name: 'CompanyDetail', params: { id: 'co-1' } });

    mounted.unmount();
    mounted = null;
  } finally {
    router.push = origPush;
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
  }
});
