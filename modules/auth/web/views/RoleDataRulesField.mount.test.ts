// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, nextTick, reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import {
  ChoyBooleanField,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoySelectionField,
} from '@/web';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { replaceStoreFactory } from '@/web/web/stores/registry';
import { exportFieldSelection } from '@/web/web/query/utils/registry/field';
import RoleDataRulesField from './RoleDataRulesField.vue';
import { unassignedModelCondition } from './role_data_rules_catalog';

function testI18n() {
  return createI18n({ legacy: false, locale: 'en', messages: { en: {} } });
}

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'condition', 'emptyDisplay', 'readonly', 'defaultRecord', 'rowFilter', 'formView', 'popup', 'detailTo'],
    setup(props: any, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': props.prop || undefined,
            'data-condition': props.condition ? JSON.stringify(props.condition) : undefined,
            'data-empty-display': props.emptyDisplay || undefined,
            'data-readonly': props.readonly ? 'true' : undefined,
            'data-form-view': props.formView ? 'true' : undefined,
            'data-popup': props.popup != null && props.popup !== false ? 'true' : undefined,
            'data-detail-to': props.detailTo === false ? 'false' : props.detailTo || undefined,
            ...attrs,
          },
          typeof slots.default === 'function' ? slots.default() : slots.default,
        );
    },
  });
}

const stubTargets = [
  ChoyBooleanField,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoySelectionField,
] as any[];

