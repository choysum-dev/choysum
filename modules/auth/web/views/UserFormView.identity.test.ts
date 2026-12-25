// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * UserFormView: summary stats live in Identity via ChoyFormSheetHeader #stats (not Form #trailing).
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
  ChoyImageField,
  ChoyManyToManyField,
  ChoyManyToManyIdsTagsField,
  ChoyManyToManyTagsField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyStatBox,
  ChoyStatInfo,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import {
  clearModelRouteIndex,
  rebuildModelRouteIndex,
} from '@/web/web/navigation/modelRouteIndex';
import { decodeForcedCondition } from '@/web/web/navigation/forcedConditionQuery';
import UserFormView from './UserFormView.vue';
import UserGrantAccessField from './UserGrantAccessField.vue';
import { userActions } from './user_actions';
import { useAuthStore } from '@/auth/web/stores/auth';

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
  ChoyManyToManyIdsTagsField,
  ChoyManyToManyTagsField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyStatBox,
  ChoyStatInfo,
  ChoyVirtualField,
  UserGrantAccessField,
] as any[];

function stubPassthrough(Comp: any, testId?: string) {
  const stubName = Comp.name || Comp.__name || 'Stub';
  stubSfc(Comp, {
    name: stubName,
    setup(props: any, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': stubName,
            'data-prop': props.prop ?? attrs.prop,
            'detail-to': props.detailTo ?? attrs.detailTo ?? attrs['detail-to'],
            ...(testId ? { 'data-testid': testId } : {}),
            ...attrs,
          },
          slots.default?.(),
        );
    },
  });
}

/** Forward #title / #stats so identity assertions still find avatar fields and ChoyStatBox. */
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
    ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-testid': 'user-form-chrome' }, [
            h('div', { 'data-testid': 'user-form-trailing' }, slots.trailing?.()),
            slots.default?.({ formData: { Id: 'u1', Username: 'ada' }, viewMode: 'display', loading: false }),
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
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=user-form-identity]')!.querySelectorAll('[data-stub=ChoyCol]').length,
    ).toBe(2);
    expect(mounted.q('[data-testid=user-form-identity-stats]')).not.toBeNull();
    expect(mounted.q('[data-testid=user-form-last-login]')).not.toBeNull();
    expect(mounted.q('[data-testid=user-form-last-login]')?.getAttribute('data-prop')).toBe('LastLogin');
    const trailing = mounted.q('[data-testid=user-form-trailing]');
    expect(trailing).not.toBeNull();
    expect(trailing!.querySelector('[data-testid=user-form-identity-stats]')).toBeNull();
    expect(trailing!.querySelector('[data-stub=ChoyStatBox]')).toBeNull();
    // Count fields registered for Identity stats; Sessions/Tokens collections stay off Browse.
    const virtualProps = mounted.qa('[data-stub=ChoyVirtualField]').map(el => el.getAttribute('data-prop'));
    expect(virtualProps).toContain('SessionCount');
    expect(virtualProps).toContain('TokenCount');
    expect(virtualProps).toContain('HasUsablePassword');
    expect(virtualProps).not.toContain('Sessions');
    expect(virtualProps).not.toContain('Tokens');
    expect(mounted.q('[data-testid=user-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=user-form-audit-tab]')?.querySelector('[data-testid=choy-form-audit-section]'),
    ).not.toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyManyToOneIdField]').some(el => el.getAttribute('data-prop') === 'CreatedUid'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyDatetimeField]').some(el => el.getAttribute('data-prop') === 'DeletedAt'),
    ).toBe(true);
    expect(mounted.q('[data-stub=UserGrantAccessField]')).not.toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyManyToOneIdField]').some(el => el.getAttribute('data-prop') === 'CompanyId'),
    ).toBe(true);
    expect(mounted.qa('[data-stub=ChoyManyToManyIdsTagsField]').length).toBe(0);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView session/token stats open related lists with forced query', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  clearModelRouteIndex();
  const collectionRoutes = [
    {
      path: '/auth/sessions',
      name: 'SessionList',
      meta: { model: 'auth.Session', pageKind: 'collection', viewKind: 'list' },
    },
    {
      path: '/auth/tokens',
      name: 'TokenList',
      meta: { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' },
    },
  ];
  rebuildModelRouteIndex(collectionRoutes as any);

  const pushes: unknown[] = [];
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/users/u1',
      fullPath: '/auth/users/u1',
      params: { id: 'u1' },
      meta: { model: 'auth.User', pageKind: 'record' },
    },
  });
  (router as any).getRoutes = () => collectionRoutes;
  const origPush = router.push.bind(router);
  router.push = (to: unknown) => {
    pushes.push(to);
    return origPush(to as any);
  };
  const store = {
    modelName: 'auth.User',
    storeId: 'user-form-identity-nav',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: true }),
    ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubFormSheetHeader();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['store', 'prop', 'label', 'icon'],
      setup(props: any, { emit, attrs }: any) {
        return () =>
          h('button', {
            type: 'button',
            'data-stub': 'ChoyStatInfo',
            'data-prop': props.prop,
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
            slots.default?.({ formData: { Id: 'u1', Username: 'ada' }, viewMode: 'display', loading: false }),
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

    mounted.q('[data-testid=user-form-stat-sessions]')!.dispatchEvent(new Event('click'));
    mounted.q('[data-testid=user-form-stat-tokens]')!.dispatchEvent(new Event('click'));
    await flushPromises();

    expect(pushes).toHaveLength(2);
    const sessionTo = pushes[0] as { name: string; query: Record<string, unknown> };
    const tokenTo = pushes[1] as { name: string; query: Record<string, unknown> };
    expect(sessionTo.name).toBe('SessionList');
    expect(tokenTo.name).toBe('TokenList');
    expect(decodeForcedCondition(sessionTo.query)).toEqual(['UserId', '=', 'u1']);
    expect(decodeForcedCondition(tokenTo.query)).toEqual(['UserId', '=', 'u1']);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    clearModelRouteIndex();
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
    ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData: {}, viewMode: 'create', loading: false }),
          ]);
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
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-title]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=user-form-identity]')!.querySelectorAll('[data-stub=ChoyCol]').length,
    ).toBe(2);
    expect(mounted.q('[data-testid=user-form-last-login]')).toBeNull();
    expect(mounted.q('[data-testid=user-form-identity-stats]')).toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

