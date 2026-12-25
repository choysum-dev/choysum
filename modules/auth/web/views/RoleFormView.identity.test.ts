// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * RoleFormView: Identity chrome (Name + Built-in badge); UI Access empty/bypass banners.
 */

import { h, reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToManyField,
  ChoyManyToOneIdField,
  ChoyFormSheetHeader,
  ChoySection,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import RoleDataRulesField from './RoleDataRulesField.vue';
import RoleUiAccessField from './RoleUiAccessField.vue';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import { exportFieldSelection } from '@/web/web/query/utils/registry/field';
import RoleFormView from './RoleFormView.vue';
import RoleGrantUsersField from './RoleGrantUsersField.vue';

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
  ChoyDatetimeField,
  ChoyManyToManyField,
  ChoyManyToOneIdField,
  ChoySection,
  RoleDataRulesField,
  RoleUiAccessField,
  RoleGrantUsersField,
] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(props: any, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': props.prop ?? attrs.prop,
            'detail-to': props.detailTo ?? attrs.detailTo ?? attrs['detail-to'],
            ...attrs,
          },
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
    Browse: async () => ({ Id: 'r1', IsBuiltIn: true }),
  };
}

test('RoleFormView identity shows Name and Built-in badge; default tab is Users', async () => {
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
    Code: 'auth.admin',
    IsBuiltIn: true,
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
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-identity-stats]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=role-form-audit-tab]')?.querySelector('[data-testid=choy-form-audit-section]'),
    ).not.toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyManyToOneIdField]').some(el => el.getAttribute('data-prop') === 'CreatedUid'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyDatetimeField]').some(el => el.getAttribute('data-prop') === 'DeletedAt'),
    ).toBe(true);

    const setup = mounted.setupState() as {
      activeTab: string | { value: string };
      showBuiltInBadge: boolean | { value: boolean };
    };
    expect(unwrapSetup(setup.activeTab)).toBe('users');
    expect(unwrapSetup(setup.showBuiltInBadge)).toBe(true);
    expect(mounted.q('[data-stub=RoleUiAccessField]')).toBeNull();
    expect(mounted.q('[data-stub=RoleGrantUsersField]')).not.toBeNull();
    const inheritedTable = mounted
      .qa('[data-stub=ChoyManyToManyField]')
      .find(el => el.getAttribute('data-prop') === 'InheritedRoles');
    expect(
      inheritedTable?.getAttribute('detail-to') || inheritedTable?.getAttribute('detailTo'),
    ).toBeFalsy();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView create/copy draft hides Built-in badge and system banner', async () => {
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

  // Mimic Copy: route/recordId still point at the source built-in while mode is create.
  const formData = {
    Name: 'System Admin',
    Code: 'auth.admin',
    IsBuiltIn: true,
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
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ formData, viewMode: 'create', loading: false }),
          ]);
      },
    });

    mounted = mountApp(RoleFormView as any, {
      props: { store: baseStore(), recordId: 'r1', viewMode: 'create' },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    const setup = mounted.setupState() as {
      activeTab: string | { value: string };
      showBuiltInBadge: boolean | { value: boolean };
      lockSystemRole: boolean | { value: boolean };
      uiAccessBannerKind: (fd: Record<string, unknown>) => string;
    };
    // viewMode=create while the source draft still carries IsBuiltIn (Copy draft).
    expect(unwrapSetup(setup.activeTab)).toBe('ui_permissions');
    expect(unwrapSetup(setup.showBuiltInBadge)).toBe(false);
    expect(unwrapSetup(setup.lockSystemRole)).toBe(false);
    expect(setup.uiAccessBannerKind(formData)).toBe('empty_with_bypass');
    expect(mounted.q('[data-testid=choy-field-badge]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-system-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).not.toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access hides banners for built-in role with empty tree', async () => {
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
    IsBuiltIn: true,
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

    expect(mounted.q('[data-testid=role-form-ui-access-system-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).toBeNull();
    const setup = mounted.setupState() as {
      uiAccessBannerKind: (fd: Record<string, unknown>) => string;
    };
    expect(setup.uiAccessBannerKind(formData)).toBe('empty_system');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access shows bypass banner when tree empty but data rules exist', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r4',
      params: { id: 'r4' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  const formData = {
    Id: 'r4',
    IsBuiltIn: false,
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
          Browse: async () => ({ Id: 'r4', IsBuiltIn: false }),
        },
        recordId: 'r4',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-system-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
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
    IsBuiltIn: false,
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
          Browse: async () => ({ Id: 'r2', IsBuiltIn: false }),
        },
        recordId: 'r2',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).not.toBeNull();
    expect(mounted.text()).toContain('turn on the switches this role should see');
    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).toBeNull();
    expect(mounted.q('[data-testid=choy-field-badge]')).toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access hides banners when UiResources rows exist (tree edits them)', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r5',
      params: { id: 'r5' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  const formData = {
    Id: 'r5',
    IsBuiltIn: false,
    AccessUiResourceIds: [],
    RecordRules: [],
    FieldRules: [],
    MethodAccesses: [],
    UiResources: [{ Id: 'uir1' }],
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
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
          Browse: async () => ({ Id: 'r5', IsBuiltIn: false }),
        },
        recordId: 'r5',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-ui-access-ui-grants-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).toBeNull();
    const setup = mounted.setupState() as {
      uiAccessBannerKind: (fd: Record<string, unknown>) => string;
    };
    expect(setup.uiAccessBannerKind(formData)).toBe('none');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access hides banners when data rules and UiResources both exist', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r6',
      params: { id: 'r6' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  const formData = {
    Id: 'r6',
    IsBuiltIn: false,
    AccessUiResourceIds: [],
    RecordRules: [{ Id: 'rr1' }],
    FieldRules: [],
    MethodAccesses: [],
    UiResources: [{ Id: 'uir1' }],
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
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
          Browse: async () => ({ Id: 'r6', IsBuiltIn: false }),
        },
        recordId: 'r6',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=role-form-ui-access-bypass-ui-grants-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-bypass-banner]')).toBeNull();
    expect(mounted.q('[data-testid=role-form-ui-access-empty-banner]')).toBeNull();
    const setup = mounted.setupState() as {
      uiAccessBannerKind: (fd: Record<string, unknown>) => string;
    };
    expect(setup.uiAccessBannerKind(formData)).toBe('none');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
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
    IsBuiltIn: false,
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
          Browse: async () => ({ Id: 'r3', IsBuiltIn: false }),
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
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView keeps deferred-tab collections on Browse before those panes mount', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const storeId = 'role-form-deferred-tabs';
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/r1',
      fullPath: '/auth/roles/r1',
      params: { id: 'r1' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({
              formData: {
                Id: 'r1',
                Name: 'System Admin',
                IsBuiltIn: true,
                AccessUiResourceIds: [],
                RecordRules: [],
                FieldRules: [],
                MethodAccesses: [],
                UiResources: [],
              },
              viewMode: 'display',
              loading: false,
            }),
          ]);
      },
    });

    mounted = mountApp(RoleFormView as any, {
      props: { store: { ...baseStore(), storeId }, recordId: 'r1' },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    const setup = mounted.setupState() as {
      activeTab: string | { value: string };
      dataRulesPaneMounted: boolean | { value: boolean };
      uiAccessPaneMounted: boolean | { value: boolean };
    };
    expect(unwrapSetup(setup.activeTab)).toBe('users');
    expect(unwrapSetup(setup.dataRulesPaneMounted)).toBe(false);
    expect(unwrapSetup(setup.uiAccessPaneMounted)).toBe(false);
    expect(mounted.q('[data-stub=RoleDataRulesField]')).toBeNull();
    expect(mounted.q('[data-stub=RoleUiAccessField]')).toBeNull();

    const paths = exportFieldSelection(storeId);
    expect(paths).toContain('RecordRules.Kind');
    expect(paths).toContain('FieldRules.MetaFieldId');
    expect(paths).toContain('FieldRules.Op');
    expect(paths).toContain('FieldRules.Allow');
    expect(paths).toContain('MethodAccesses.MetaServiceId');
    expect(paths).toContain('MethodAccesses.Allow');
    expect(paths).toContain('AccessUiResourceIds');
    expect(paths).toContain('UiResources.MetaUiResourceId');
    expect(paths).toContain('UiResources.Allow');
    expect(paths).toContain('IsBuiltIn');

    mounted.unmount();
    mounted = null;
    expect(exportFieldSelection(storeId)).not.toContain('AccessUiResourceIds');
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView UI Access keeps the standing hint under RoleUiAccessField', async () => {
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

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction'],
      setup(_: unknown, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({
              formData: {
                Id: 'r1',
                IsBuiltIn: true,
                AccessUiResourceIds: ['menu-home'],
                RecordRules: [],
                FieldRules: [],
                MethodAccesses: [],
                UiResources: [{ Id: 'uir1' }],
              },
              viewMode: 'display',
              loading: false,
            }),
          ]);
      },
    });

    mounted = mountApp(RoleFormView as any, {
      props: { store: baseStore(), recordId: 'r1' },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();

    const setup = mounted.setupState() as { activeTab: string | { value: string } };
    if (typeof setup.activeTab === 'object' && setup.activeTab && 'value' in setup.activeTab) {
      setup.activeTab.value = 'ui_permissions';
    } else {
      (setup as { activeTab: string }).activeTab = 'ui_permissions';
    }
    await flushPromises();

    expect(mounted.q('[data-stub=RoleUiAccessField]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-hint]')).not.toBeNull();
    expect(mounted.text()).toContain('Explicit deny stays on Access Rules');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView SaveAuthz submit saves, completes gaps, and cancels the wizard', async () => {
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
  const saveCalls: Array<Record<string, unknown>> = [];
  let submitHandler: ((ctx: any) => Promise<any>) | undefined;
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction', 'submitHandler'],
      setup(props: any, { slots }: any) {
        submitHandler = props.submitHandler;
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({
              formData: { Id: 'r1', Name: 'Ops', IsBuiltIn: false },
              viewMode: 'edit',
              loading: false,
            }),
          ]);
      },
    });
    const store = {
      ...baseStore(),
      SaveAuthz: async (payload: Record<string, unknown>) => {
        saveCalls.push(payload);
        if (saveCalls.length === 1) {
          return {
            Status: 'incomplete',
            MissingUi: [{ ResourceId: 'menu-users', Name: 'Users', Type: 'MENU' }],
            MissingMethods: [{ RequireKey: 'rpc:/auth.User/Search' }],
            MethodConflicts: [],
          };
        }
        return { Status: 'saved', Role: { Id: 'r1', Name: 'Ops' } };
      },
    };
    mounted = mountApp(RoleFormView as any, {
      props: { store, recordId: 'r1' },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();
    expect(typeof submitHandler).toBe('function');
    const pending = submitHandler!({ formData: { Id: 'r1', Name: 'Ops' }, mode: 'edit' });
    await flushPromises();
    const apply = mounted.q('[data-testid=role-authz-save-wizard-apply]') as HTMLElement | null;
    expect(apply).not.toBeNull();
    apply!.click();
    const outcome = await pending;
    expect(saveCalls.length).toBeGreaterThan(1);
    expect(outcome?.handled).toBe(true);

    saveCalls.length = 0;
    (store as any).SaveAuthz = async (payload: Record<string, unknown>) => {
      saveCalls.push(payload);
      return {
        Status: 'incomplete',
        MissingUi: [{ ResourceId: 'menu-users', Name: 'Users', Type: '' }],
        MissingMethods: [],
        MethodConflicts: [{ RequireKey: 'rpc:/auth.User/UpdateById' }],
      };
    };
    const cancelled = submitHandler!({ formData: { Id: 'r1', Name: 'Ops' }, mode: 'edit' });
    await flushPromises();
    const setup = mounted.setupState() as any;
    if (typeof setup.onWizardOpenChange === 'function') setup.onWizardOpenChange(false);
    const cancelOutcome = await cancelled;
    expect(cancelOutcome?.skipSuccessMessage).toBe(true);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView exposes tab helpers and throws when SaveAuthz does not save', async () => {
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
  let submitHandler: ((ctx: any) => Promise<any>) | undefined;
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction', 'submitHandler'],
      setup(props: any, { slots }: any) {
        submitHandler = props.submitHandler;
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({
              formData: { Id: 'r1', Name: 'Ops', IsBuiltIn: false },
              viewMode: 'edit',
              loading: false,
            }),
          ]);
      },
    });
    mounted = mountApp(RoleFormView as any, {
      props: {
        store: {
          ...baseStore(),
          SaveAuthz: async () => ({ Status: 'error' }),
        },
        recordId: 'r1',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();
    mounted.root.openDataRulesTab?.();
    mounted.root.openUiResourceGrants?.();
    await flushPromises();
    let threw = false;
    try {
      await submitHandler!({ formData: { Id: 'r1', Name: 'Ops' }, mode: 'edit' });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('RoleFormView create save replaces the new-record path', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/roles/new',
      fullPath: '/auth/roles/new',
      params: { id: 'new' },
      meta: { model: 'auth.Role', pageKind: 'record' },
    },
  });
  const replaced: unknown[] = [];
  router.replace = async (to: unknown) => {
    replaced.push(to);
  };
  let submitHandler: ((ctx: any) => Promise<any>) | undefined;
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubVarcharField();
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'canAction', 'submitHandler'],
      setup(props: any, { slots }: any) {
        submitHandler = props.submitHandler;
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({
              formData: { Name: 'Ops', IsBuiltIn: false },
              viewMode: 'create',
              loading: false,
            }),
          ]);
      },
    });
    mounted = mountApp(RoleFormView as any, {
      props: {
        store: reactive({
          ...baseStore(),
          storeId: 'role-form-create-path',
          SaveAuthz: async () => ({ Status: 'saved', Role: { Id: 'r-new', Name: 'Ops' } }),
        }),
        recordId: 'new',
        viewMode: 'create',
      },
      plugins: [pinia, router as any, testI18n()],
    });
    await flushPromises();
    const liveStore = (mounted.props as any).store;
    liveStore.storeId = 'role-form-create-path-2';
    await flushPromises();
    await submitHandler!({ formData: { Name: 'Ops' }, mode: 'create' });
    expect(replaced.length).toBeGreaterThan(0);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