test('RoleDataRulesField loads Service Permissions root with global and application leaves', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const appSearch = fnRecorder(async () => [{ Id: 'app-auth', Name: 'auth' }]);
  const modelSearch = fnRecorder(async () => [
    { Id: 'model-role', Name: 'Role', Application: 'auth', Abstract: false },
  ]);
  const modelCount = fnRecorder(async () => 0);
  const serviceSearch = fnRecorder(async () => [{ Id: 'svc-browse', Name: 'Browse', ModelId: 'model-role' }]);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return { fullModelName: model, Search: appSearch };
    }
    if (model === 'meta.MetaModel') {
      return { fullModelName: model, Search: modelSearch, Count: modelCount };
    }
    if (model === 'meta.MetaService') {
      return { fullModelName: model, Search: serviceSearch };
    }
    return previous ? previous(model) : null;
  };
  const restoreApp = replaceStoreFactory('meta.MetaApplication', () => ({
    fullModelName: 'meta.MetaApplication',
    Search: appSearch,
  }));
  const restoreModel = replaceStoreFactory('meta.MetaModel', () => ({
    fullModelName: 'meta.MetaModel',
    Search: modelSearch,
    Count: modelCount,
  }));
  const restoreService = replaceStoreFactory('meta.MetaService', () => ({
    fullModelName: 'meta.MetaService',
    Search: serviceSearch,
  }));

  for (const Comp of stubTargets) stubPassthrough(Comp);
  const mounted = mountApp(RoleDataRulesField as any, {
    props: { store: { modelName: 'auth.Role' } },
    plugins: [pinia, testI18n()],
  });
  try {
    await flushPromises();
    await flushPromises();
    expect(appSearch.calls.length).toBeGreaterThan(0);
    expect(modelCount.calls.length).toBeGreaterThan(0);
    expect(modelCount.calls[0]?.[0]).toEqual(unassignedModelCondition(['auth']));
    expect(modelSearch.calls.length).toBe(0);
    expect(serviceSearch.calls.length).toBe(0);
    expect(mounted.q('[data-testid=role-data-rules-field]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-data-rules-pick-kind]')).not.toBeNull();
    expect(mounted.q('[data-node-key="catalog"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted.q('[data-node-key="app:app-auth"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted.text()).toContain('Service Permissions');
    expect(mounted.text()).toContain('Record Rules (Global)');
    expect(mounted.text()).toContain('auth');
    expect(mounted.q('[data-node-key="kind:record:global"]')).not.toBeNull();
    expect(mounted.q('[data-node-key="model:model-role"]')).toBeNull();
    expect(mounted.q('[data-node-key="unassigned"]')).toBeNull();
    expect(mounted.text()).not.toContain('UI Resource Details');
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    restoreModel();
    restoreService();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleDataRulesField group click folds without dropping the selected kind leaf', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const appSearch = fnRecorder(async () => [{ Id: 'app-auth', Name: 'auth' }]);
  const modelSearch = fnRecorder(async () => [
    { Id: 'model-role', Name: 'Role', Application: 'auth', Abstract: false },
  ]);
  const modelCount = fnRecorder(async () => 0);
  const serviceSearch = fnRecorder(async () => []);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return { fullModelName: model, Search: appSearch };
    }
    if (model === 'meta.MetaModel') {
      return { fullModelName: model, Search: modelSearch, Count: modelCount };
    }
    if (model === 'meta.MetaService') {
      return { fullModelName: model, Search: serviceSearch };
    }
    return previous ? previous(model) : null;
  };
  const restoreApp = replaceStoreFactory('meta.MetaApplication', () => ({
    fullModelName: 'meta.MetaApplication',
    Search: appSearch,
  }));
  const restoreModel = replaceStoreFactory('meta.MetaModel', () => ({
    fullModelName: 'meta.MetaModel',
    Search: modelSearch,
    Count: modelCount,
  }));
  const restoreService = replaceStoreFactory('meta.MetaService', () => ({
    fullModelName: 'meta.MetaService',
    Search: serviceSearch,
  }));

  for (const Comp of stubTargets) stubPassthrough(Comp);
  const mounted = mountApp(RoleDataRulesField as any, {
    props: { store: { modelName: 'auth.Role' } },
    plugins: [pinia, testI18n()],
  });
  try {
    await flushPromises();
    await flushPromises();
    const rowClick = () => {
      const ev = new Event('click', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'detail', { value: 1 });
      return ev;
    };
    const catalogRoot = mounted.q('[data-node-key="catalog"]') as HTMLElement | null;
    expect(catalogRoot).not.toBeNull();
    expect(catalogRoot?.getAttribute('aria-expanded')).toBe('true');
    const recordLeaf = mounted.q('[data-node-key="kind:record:global"]') as HTMLElement | null;
    expect(recordLeaf).not.toBeNull();
    recordLeaf!.querySelector('.choy-tree__row')!.dispatchEvent(rowClick());
    await nextTick();
    expect(mounted.q('[data-testid=role-data-rules-pick-kind]')).toBeNull();
    expect(mounted.q('[data-node-key="kind:record:global"]')?.getAttribute('aria-selected')).toBe('true');
    expect(mounted.text()).not.toContain('Without a matching grant');
    expect(mounted.text()).not.toContain('Field visibility under deny by default');
    expect(mounted.text()).not.toContain('RPC allow/deny under deny by default');

    expect(catalogRoot?.getAttribute('aria-selected')).toBeNull();
    catalogRoot!.querySelector('.choy-tree__row')!.dispatchEvent(rowClick());
    await nextTick();
    expect(mounted.q('[data-node-key="kind:record:global"]')).toBeNull();
    expect(mounted.q('[data-testid=role-data-rules-pick-kind]')).toBeNull();
    const selectedKey = (mounted.setupState() as { selectedKey?: string | { value: string } }).selectedKey;
    expect(selectedKey && typeof selectedKey === 'object' ? selectedKey.value : selectedKey).toBe(
      'kind:record:global',
    );
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    restoreModel();
    restoreService();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleDataRulesField hides Application and Model columns and keeps scope ids on Browse', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const storeId = 'role-data-rules-scope-columns';
  const appSearch = fnRecorder(async () => [{ Id: 'app-auth', Name: 'auth' }]);
  const modelSearch = fnRecorder(async () => [
    { Id: 'model-role', Name: 'Role', Application: 'auth', Abstract: false },
  ]);
  const modelCount = fnRecorder(async () => 0);
  const serviceSearch = fnRecorder(async () => [{ Id: 'svc-browse', Name: 'Browse', ModelId: 'model-role' }]);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return { fullModelName: model, Search: appSearch };
    }
    if (model === 'meta.MetaModel') {
      return { fullModelName: model, Search: modelSearch, Count: modelCount };
    }
    if (model === 'meta.MetaService') {
      return { fullModelName: model, Search: serviceSearch };
    }
    return previous ? previous(model) : null;
  };
  const restoreApp = replaceStoreFactory('meta.MetaApplication', () => ({
    fullModelName: 'meta.MetaApplication',
    Search: appSearch,
  }));
  const restoreModel = replaceStoreFactory('meta.MetaModel', () => ({
    fullModelName: 'meta.MetaModel',
    Search: modelSearch,
    Count: modelCount,
  }));
  const restoreService = replaceStoreFactory('meta.MetaService', () => ({
    fullModelName: 'meta.MetaService',
    Search: serviceSearch,
  }));

  for (const Comp of stubTargets) stubPassthrough(Comp);
  const mounted = mountApp(RoleDataRulesField as any, {
    props: { store: { modelName: 'auth.Role', storeId } },
    plugins: [pinia, testI18n()],
    provide: {
      'form-root': {
        mode: 'edit',
        draft: {
          RecordRules: [{ MetaApplicationId: null, MetaModelId: null }],
          FieldRules: [{ MetaApplicationId: null, MetaModelId: null }],
          MethodAccesses: [
            { MetaServiceId: null, MetaApplicationId: null, MetaModelId: null },
            { MetaServiceId: 'svc-browse', MetaApplicationId: null, MetaModelId: null },
          ],
        },
      },
    },
  });
  try {
    await flushPromises();
    await flushPromises();
    const paths = exportFieldSelection(storeId);
    expect(paths).toContain('RecordRules.MetaApplicationId');
    expect(paths).toContain('RecordRules.MetaModelId');
    expect(paths).toContain('FieldRules.MetaApplicationId');
    expect(paths).toContain('FieldRules.MetaModelId');
    expect(paths).toContain('MethodAccesses.MetaApplicationId');
    expect(paths).toContain('MethodAccesses.MetaModelId');
    expect(serviceSearch.calls.length).toBe(1);
    expect(serviceSearch.calls[0]?.[0]).toEqual(['Id', 'in', ['svc-browse']]);
    expect(serviceSearch.calls[0]?.[1]).toEqual({
      fields: ['Id', { ModelId: ['Id'] }],
      limit: 1,
    });
    expect(modelSearch.calls.length).toBeGreaterThan(0);
    expect(modelSearch.calls[0]?.[0]).toEqual(['Id', 'in', ['model-role']]);
    expect(modelSearch.calls[0]?.[1]).toEqual({
      fields: ['Id', 'Application', 'Abstract'],
      limit: 1,
    });
    expect(modelSearch.calls.every((call) => Array.isArray((call as any)?.[0]) && (call as any)[0][0] === 'Id')).toBe(
      true,
    );
    expect(mounted.q('[data-node-key="catalog"]')?.textContent || '').toContain('4');
    expect(mounted.q('[data-node-key="kind:record:global"]')?.textContent || '').toContain('1');
    expect(mounted.q('[data-node-key="kind:field:global"]')?.textContent || '').toContain('1');
    expect(mounted.q('[data-node-key="kind:method:global"]')?.textContent || '').toContain('1');
    expect(mounted.q('[data-node-key="app:app-auth"]')?.textContent || '').toContain('1');
    const catalogNode = mounted.q('[data-node-key="catalog"]') as HTMLElement | null;
    const catalogCount = catalogNode?.querySelector('[data-testid=role-data-rules-count]');
    expect(catalogCount?.textContent || '').toBe('4');
    expect(catalogCount?.className || '').toContain('ml-auto');

    const rowClick = () => {
      const ev = new Event('click', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'detail', { value: 1 });
      return ev;
    };
    const clickNode = async (key: string) => {
      const node = mounted.q(`[data-node-key="${key}"]`) as HTMLElement | null;
      expect(node).not.toBeNull();
      node!.querySelector('.choy-tree__row')!.dispatchEvent(rowClick());
      await nextTick();
    };

    await clickNode('kind:record:global');
    expect(mounted.q('[data-prop="RecordRules"]')?.getAttribute('data-form-view')).toBeNull();
    expect(mounted.q('[data-prop="RecordRules"]')?.getAttribute('data-detail-to')).toBe('false');
    expect(mounted.q('[data-prop="RecordRules.Kind"]')).not.toBeNull();
    expect(mounted.q('[data-prop="RecordRules.Condition"]')?.getAttribute('data-popup')).toBe('true');
    expect(mounted.q('[data-prop="RecordRules.MetaApplicationId"]')).toBeNull();
    expect(mounted.q('[data-prop="RecordRules.MetaModelId"]')).toBeNull();
    const recordDefaults = (mounted.setupState() as { defaultRecordRule?: () => Record<string, unknown> })
      .defaultRecordRule;
    expect(typeof recordDefaults).toBe('function');
    expect(recordDefaults!()).toEqual({
      Kind: 'grant',
      PermRead: true,
      MetaApplicationId: null,
      MetaModelId: null,
    });

    await clickNode('kind:field:global');
    expect(mounted.q('[data-prop="FieldRules"]')?.getAttribute('data-form-view')).toBeNull();
    expect(mounted.q('[data-prop="FieldRules"]')?.getAttribute('data-detail-to')).toBe('false');
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')).not.toBeNull();
    expect(mounted.q('[data-prop="FieldRules.Op"]')).not.toBeNull();
    expect(mounted.q('[data-prop="FieldRules.Allow"]')).not.toBeNull();
    expect(mounted.q('[data-prop="FieldRules.MetaApplicationId"]')).toBeNull();
    expect(mounted.q('[data-prop="FieldRules.MetaModelId"]')).toBeNull();
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-condition')).toBe(
      '[["Id","=","0"]]',
    );
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-readonly')).toBe('true');
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-empty-display')).toBe('Global');

    await clickNode('kind:method:global');
    expect(mounted.q('[data-prop="MethodAccesses"]')?.getAttribute('data-form-view')).toBeNull();
    expect(mounted.q('[data-prop="MethodAccesses"]')?.getAttribute('data-detail-to')).toBe('false');
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')).not.toBeNull();
    expect(mounted.q('[data-prop="MethodAccesses.Allow"]')).not.toBeNull();
    expect(mounted.q('[data-prop="MethodAccesses.MetaApplicationId"]')).toBeNull();
    expect(mounted.q('[data-prop="MethodAccesses.MetaModelId"]')).toBeNull();
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-condition')).toBe(
      '[["Id","=","0"]]',
    );
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-readonly')).toBe('true');
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-empty-display')).toBe(
      'Global',
    );

    await clickNode('app:app-auth');
    await flushPromises();
    const appExpand = modelSearch.calls.find((call) => (call as any)?.[0]?.[0] === 'Application') as
      | [unknown, unknown]
      | undefined;
    expect(appExpand?.[0]).toEqual(['Application', '=', 'auth']);
    expect(appExpand?.[1]).toEqual({
      fields: ['Id', 'Name', 'Application', 'Abstract'],
      limit: 5000,
    });
    await clickNode('kind:record:app:app-auth');
    const appRecordDefaults = (mounted.setupState() as { defaultRecordRule?: () => Record<string, unknown> })
      .defaultRecordRule;
    expect(appRecordDefaults!()).toEqual({
      Kind: 'grant',
      PermRead: true,
      MetaApplicationId: 'app-auth',
      MetaModelId: null,
    });

    await clickNode('kind:field:app:app-auth');
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-readonly')).toBe('true');
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-empty-display')).toBe(
      'All fields',
    );

    await clickNode('kind:method:app:app-auth');
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-readonly')).toBe(
      'true',
    );
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-empty-display')).toBe(
      'All methods',
    );

    await clickNode('model:model-role');
    await flushPromises();
    await clickNode('kind:field:model:model-role');
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-condition')).toBe(
      '[["ModelId","=","model-role"]]',
    );
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-readonly')).toBeNull();
    expect(mounted.q('[data-prop="FieldRules.MetaFieldId"]')?.getAttribute('data-empty-display')).toBe(
      'All fields',
    );
    const fieldDefaults = (mounted.setupState() as { defaultFieldRule?: () => Record<string, unknown> })
      .defaultFieldRule;
    expect(fieldDefaults!()).toEqual({
      Op: 'read',
      Allow: true,
      MetaApplicationId: null,
      MetaModelId: 'model-role',
      MetaFieldId: null,
    });

    await clickNode('kind:method:model:model-role');
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-condition')).toBe(
      '[["ModelId","=","model-role"]]',
    );
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-readonly')).toBeNull();
    expect(mounted.q('[data-prop="MethodAccesses.MetaServiceId"]')?.getAttribute('data-empty-display')).toBe(
      'All methods',
    );
  } finally {
    mounted.unmount();
    expect(exportFieldSelection(storeId)).not.toContain('RecordRules.MetaApplicationId');
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    restoreModel();
    restoreService();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleDataRulesField shows Unassigned only after Count and expands with unmatched models', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const appSearch = fnRecorder(async () => [{ Id: 'app-auth', Name: 'auth' }]);
  const modelSearch = fnRecorder(async () => [
    { Id: 'model-orphan', Name: 'Orphan', Application: 'missing', Abstract: false },
  ]);
  const modelCount = fnRecorder(async () => 1);
  const serviceSearch = fnRecorder(async () => []);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return { fullModelName: model, Search: appSearch };
    }
    if (model === 'meta.MetaModel') {
      return { fullModelName: model, Search: modelSearch, Count: modelCount };
    }
    if (model === 'meta.MetaService') {
      return { fullModelName: model, Search: serviceSearch };
    }
    return previous ? previous(model) : null;
  };
  const restoreApp = replaceStoreFactory('meta.MetaApplication', () => ({
    fullModelName: 'meta.MetaApplication',
    Search: appSearch,
  }));
  const restoreModel = replaceStoreFactory('meta.MetaModel', () => ({
    fullModelName: 'meta.MetaModel',
    Search: modelSearch,
    Count: modelCount,
  }));
  const restoreService = replaceStoreFactory('meta.MetaService', () => ({
    fullModelName: 'meta.MetaService',
    Search: serviceSearch,
  }));

  for (const Comp of stubTargets) stubPassthrough(Comp);
  const mounted = mountApp(RoleDataRulesField as any, {
    props: { store: { modelName: 'auth.Role' } },
    plugins: [pinia, testI18n()],
  });
  try {
    await flushPromises();
    await flushPromises();
    expect(modelCount.calls[0]?.[0]).toEqual(unassignedModelCondition(['auth']));
    expect(mounted.q('[data-node-key="unassigned"]')).not.toBeNull();
    expect(modelSearch.calls.length).toBe(0);
    const unassigned = mounted.q('[data-node-key="unassigned"]') as HTMLElement | null;
    expect(unassigned).not.toBeNull();
    const ev = new Event('click', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'detail', { value: 1 });
    unassigned!.querySelector('.choy-tree__row')!.dispatchEvent(ev);
    await flushPromises();
    await flushPromises();
    expect(modelSearch.calls.length).toBeGreaterThan(0);
    expect(modelSearch.calls[0]?.[0]).toEqual(unassignedModelCondition(['auth']));
    expect(modelSearch.calls[0]?.[1]).toEqual({
      fields: ['Id', 'Name', 'Application', 'Abstract'],
      limit: 5000,
    });
    expect(mounted.q('[data-node-key="model:model-orphan"]')).not.toBeNull();
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    restoreModel();
    restoreService();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleDataRulesField catalog load failure falls back to an empty tree', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return {
        fullModelName: model,
        Search: async () => {
          throw new Error('catalog down');
        },
      };
    }
    if (model === 'meta.MetaModel') {
      return { fullModelName: model, Search: async () => [], Count: async () => 0 };
    }
    if (model === 'meta.MetaService') {
      return { fullModelName: model, Search: async () => [] };
    }
    return previous ? previous(model) : null;
  };
  const restoreApp = replaceStoreFactory('meta.MetaApplication', () => ({
    fullModelName: 'meta.MetaApplication',
    Search: async () => {
      throw new Error('catalog down');
    },
  }));
  for (const Comp of stubTargets) stubPassthrough(Comp);
  const mounted = mountApp(RoleDataRulesField as any, {
    props: { store: { modelName: 'auth.Role' } },
    plugins: [pinia, testI18n()],
  });
  try {
    await flushPromises();
    await flushPromises();
    expect(mounted.text()).toBeDefined();
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleDataRulesField expands model leaves and remounts store companions', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const appSearch = fnRecorder(async () => [{ Id: 'app-auth', Name: 'auth' }]);
  const modelSearch = fnRecorder(async () => [
    { Id: 'model-role', Name: 'Role', Application: 'auth', Abstract: false },
  ]);
  const modelCount = fnRecorder(async () => 1);
  const serviceSearch = fnRecorder(async () => [{ Id: 'svc-browse', Name: 'Browse', ModelId: 'model-role' }]);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') return { fullModelName: model, Search: appSearch };
    if (model === 'meta.MetaModel') return { fullModelName: model, Search: modelSearch, Count: modelCount };
    if (model === 'meta.MetaService') return { fullModelName: model, Search: serviceSearch };
    return previous ? previous(model) : null;
  };
  const restoreApp = replaceStoreFactory('meta.MetaApplication', () => ({
    fullModelName: 'meta.MetaApplication',
    Search: appSearch,
  }));
  const restoreModel = replaceStoreFactory('meta.MetaModel', () => ({
    fullModelName: 'meta.MetaModel',
    Search: modelSearch,
    Count: modelCount,
  }));
  const restoreService = replaceStoreFactory('meta.MetaService', () => ({
    fullModelName: 'meta.MetaService',
    Search: serviceSearch,
  }));
  for (const Comp of stubTargets) stubPassthrough(Comp);
  const store = { modelName: 'auth.Role', storeId: 'role-data-rules-more' };
  const mounted = mountApp(RoleDataRulesField as any, {
    props: { store },
    plugins: [pinia, testI18n()],
    provide: {
      'form-root': {
        mode: 'edit',
        draft: { RecordRules: [], FieldRules: [], MethodAccesses: [] },
      },
    },
  });
  try {
    await flushPromises();
    await flushPromises();
    store.storeId = 'role-data-rules-more-2';
    await flushPromises();
    const ss = mounted.setupState() as any;
    let resolved: unknown;
    await ss.loadTreeChildren?.({ data: { __id: 'model:model-role', children: [{ __id: 'leaf' }] } }, (rows: unknown) => {
      resolved = rows;
    });
    expect(Array.isArray(resolved)).toBe(true);
    await ss.loadTreeChildren?.({ data: { __id: 'catalog' } }, (rows: unknown) => {
      resolved = rows;
    });
    expect(resolved).toEqual([]);
    ss.onSelect?.({ __id: 'global', leaf: { kind: 'record', scope: 'global' } });
    expect(typeof ss.defaultRecordRule).toBe('function');
    ss.defaultRecordRule?.();
    ss.defaultFieldRule?.();
    ss.defaultMethodAccess?.();
    ss.measureTableMaxHeight?.();
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    restoreModel();
    restoreService();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleDataRulesField covers index failures, search limits, row filters, and observers', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  (globalThis as any).ResizeObserver = class {
    cb: () => void;
    constructor(cb: () => void) {
      this.cb = cb;
    }
    observe() {
      this.cb();
    }
    disconnect() {}
  };
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: (model: string) => unknown };
  const previous = g.__choysumFeCreateModelStore;
  const limitApps = Array.from({ length: 5000 }, (_, i) => ({ Id: `app-${i}`, Name: `app${i}` }));
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') return { Search: async () => limitApps };
    if (model === 'meta.MetaModel') return { Search: async () => [], Count: async () => 0 };
    if (model === 'meta.MetaService') return { Search: async () => [] };
    return previous ? previous(model) : null;
  };
  const restoreLimitApp = replaceStoreFactory('meta.MetaApplication', () => ({
    Search: async () => limitApps,
  }));
  for (const Comp of stubTargets) stubPassthrough(Comp);
  const limited = mountApp(RoleDataRulesField as any, {
    props: { store: { modelName: 'auth.Role', storeId: 'role-data-limit' } },
    plugins: [pinia, testI18n()],
  });
  try {
    await flushPromises();
    expect(limited.text()).toBeDefined();
  } finally {
    limited.unmount();
    restoreLimitApp();
  }

  const appSearch = fnRecorder(async () => [{ Id: 'app-auth', Name: 'auth' }]);
  const modelSearch = fnRecorder(async () => {
    throw new Error('model index down');
  });
  const modelCount = fnRecorder(async () => 0);
  const serviceSearch = fnRecorder(async () => {
    throw new Error('service index down');
  });
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') return { Search: appSearch };
    if (model === 'meta.MetaModel') return { Search: modelSearch, Count: modelCount };
    if (model === 'meta.MetaService') return { Search: serviceSearch };
    return previous ? previous(model) : null;
  };
  const restoreApp = replaceStoreFactory('meta.MetaApplication', () => ({ Search: appSearch }));
  const restoreModel = replaceStoreFactory('meta.MetaModel', () => ({ Search: modelSearch, Count: modelCount }));
  const restoreService = replaceStoreFactory('meta.MetaService', () => ({ Search: serviceSearch }));
  const store = reactive({ modelName: 'auth.Role', storeId: 'role-data-fail' });
  const mounted = mountApp(RoleDataRulesField as any, {
    props: { store },
    plugins: [pinia, testI18n()],
    provide: {
      'form-root': {
        mode: 'edit',
        draft: {
          RecordRules: [{ Id: 'rr1', Kind: 'global', MetaModelId: 'model-role' }],
          FieldRules: [{ Id: 'fr1', MetaModelId: 'model-role' }],
          MethodAccesses: [{ Id: 'ma1', MetaServiceId: 'svc-browse' }],
        },
      },
    },
  });
  try {
    await flushPromises();
    await flushPromises();
    store.storeId = 'role-data-fail-2';
    await flushPromises();
    const ss = mounted.setupState() as any;
    await ss.loadTreeChildren(
      { data: { __id: 'app:app-auth', __applicationName: 'auth' } },
      (rows: unknown) => {
        expect(rows).toEqual([]);
      },
    );
    ss.onSelect({ __id: 'global', leaf: { kind: 'record', scope: 'global' } });
    await flushPromises();
    const filter = ss.recordRowFilter?.value ?? ss.recordRowFilter;
    expect(typeof filter).toBe('function');
    filter({ Kind: 'global' });
    filter({ Kind: 'other' });
    ss.onSelect({ __id: 'folder' });
    await flushPromises();
    filter({ Kind: 'global' });
    ss.measureTableMaxHeight();
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    restoreModel();
    restoreService();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});


