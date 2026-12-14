// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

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
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  closeAllDialogs,
  useDialogStack,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import { useAuthStore } from '@/auth/web/stores/auth';
import UserFormView from './UserFormView.vue';
import AdminSetPasswordDialog from '../dialogs/admin-set-password/AdminSetPasswordDialog.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyFormView,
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

function seedAuthEditPermission(pinia: ReturnType<typeof createPinia>) {
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  auth.identity = { userId: 'admin', metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
  auth.permissionState = {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes: [], menus: [], actions: ['auth.action.user_edit'] } },
    },
  };
}

test('UserFormView: refreshPasswordProvisionFlag and openSetPasswordDialog', async () => {
  const pinia = createPinia();
  seedAuthEditPermission(pinia);
  closeAllDialogs();
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/users/u1',
      fullPath: '/auth/users/u1',
      params: { id: 'u1' },
      meta: { model: 'auth.User', pageKind: 'record' },
    },
  });
  const browse = async (_id: string, _fields: string[]) => ({
    Id: 'u1',
    Username: 'ada',
    HasUsablePassword: false,
  });
  const store = {
    modelName: 'auth.User',
    storeId: 'user-form-set-pw',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: browse,
  };
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubSfc(Comp, {
        name: Comp.name || 'Stub',
        setup: () => () => h('div', { 'data-stub': Comp.name || 'Stub' }),
      });
    }
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots['statusbar-buttons']?.({
              formData: { Username: 'ada' },
              recordId: 'u1',
              loading: false,
            }),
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

    const ss = mounted.setupState() as {
      showSetPasswordSlot: boolean | { value: boolean };
      openSetPasswordDialog: (
        formData: Record<string, unknown> | undefined,
        slotRecordId: string | undefined,
      ) => void;
    };
    const slotVisible =
      typeof ss.showSetPasswordSlot === 'object' && ss.showSetPasswordSlot != null && 'value' in ss.showSetPasswordSlot
        ? ss.showSetPasswordSlot.value
        : ss.showSetPasswordSlot;
    expect(slotVisible).toBe(true);

    ss.openSetPasswordDialog({ Username: 'ada' }, 'u1');
    await flushPromises();
    const stack = useDialogStack();
    expect(stack.value.length).toBeGreaterThan(0);
    expect(stack.value[0]?.component).toBe(AdminSetPasswordDialog);
    closeAllDialogs();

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