// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import UserRoleFormView from './UserRoleFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;
const stubs = [
  ChoyFormView,
  ChoyFormSheetHeader,
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyVarcharField,
  ChoyBooleanField,
  ChoyTabs,
  ChoyFormAuditTab,
] as any[];

test('UserRoleFormView mounts identity sheet fields', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/user-roles/g1',
      fullPath: '/auth/user-roles/g1',
      params: { id: 'g1' },
      meta: { model: 'auth.UserRole', pageKind: 'record' },
    },
  });
  try {
    for (const Comp of stubs) {
      stubSfc(Comp, {
        name: Comp.name || 'Stub',
        setup(_: unknown, { slots }: any) {
          return () => h('div', { 'data-stub': Comp.name || 'Stub' }, slots.default?.({ formData: { Id: 'g1' } }));
        },
      });
    }
    const mounted = mountApp(UserRoleFormView as any, {
      props: {
        store: { modelName: 'auth.UserRole', storeId: 'user-role-form' },
        recordId: 'g1',
      },
      plugins: [pinia, router as any, createI18n({ legacy: false, locale: 'en', messages: { en: {} } })],
    });
    await flushPromises();
    expect(mounted.q('[data-testid=user-role-form-sheet]')).not.toBeNull();
    mounted.unmount();
  } finally {
    for (const Comp of stubs) restoreSfc(Comp);
  }
});
