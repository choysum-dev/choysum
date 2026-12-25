// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, onMounted, ref } from 'vue';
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
  ChoyManyToManyIdsTagsField,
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
  ChoyManyToManyIdsTagsField,
  ChoyManyToManyTagsField,
] as any[];

function seedAuthEditPermission(pinia: ReturnType<typeof createPinia>) {
  setActivePinia(pinia);
  const auth = useAuthStore() as any;
  auth.identity = { userId: 'admin', metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
  auth.permissionState = {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes: [], menus: [], actions: ['auth.action.user_set_password'] } },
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
    ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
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
      setup(props: any, { slots }: any) {
        const formData = ref<Record<string, unknown>>({});
        onMounted(async () => {
          try {
            const id = String(props.recordId || '').trim();
            if (id && typeof props.store?.Browse === 'function') {
              formData.value = ((await props.store.Browse(id, ['Id', 'Username', 'HasUsablePassword'])) ||
                {}) as Record<string, unknown>;
            }
          } catch {
            formData.value = {};
          }
        });
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData: formData.value, viewMode: 'display', loading: false }),
            slots['statusbar-buttons']?.({
              formData: formData.value,
              recordId: props.recordId,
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

async function mountUserFormView(options: {
  route: { path: string; fullPath: string; params: Record<string, string> };
  store: Record<string, unknown>;
  recordId?: string;
  viewMode?: string;
}): Promise<MountAppResult> {
  const pinia = createPinia();
  seedAuthEditPermission(pinia);
  const { router } = createFeStubRouter({
    route: { ...options.route, meta: { model: 'auth.User', pageKind: 'record' } },
  });
  for (const Comp of stubTargets) {
    stubSfc(Comp, {
      name: Comp.name || 'Stub',
      setup: () => () => h('div', { 'data-stub': Comp.name || 'Stub' }),
    });
  }
  stubSfc(ChoyFormView as any, {
    name: 'ChoyFormView',
    props: ['store', 'recordId', 'viewMode', 'actionIds'],
    setup(props: any, { slots }: any) {
      const formData = ref<Record<string, unknown>>({});
      onMounted(async () => {
        try {
          const id = String(props.recordId || '').trim();
          if (id && typeof props.store?.Browse === 'function') {
            formData.value = ((await props.store.Browse(id, ['Id', 'Username', 'HasUsablePassword'])) ||
              {}) as Record<string, unknown>;
          }
        } catch {
          formData.value = {};
        }
      });
      return () =>
        h('div', { 'data-stub': 'ChoyFormView' }, [
          slots.default?.({ formData: formData.value, viewMode: props.viewMode || 'display', loading: false }),
          slots['statusbar-buttons']?.({
            formData: formData.value,
            recordId: props.recordId,
            loading: false,
          }),
        ]);
    },
  });
  if (typeof (options.store as any).ResolveTechnicalPrincipal !== 'function') {
    (options.store as any).ResolveTechnicalPrincipal = async () => ({ Id: 'bot' });
  }
  const mounted = mountApp(UserFormView as any, {
    reactiveProps: true,
    props: {
      store: options.store,
      recordId: options.recordId,
      viewMode: options.viewMode as any,
    },
    plugins: [pinia, router as any],
    provide: {
      [CollaborationCapsKey as any]: { document: true },
    },
  });
  await flushPromises();
  return mounted;
}

function readShowSetPasswordSlot(ss: Record<string, unknown>): boolean {
  const v = ss.showSetPasswordSlot;
  if (typeof v === 'object' && v != null && 'value' in (v as object)) {
    return Boolean((v as { value: boolean }).value);
  }
  return Boolean(v);
}

test('UserFormView: Browse failure hides CTA without a trusted username', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountUserFormView({
      route: { path: '/auth/users/u1', fullPath: '/auth/users/u1', params: { id: 'u1' } },
      recordId: 'u1',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-browse-err',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => {
          throw new Error('browse failed');
        },
      },
    });
    const ss = mounted.setupState() as Record<string, unknown>;
    expect(readShowSetPasswordSlot(ss)).toBe(false);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView: create mode skips password provision lookup', async () => {
  let browseCalls = 0;
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountUserFormView({
      route: { path: '/auth/users/new', fullPath: '/auth/users/new', params: {} },
      viewMode: 'create',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-create',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => {
          browseCalls += 1;
          return {};
        },
      },
    });
    expect(browseCalls).toBe(0);
    const ss = mounted.setupState() as Record<string, unknown>;
    expect(readShowSetPasswordSlot(ss)).toBe(false);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView: missing HasUsablePassword still shows Set-password CTA', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountUserFormView({
      route: { path: '/auth/users/u1', fullPath: '/auth/users/u1', params: { id: 'u1' } },
      recordId: 'u1',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-missing-flag',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => ({ Id: 'u1', Username: 'ada' }),
      },
    });
    const ss = mounted.setupState() as Record<string, unknown>;
    expect(readShowSetPasswordSlot(ss)).toBe(true);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView: HasUsablePassword true keeps Change-password CTA visible', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountUserFormView({
      route: { path: '/auth/users/u1', fullPath: '/auth/users/u1', params: { id: 'u1' } },
      recordId: 'u1',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-has-password',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: true }),
      },
    });
    const ss = mounted.setupState() as Record<string, unknown>;
    expect(readShowSetPasswordSlot(ss)).toBe(true);
    expect(readHasUsablePassword(ss)).toBe(true);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView: openSetPasswordDialog no-ops without id or username', async () => {
  let mounted: MountAppResult | null = null;
  try {
    closeAllDialogs();
    mounted = await mountUserFormView({
      route: { path: '/auth/users/new', fullPath: '/auth/users/new', params: {} },
      viewMode: 'create',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-open-guard',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
      },
    });
    const ss = mounted.setupState() as {
      openSetPasswordDialog: (
        formData: Record<string, unknown> | undefined,
        slotRecordId: string | undefined,
      ) => void;
    };
    ss.openSetPasswordDialog({ Username: 'ada' }, undefined);
    await flushPromises();
    expect(useDialogStack().value.length).toBe(0);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView: stale draft for another record hides the password CTA', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountUserFormView({
      route: { path: '/auth/users/u2', fullPath: '/auth/users/u2', params: { id: 'u2' } },
      recordId: 'u2',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-stale',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => ({ Id: 'u1', Username: 'stale', HasUsablePassword: true }),
      },
    });
    const ss = mounted.setupState() as Record<string, unknown>;
    expect(readShowSetPasswordSlot(ss)).toBe(false);
    expect(readHasUsablePassword(ss)).toBe(null);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

