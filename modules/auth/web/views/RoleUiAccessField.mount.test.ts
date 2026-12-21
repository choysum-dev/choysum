// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { nextTick, reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { ChoyBooleanField, ChoySection } from '@/web';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { replaceStoreFactory } from '@/web/web/stores/registry';
import { exportFieldSelection } from '@/web/web/query/utils/registry/field';
import RoleUiAccessField from './RoleUiAccessField.vue';
import RoleUiAccessSwitch from './RoleUiAccessSwitch.vue';
import { h } from 'vue';

function testI18n() {
  return createI18n({ legacy: false, locale: 'en', messages: { en: {} } });
}

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'title', 'label', 'modelValue', 'readonly'],
    setup(props: any, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': props.prop || undefined,
            'data-label': props.label || undefined,
            ...attrs,
          },
          typeof slots.default === 'function' ? slots.default() : slots.default,
        );
    },
  });
}

function stubSwitch() {
  stubSfc(RoleUiAccessSwitch as any, {
    name: 'RoleUiAccessSwitch',
    props: ['modelValue', 'label', 'name', 'readonly'],
    emits: ['update:modelValue'],
    setup(props: any, { emit, attrs }: any) {
      return () =>
        h(
          'button',
          {
            type: 'button',
            'data-stub': 'RoleUiAccessSwitch',
            'data-testid': 'role-ui-access-switch',
            'data-label': props.label,
            'data-on': props.modelValue ? 'true' : 'false',
            disabled: !!props.readonly,
            ...attrs,
            onClick: () => emit('update:modelValue', !props.modelValue),
          },
          props.label,
        );
    },
  });
}

const stubTargets = [ChoyBooleanField, ChoySection] as any[];

const sampleApps = [
  { Id: 'app-auth', Name: 'auth' },
  { Id: 'app-base', Name: 'base' },
];

const sampleModules = [
  { Name: 'auth', Category: 'User/Authentication' },
  { Name: 'base', Category: 'Base' },
];

const sampleResources = [
  {
    Id: 'menu-access',
    Title: 'Access Control',
    Name: 'auth.menu.root',
    Type: 'MENU',
    ParentId: null,
    Sequence: 1,
  },
  {
    Id: 'menu-users',
    Title: 'Users',
    Name: 'users',
    Type: 'MENU',
    ParentId: 'menu-access',
    Sequence: 1,
    UiPath: '/auth/users',
  },
  {
    Id: 'menu-settings-auth',
    Title: '',
    Name: 'auth.menu.settings_app',
    Type: 'MENU',
    ParentId: null,
    Sequence: 3,
  },
  {
    Id: 'route-users',
    Title: 'User List',
    Name: 'users.list',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 1,
    UiPath: '/auth/users',
    Requires: ['auth.User.Search'],
  },
  {
    Id: 'action-create',
    Title: 'Create',
    Name: 'users.create',
    Type: 'ACTION',
    ParentId: null,
    Sequence: 1,
  },
];

const sampleMenuRoutes = [{ MenuUiResourceId: 'menu-users', RouteUiResourceId: 'route-users' }];
const sampleRouteActions = [
  { RouteUiResourceId: 'route-users', ActionUiResourceId: 'action-create' },
];

function rowClick() {
  const ev = new Event('click', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'detail', { value: 1 });
  return ev;
}

function installCatalogStores() {
  const appSearch = fnRecorder(async () => sampleApps);
  const moduleSearch = fnRecorder(async () => sampleModules);
  const resourceSearch = fnRecorder(async (_condition: unknown, options?: { fields?: unknown }) => {
    const fields = Array.isArray(options?.fields) ? options.fields : [];
    const wantRequires = fields.includes('Requires');
    return sampleResources.map((row) => {
      if (wantRequires) return row;
      const { Requires: _requires, ...rest } = row as typeof row & { Requires?: unknown };
      return rest;
    });
  });
  const resourceBrowse = fnRecorder(async (id: string) => {
    return sampleResources.find((row) => row.Id === id) || null;
  });
  const menuRouteSearch = fnRecorder(async () => sampleMenuRoutes);
  const routeActionSearch = fnRecorder(async () => sampleRouteActions);
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') {
      return { fullModelName: model, Search: appSearch };
    }
    if (model === 'meta.MetaModule') {
      return { fullModelName: model, Search: moduleSearch };
    }
    if (model === 'meta.MetaUiResource') {
      return { fullModelName: model, Search: resourceSearch, Browse: resourceBrowse };
    }
    if (model === 'meta.MetaUiResourceMenuRoute') {
      return { fullModelName: model, Search: menuRouteSearch };
    }
    if (model === 'meta.MetaUiResourceRouteAction') {
      return { fullModelName: model, Search: routeActionSearch };
    }
    return previous ? previous(model) : null;
  };
  const restores = [
    replaceStoreFactory('meta.MetaApplication', () => ({
      fullModelName: 'meta.MetaApplication',
      Search: appSearch,
    })),
    replaceStoreFactory('meta.MetaModule', () => ({
      fullModelName: 'meta.MetaModule',
      Search: moduleSearch,
    })),
    replaceStoreFactory('meta.MetaUiResource', () => ({
      fullModelName: 'meta.MetaUiResource',
      Search: resourceSearch,
      Browse: resourceBrowse,
    })),
    replaceStoreFactory('meta.MetaUiResourceMenuRoute', () => ({
      fullModelName: 'meta.MetaUiResourceMenuRoute',
      Search: menuRouteSearch,
    })),
    replaceStoreFactory('meta.MetaUiResourceRouteAction', () => ({
      fullModelName: 'meta.MetaUiResourceRouteAction',
      Search: routeActionSearch,
    })),
  ];
  return {
    appSearch,
    moduleSearch,
    resourceSearch,
    resourceBrowse,
    menuRouteSearch,
    routeActionSearch,
    restore() {
      for (const restore of restores) restore();
      if (previous === undefined) delete g.__choysumFeCreateModelStore;
      else g.__choysumFeCreateModelStore = previous;
    },
  };
}