function readLockTechnicalUser(ss: Record<string, unknown>): boolean {
  const lock = ss.lockTechnicalUser;
  if (typeof lock === 'object' && lock != null && 'value' in (lock as object)) {
    return Boolean((lock as { value: boolean }).value);
  }
  return Boolean(lock);
}

test('UserFormView locks the choybot record', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore(pinia);
  (auth as any).identity = { userId: 'admin', metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
  (auth as any).permissionState = {
    permStateVersion: 1,
    byCompany: { '*': { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } }, c1: { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } } },
  };
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/users/bot',
      fullPath: '/auth/users/bot',
      params: { id: 'bot' },
      meta: { model: 'auth.User', pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'auth.User',
    storeId: 'user-form-identity-choybot',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'bot', Username: 'choybot', HasUsablePassword: false }),
    ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData: { Id: 'bot', Username: 'choybot' }, viewMode: 'display', loading: false }),
          ]);
      },
    });

    mounted = mountApp(UserFormView as any, {
      props: { store, recordId: 'bot' },
      plugins: [pinia, router as any],
      provide: {
        [CollaborationCapsKey as any]: { document: true },
      },
    });
    await flushPromises();

    expect(readLockTechnicalUser(mounted.setupState() as Record<string, unknown>)).toBe(true);
    const canAction = (mounted.setupState() as { canUserFormAction?: (id: string) => boolean }).canUserFormAction;
    expect(typeof canAction).toBe('function');
    expect(canAction?.(String(userActions.edit || ''))).toBe(false);
    expect(canAction?.(String(userActions.copy || ''))).toBe(false);
    expect(canAction?.(String(userActions.delete || ''))).toBe(false);
    expect(canAction?.(String(userActions.create || ''))).toBe(true);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    clearModelRouteIndex();
  }
});

test('UserFormView fails closed when technical principal lookup returns an empty id', async () => {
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
    storeId: 'user-form-identity-empty-principal',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: true }),
    ResolveTechnicalPrincipal: async () => ({ Id: '' }),
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData: { Id: 'u1', Username: 'ada' }, viewMode: 'display', loading: false }),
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
    expect(readLockTechnicalUser(mounted.setupState() as Record<string, unknown>)).toBe(true);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView fails closed when technical principal lookup fails', async () => {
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
    storeId: 'user-form-identity-lookup-fail',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: true }),
    ResolveTechnicalPrincipal: async () => {
      throw new Error('xml_id lookup failed');
    },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubPassthrough(Comp);
    }
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData: { Id: 'u1', Username: 'ada' }, viewMode: 'display', loading: false }),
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

    expect(readLockTechnicalUser(mounted.setupState() as Record<string, unknown>)).toBe(true);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('UserFormView reloads the technical principal when the record id changes', async () => {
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
  let lookups = 0;
  const store = {
    modelName: 'auth.User',
    storeId: 'user-form-identity-record-watch',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'u1', Username: 'ada', HasUsablePassword: true }),
    ResolveTechnicalPrincipal: async () => {
      lookups += 1;
      return { Id: 'bot' };
    },
  };
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData: { Id: 'u1', Username: 'ada' }, viewMode: 'display', loading: false }),
          ]);
      },
    });
    mounted = mountApp(UserFormView as any, {
      props: { store, recordId: 'u1' },
      plugins: [pinia, router as any],
      provide: { [CollaborationCapsKey as any]: { document: true } },
      reactiveProps: true,
    });
    await flushPromises();
    (mounted.props as any).recordId = 'u2';
    await flushPromises();
    expect(lookups).toBeGreaterThan(1);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