function readHasUsablePassword(ss: Record<string, unknown>): boolean | null {
  const hp = ss.hasUsablePassword;
  if (typeof hp === 'object' && hp != null && 'value' in (hp as object)) {
    return (hp as { value: boolean | null }).value;
  }
  return hp as boolean | null;
}

test('UserFormView: set-password onSuccess updates flag when record still matches', async () => {
  let mounted: MountAppResult | null = null;
  try {
    closeAllDialogs();
    mounted = await mountUserFormView({
      route: { path: '/auth/users/u1', fullPath: '/auth/users/u1', params: { id: 'u1' } },
      recordId: 'u1',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-onsuccess',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: false }),
      },
    });
    const ss = mounted.setupState() as Record<string, unknown> & {
      openSetPasswordDialog: (
        formData: Record<string, unknown> | undefined,
        slotRecordId: string | undefined,
      ) => void;
    };
    expect(readHasUsablePassword(ss)).toBe(false);
    ss.openSetPasswordDialog({ Username: 'ada' }, 'u1');
    const onSuccess = (
      useDialogStack().value[0]?.props as { onSuccess?: () => void } | undefined
    )?.onSuccess;
    expect(typeof onSuccess).toBe('function');
    onSuccess?.();
    expect(readHasUsablePassword(ss)).toBe(true);
    // CTA stays mounted so admins can change password again.
    expect(readShowSetPasswordSlot(ss)).toBe(true);
  } finally {
    closeAllDialogs();
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView: choybot record hides set-password and locks the form', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountUserFormView({
      route: { path: '/auth/users/bot', fullPath: '/auth/users/bot', params: { id: 'bot' } },
      recordId: 'bot',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-choybot',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => ({ Id: 'bot', Username: 'choybot', HasUsablePassword: false }),
        ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
      },
    });
    const ss = mounted.setupState() as Record<string, unknown>;
    expect(readShowSetPasswordSlot(ss)).toBe(false);
    const lock = ss.lockTechnicalUser;
    const locked =
      typeof lock === 'object' && lock != null && 'value' in (lock as object)
        ? Boolean((lock as { value: boolean }).value)
        : Boolean(lock);
    expect(locked).toBe(true);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView: ordinary user form stays unlocked after technical principal lookup', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountUserFormView({
      route: { path: '/auth/users/u1', fullPath: '/auth/users/u1', params: { id: 'u1' } },
      recordId: 'u1',
      store: {
        modelName: 'auth.User',
        storeId: 'user-form-ordinary',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
        Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: true }),
        ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
      },
    });
    const ss = mounted.setupState() as Record<string, unknown>;
    expect(readShowSetPasswordSlot(ss)).toBe(true);
    const lock = ss.lockTechnicalUser;
    const locked =
      typeof lock === 'object' && lock != null && 'value' in (lock as object)
        ? Boolean((lock as { value: boolean }).value)
        : Boolean(lock);
    expect(locked).toBe(false);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});