async function clickNode(mounted: { q: (sel: string) => Element | null }, key: string) {
  const node = mounted.q(`[data-node-key="${key}"]`) as HTMLElement | null;
  expect(node).not.toBeNull();
  node!.querySelector('.choy-tree__row')!.dispatchEvent(rowClick());
  await nextTick();
}

async function expandNode(mounted: { q: (sel: string) => Element | null }, key: string) {
  const node = mounted.q(`[data-node-key="${key}"]`) as HTMLElement | null;
  expect(node).not.toBeNull();
  if (node!.getAttribute('aria-expanded') === 'true') return;
  node!.querySelector('.choy-tree__expand')!.dispatchEvent(rowClick());
  await nextTick();
}

function mountField(opts: {
  pinia: ReturnType<typeof createPinia>;
  storeId: string;
  draft?: Record<string, any>;
  mode?: string;
}) {
  const draft = reactive(opts.draft || { UiResources: [] as Array<Record<string, any>> });
  if (!Array.isArray(draft.UiResources)) draft.UiResources = [];
  return {
    draft,
    mounted: mountApp(RoleUiAccessField as any, {
      props: { store: { modelName: 'auth.Role', storeId: opts.storeId } },
      plugins: [opts.pinia, testI18n()],
      provide: {
        'form-root': {
          mode: opts.mode || 'edit',
          draft,
        },
      },
    }),
  };
}

