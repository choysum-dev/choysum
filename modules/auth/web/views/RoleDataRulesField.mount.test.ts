// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, nextTick } from 'vue';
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
import RoleDataRulesField from './RoleDataRulesField.vue';

function testI18n() {
  return createI18n({ legacy: false, locale: 'en', messages: { en: {} } });
}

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

const stubTargets = [
  ChoyBooleanField,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoySelectionField,
] as any[];

test('RoleDataRulesField loads Global and application catalog leaves', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const appSearch = fnRecorder(async () => [{ Id: 'app-auth', Name: 'auth' }]);
  const modelSearch = fnRecorder(async () => [
    { Id: 'model-role', Name: 'Role', Application: 'auth', Abstract: false },
  ]);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return { fullModelName: model, Search: appSearch };
    }
    if (model === 'meta.MetaModel') {
      return { fullModelName: model, Search: modelSearch };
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
    expect(modelSearch.calls.length).toBeGreaterThan(0);
    expect(mounted.q('[data-testid=role-data-rules-field]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-data-rules-pick-kind]')).not.toBeNull();
    expect(mounted.q('[data-node-key="global"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted.q('[data-node-key="app:app-auth"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted.text()).toContain('Global');
    expect(mounted.text()).toContain('auth');
    expect(mounted.q('[data-node-key="kind:record:global"]')).toBeNull();
    expect(mounted.q('[data-node-key="model:model-role"]')).toBeNull();
    expect(mounted.text()).not.toContain('UI Resource Details');
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreApp();
    restoreModel();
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
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return { fullModelName: model, Search: appSearch };
    }
    if (model === 'meta.MetaModel') {
      return { fullModelName: model, Search: modelSearch };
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
    const globalGroup = mounted.q('[data-node-key="global"]') as HTMLElement | null;
    expect(globalGroup).not.toBeNull();
    expect(globalGroup?.getAttribute('aria-expanded')).toBe('false');
    globalGroup!.querySelector('.choy-tree__row')!.dispatchEvent(rowClick());
    await nextTick();
    const recordLeaf = mounted.q('[data-node-key="kind:record:global"]') as HTMLElement | null;
    expect(recordLeaf).not.toBeNull();
    recordLeaf!.querySelector('.choy-tree__row')!.dispatchEvent(rowClick());
    await nextTick();
    expect(mounted.q('[data-testid=role-data-rules-pick-kind]')).toBeNull();
    expect(mounted.q('[data-node-key="kind:record:global"]')?.getAttribute('aria-selected')).toBe('true');
    expect(mounted.text()).not.toContain('Without a matching grant');
    expect(mounted.text()).not.toContain('Field visibility under deny by default');
    expect(mounted.text()).not.toContain('RPC allow/deny under deny by default');

    expect(globalGroup?.getAttribute('aria-selected')).toBeNull();
    globalGroup!.querySelector('.choy-tree__row')!.dispatchEvent(rowClick());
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
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});
