// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * RoleFormView: Identity hosts stats; UI Access empty/bypass banners.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyCollapsible,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToManyField,
  ChoyManyToManyIdsTreeField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoyFormSheetHeader,
  ChoySection,
  ChoySelectionField,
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
import RoleFormView from './RoleFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function testI18n() {
  return createI18n({ legacy: false, locale: 'en', messages: { en: {} } });
}

function unwrapSetup<T>(v: T | { value: T }): T {
  return typeof v === 'object' && v != null && 'value' in (v as object)
    ? (v as { value: T }).value
    : (v as T);
}

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoyTabs,
  ChoyTab,
  ChoyBooleanField,
  ChoySelectionField,
  ChoyJsonField,
  ChoyManyToManyField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoyManyToManyIdsTreeField,
  ChoyCollapsible,
  ChoySection,
  ChoyStatBox,
] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          { 'data-stub': Comp.name || 'Stub', ...attrs },
          typeof slots.default === 'function' ? slots.default() : slots.default,
        );
    },
  });
}

/** Forward badge so Built-in chip assertions work without mounting real FieldBase. */
function stubVarcharField() {
  stubSfc(ChoyVarcharField as any, {
    name: 'ChoyVarcharField',
    props: ['store', 'prop', 'badge', 'fitWidth', 'rules', 'readonly', 'help', 'label'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', { 'data-stub': 'ChoyVarcharField', 'data-prop': props.prop, ...attrs }, [
          props.badge
            ? h('span', { 'data-testid': 'choy-field-badge' }, String(props.badge))
            : null,
        ]);
    },
  });
}

function stubFormSheetHeader() {
  stubSfc(ChoyFormSheetHeader as any, {
    name: 'ChoyFormSheetHeader',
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

function baseStore() {
  return {
    modelName: 'auth.Role',
    storeId: 'role-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'r1', IsSystem: true }),
  };
}

test('RoleFormView identity hosts stats; clicks switch Related tabs', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r1',
      fullPath: '/auth/roles/r1',
      params: { id: 'r1' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  const formData = {
    Id: 'r1',
    Name: 'System Admin',
    Code: 'sys.admin',
    AccessUiResourceIds: [],
    RecordRules: [{ Id: 'rr1' }],
    FieldRules: [],
    MethodAccesses: [],
    UiResources: [],
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubFormSheetHeader();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['store', 'prop', 'label', 'icon'],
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
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData, viewMode: 'display', loading: false }),
          ]);
      },
    });

    mounted = mountApp(RoleFormView as any, {
      props: { store: baseStore(), recordId: 'r1' },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-title]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-field-badge]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-field-badge]')?.textContent || '').toContain('Built-in');
    expect(mounted.q('[data-testid=role-form-identity-stats]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-form-stat-users]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-form-stat-included-roles]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-form-stat-record-rules]')).not.toBeNull();

    const setup = mounted.setupState() as {
      activeTab: string | { value: string };
      advancedPanels: string | { value: string };
      showBuiltInBadge: boolean | { value: boolean };
    };
    expect(unwrapSetup(setup.activeTab)).toBe('users');
    expect(unwrapSetup(setup.showBuiltInBadge)).toBe(true);

    mounted.q('[data-testid=role-form-stat-included-roles]')!.dispatchEvent(new Event('click'));
    expect(unwrapSetup(setup.activeTab)).toBe('included_roles');

    mounted.q('[data-testid=role-form-stat-record-rules]')!.dispatchEvent(new Event('click'));
    expect(unwrapSetup(setup.activeTab)).toBe('advanced');
    expect(unwrapSetup(setup.advancedPanels)).toBe('record_rules');

    mounted.q('[data-testid=role-form-stat-users]')!.dispatchEvent(new Event('click'));
    expect(unwrapSetup(setup.activeTab)).toBe('users');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access shows bypass banner when tree empty but data rules exist', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r1',
      params: { id: 'r1' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  const formData = {
    Id: 'r1',
    AccessUiResourceIds: [],
    RecordRules: [{ Id: 'rr1' }],
    FieldRules: [],
    MethodAccesses: [{ Id: 'ma1' }],
    UiResources: [],
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['store', 'prop', 'label', 'icon'],
      setup(_props: any, { attrs }: any) {
        return () => h('span', { 'data-testid': attrs['data-testid'] });
      },
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData, viewMode: 'display', loading: false }),
          ]);
      },
    });

    mounted = mountApp(RoleFormView as any, {
      props: { store: baseStore(), recordId: 'r1' },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).toBeNull();

    mounted.q('[data-testid=role-form-ui-access-open-data-rules]')!.dispatchEvent(new Event('click'));
    const setup = mounted.setupState() as { activeTab: string | { value: string } };
    expect(unwrapSetup(setup.activeTab)).toBe('advanced');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access shows empty banner when no tree grants and no data rules', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r2',
      params: { id: 'r2' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  const formData = {
    Id: 'r2',
    AccessUiResourceIds: [],
    RecordRules: [],
    FieldRules: [],
    MethodAccesses: [],
    UiResources: [],
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['store', 'prop', 'label', 'icon'],
      setup(_props: any, { attrs }: any) {
        return () => h('span', { 'data-testid': attrs['data-testid'] });
      },
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData, viewMode: 'display', loading: false }),
          ]);
      },
    });

    mounted = mountApp(RoleFormView as any, {
      props: {
        store: {
          ...baseStore(),
          Browse: async () => ({ Id: 'r2', IsSystem: false }),
        },
        recordId: 'r2',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).toBeNull();
    expect(mounted.q('[data-testid=choy-field-badge]')).toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access hides banners when tree has grants', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r3',
      params: { id: 'r3' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  const formData = {
    Id: 'r3',
    AccessUiResourceIds: ['menu-a'],
    RecordRules: [],
    FieldRules: [],
    MethodAccesses: [],
    UiResources: [],
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubSfc(ChoyStatInfo as any, {
      name: 'ChoyStatInfo',
      props: ['store', 'prop', 'label', 'icon'],
      setup(_props: any, { attrs }: any) {
        return () => h('span', { 'data-testid': attrs['data-testid'] });
      },
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData, viewMode: 'display', loading: false }),
          ]);
      },
    });

    mounted = mountApp(RoleFormView as any, {
      props: {
        store: {
          ...baseStore(),
          Browse: async () => ({ Id: 'r3', IsSystem: false }),
        },
        recordId: 'r3',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyStatInfo as any);
    restoreSfc(ChoyFormView as any);
  }
});