test('RoleUiAccessField loads catalog root with general resources and menu tree', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();

  const { mounted } = mountField({ pinia, storeId: 'role-ui-access-mount' });
  try {
    await flushPromises();
    await flushPromises();
    expect(stores.appSearch.calls.length).toBeGreaterThan(0);
    expect(stores.moduleSearch.calls.length).toBeGreaterThan(0);
    expect(stores.resourceSearch.calls.length).toBeGreaterThan(0);
    expect(stores.menuRouteSearch.calls.length).toBeGreaterThan(0);
    expect(stores.routeActionSearch.calls.length).toBeGreaterThan(0);
    const resourceFields = (stores.resourceSearch.calls[0] as any)?.[1]?.fields || [];
    expect(resourceFields.includes('Requires')).toBe(false);
    expect(JSON.stringify(resourceFields)).toContain('ParentId');
    expect(JSON.stringify(resourceFields)).toContain('UiPath');
    expect((stores.menuRouteSearch.calls[0] as any)?.[1]?.fields).toEqual([
      { MenuUiResourceId: ['Id'] },
      { RouteUiResourceId: ['Id'] },
    ]);
    expect((stores.routeActionSearch.calls[0] as any)?.[1]?.fields).toEqual([
      { RouteUiResourceId: ['Id'] },
      { ActionUiResourceId: ['Id'] },
    ]);
    expect(stores.resourceBrowse.calls.length).toBe(0);
    expect(mounted.q('[data-testid=role-ui-access-field]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pick-leaf]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pick-leaf]')?.textContent || '').toContain(
      'Select General resources, an application, or a menu',
    );
    expect(mounted.q('[data-node-key="catalog"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted.text()).toContain('UI Resources');
    expect(mounted.text()).toContain('General resources');
    expect(mounted.text()).toContain('Access Control');
    expect(mounted.q('[data-node-key="applications"]')).toBeNull();
    expect(mounted.q('[data-node-key="app:app-auth"]')).toBeNull();
    await expandNode(mounted, 'global');
    expect(mounted.q('[data-node-key="app:app-auth"]')?.textContent || '').toContain('auth');
    expect(mounted.q('[data-node-key="app:app-auth"]')?.textContent || '').not.toContain('Access Control');
    expect(mounted.q('[data-node-key="resource:menu-settings-auth"]')?.textContent || '').toContain('Access Control');
    expect(mounted.q('[data-node-key="global"]')).not.toBeNull();
    expect(mounted.q('[data-node-key="resource:menu-access"]')).not.toBeNull();
    expect(mounted.q('[data-node-key="resource:menu-access"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted.q('[data-node-key="resource:menu-users"]')).toBeNull();
    await clickNode(mounted, 'resource:menu-access');
    expect(mounted.q('[data-node-key="resource:menu-access"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted.q('[data-node-key="resource:menu-users"]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pane]')).not.toBeNull();
    await clickNode(mounted, 'resource:menu-access');
    expect(mounted.q('[data-node-key="resource:menu-access"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted.q('[data-node-key="resource:menu-users"]')).toBeNull();
    expect(mounted.q('[data-node-key="resource:route-users"]')).toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pane]')).not.toBeNull();
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    stores.restore();
  }
});

test('RoleUiAccessField selects global / application leaves without Requires', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();

  const { mounted } = mountField({
    pinia,
    storeId: 'role-ui-access-global',
    draft: {
      UiResources: [
        { Id: 'g1', Allow: true, MetaApplicationId: null, MetaUiResourceId: null },
        { Id: 'a1', Allow: true, MetaApplicationId: 'app-auth', MetaUiResourceId: null },
      ],
    },
  });
  try {
    await flushPromises();
    await flushPromises();
    expect(mounted.q('[data-node-key="catalog"]')?.textContent || '').toContain('2');
    expect(mounted.q('[data-node-key="global"]')?.textContent || '').toContain('2');

    await clickNode(mounted, 'global');
    expect(mounted.q('[data-node-key="global"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted.q('[data-testid=role-ui-access-pick-leaf]')).toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pane]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-requires]')).toBeNull();
    expect(mounted.q('[data-stub="RoleUiAccessSwitch"]')).not.toBeNull();

    await clickNode(mounted, 'app:app-auth');
    expect(mounted.q('[data-testid=role-ui-access-requires]')).toBeNull();
    expect(mounted.q('[data-node-key="app:app-auth"]')?.getAttribute('aria-selected')).toBe('true');

    const selection = exportFieldSelection('role-ui-access-global');
    expect(selection).toContain('UiResources.MetaApplicationId');
    expect(selection).toContain('UiResources.MetaUiResourceId');
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    stores.restore();
  }
});

test('RoleUiAccessField shows menu switches and Requires without route tree leaves', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();

  const { mounted, draft } = mountField({
    pinia,
    storeId: 'role-ui-access-requires',
    draft: { UiResources: [] },
  });
  try {
    await flushPromises();
    await flushPromises();

    await clickNode(mounted, 'resource:menu-access');
    expect(mounted.q('[data-node-key="resource:menu-access"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted.q('[data-node-key="resource:menu-users"]')).not.toBeNull();
    expect(mounted.q('[data-node-key="resource:route-users"]')).toBeNull();
    expect(mounted.q('[data-node-key="resource:action-create"]')).toBeNull();

    await clickNode(mounted, 'resource:menu-users');
    await flushPromises();
    expect(stores.resourceBrowse.calls.some((call) => call[0] === 'menu-users')).toBe(true);
    expect(mounted.q('[data-testid=role-ui-access-pane]')).not.toBeNull();
    expect(mounted.text()).toContain('Users');
    expect(mounted.text()).toContain('User List');
    expect(mounted.text()).toContain('Create');
    expect(mounted.text()).toContain('Menu · users');
    expect(mounted.text()).toContain('/auth/users');
    expect(mounted.text()).toContain('Route ·');
    expect(mounted.text()).not.toContain('Page ·');
    expect(mounted.text()).toContain('Action · users.create');
    expect(mounted.q('[data-anchor="choy.grid"]')).not.toBeNull();
    expect(mounted.q('[data-anchor="choy.col"]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-requires]')).not.toBeNull();
    expect(mounted.text()).toContain('This resource does not require service calls.');

    const pageRow = mounted.q('[data-testid="role-ui-access-row-resource:route-users"]') as HTMLElement | null;
    expect(pageRow).not.toBeNull();
    pageRow!.dispatchEvent(new Event('click', { bubbles: true }));
    await flushPromises();
    expect(stores.resourceBrowse.calls.some((call) => call[0] === 'route-users')).toBe(true);
    expect(mounted.q('[data-testid=choy-collapsible-trigger]')).not.toBeNull();
    expect(mounted.text()).not.toContain('auth.User.Search');
    (mounted.q('[data-testid=choy-collapsible-trigger]') as HTMLElement).dispatchEvent(
      new Event('click', { bubbles: true }),
    );
    await nextTick();
    expect(mounted.text()).toContain('auth.User.Search');

    const actionRow = mounted.q(
      '[data-testid="role-ui-access-row-resource:action-create"]',
    ) as HTMLElement | null;
    expect(actionRow).not.toBeNull();
    const actionSwitch = actionRow!.querySelector(
      '[data-testid=role-ui-access-switch]',
    ) as HTMLButtonElement | null;
    expect(actionSwitch).not.toBeNull();
    actionSwitch!.dispatchEvent(new Event('click', { bubbles: true }));
    await nextTick();
    expect(draft.UiResources.some((row: any) => row.MetaUiResourceId === 'action-create' && row.Allow === true)).toBe(
      true,
    );

    actionSwitch!.dispatchEvent(new Event('click', { bubbles: true }));
    await nextTick();
    expect(draft.UiResources.some((row: any) => row.MetaUiResourceId === 'action-create')).toBe(false);
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    stores.restore();
  }
});
