// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { replaceStoreFactory } from '@/web/web/stores/registry';
import RoleUiAccessField from './RoleUiAccessField.vue';

function uiResourceStore() {
  return {
    fullModelName: 'meta.MetaUiResource',
    Search: async (condition: any) => {
      const parts = Array.isArray(condition?.And) ? condition.And : [condition];
      const isRoot = parts.some(
        (part: unknown) => Array.isArray(part) && part[0] === 'ParentId' && part[1] === 'is',
      );
      // Roots only; returning the same row for child queries would recurse forever.
      if (isRoot) {
        return [
          { Id: 'menu-access', Title: 'Access Control', Name: 'access', Type: 'MENU', ParentId: null, Sequence: 1 },
        ];
      }
      const parentId = parts.find(
        (part: unknown) => Array.isArray(part) && part[0] === 'ParentId' && part[1] === '=',
      ) as unknown[] | undefined;
      if (parentId?.[2] === 'menu-access') {
        return [
          { Id: 'menu-users', Title: 'Users', Name: 'users', Type: 'MENU', ParentId: 'menu-access', Sequence: 1 },
        ];
      }
      return [];
    },
    Browse: async () => null,
  };
}

function testI18n() {
  return createI18n({ legacy: false, locale: 'en', messages: { en: {} } });
}

test('RoleUiAccessField asks to pick a menu before showing grant rows', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'meta.MetaUiResource') return previous ? previous(model) : null;
    return uiResourceStore();
  };
  const restoreFactory = replaceStoreFactory('meta.MetaUiResource', () => uiResourceStore());

  const mounted = mountApp(RoleUiAccessField as any, {
    props: {
      store: {
        modelName: 'auth.Role',
        metadata: { fields: { AccessUiResourceIds: { type: 'ManyToManyIds' } } },
      },
    },
    plugins: [pinia, testI18n()],
  });
  try {
    await flushPromises();
    expect(mounted.q('[data-testid=role-ui-access-field]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pick-menu]')).not.toBeNull();
    expect(mounted.text()).toContain('Access Control');
    expect(mounted.text()).not.toContain('Users');
    expect(mounted.q('[data-node-key="menu-access"]')?.getAttribute('aria-expanded')).toBe('false');
  } finally {
    mounted.unmount();
    restoreFactory();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});
