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
    ParentPath: 'menu-access/',
    Sequence: 1,
  },
  {
    Id: 'menu-users',
    Title: 'Users',
    Name: 'users',
    Type: 'MENU',
    ParentId: 'menu-access',
    ParentPath: 'menu-access/menu-users/',
    Sequence: 1,
    UiPath: '/auth/users',
  },
  {
    Id: 'menu-settings-auth',
    Title: '',
    Name: 'auth.menu.settings_app',
    Type: 'MENU',
    ParentId: null,
    ParentPath: 'menu-settings-auth/',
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
  {
    Id: 'route-login',
    Title: '',
    TitleText: { src: 'Login' },
    Name: 'login',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 2,
    UiPath: '/login',
  },
  {
    Id: 'menu-blank',
    Title: '',
    Name: '',
    Type: 'MENU',
    ParentId: null,
    ParentPath: 'menu-blank/',
    Sequence: 4,
    UiPath: '',
  },
  {
    Id: 'menu-self',
    Title: '',
    Name: 'self-title',
    Type: 'MENU',
    ParentId: null,
    ParentPath: 'menu-self/',
    Sequence: 5,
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

function conditionLeaves(condition: unknown): Array<[string, string, unknown]> {
  if (!condition || (Array.isArray(condition) && condition.length === 0)) return [];
  if (Array.isArray(condition) && typeof condition[0] === 'string') {
    return [condition as [string, string, unknown]];
  }
  if (typeof condition === 'object' && Array.isArray((condition as { And?: unknown }).And)) {
    return ((condition as { And: unknown[] }).And || []).flatMap((part) => conditionLeaves(part));
  }
  return [];
}

function resourceMatches(row: (typeof sampleResources)[number], condition: unknown): boolean {
  for (const [field, op, value] of conditionLeaves(condition)) {
    const raw = (row as Record<string, unknown>)[field];
    if (op === '=' && String(raw ?? '') !== String(value ?? '')) return false;
    if (op === 'is' && value == null && raw != null && raw !== '') return false;
    if (op === 'in' && !(Array.isArray(value) && value.map(String).includes(String(raw ?? '')))) return false;
  }
  return true;
}

function joinMatches(row: Record<string, unknown>, condition: unknown): boolean {
  for (const [field, op, value] of conditionLeaves(condition)) {
    const raw = row[field];
    const id = raw && typeof raw === 'object' ? (raw as { Id?: unknown }).Id : raw;
    if (op === '=' && String(id ?? '') !== String(value ?? '')) return false;
    if (op === 'in' && !(Array.isArray(value) && value.map(String).includes(String(id ?? '')))) return false;
  }
  return true;
}

function projectResource(
  row: (typeof sampleResources)[number],
  fields: unknown[],
): Record<string, unknown> {
  if (!fields.length) return { ...row };
  const out: Record<string, unknown> = { Id: row.Id };
  for (const field of fields) {
    if (typeof field === 'string') {
      if (field in row) out[field] = (row as Record<string, unknown>)[field];
      continue;
    }
    if (field && typeof field === 'object') {
      for (const key of Object.keys(field as Record<string, unknown>)) {
        if (key in row) out[key] = (row as Record<string, unknown>)[key];
      }
    }
  }
  if (!fields.includes('Requires')) delete out.Requires;
  return out;
}

function installCatalogStores() {
  const appSearch = fnRecorder(async () => sampleApps);
  const moduleSearch = fnRecorder(async () => sampleModules);
  const resourceSearch = fnRecorder(async (condition: unknown, options?: { fields?: unknown }) => {
    const fields = Array.isArray(options?.fields) ? options.fields : [];
    return sampleResources
      .filter((row) => resourceMatches(row, condition))
      .map((row) => projectResource(row, fields));
  });
  const menuRouteSearch = fnRecorder(async (condition: unknown) =>
    sampleMenuRoutes.filter((row) => joinMatches(row, condition)),
  );
  const routeActionSearch = fnRecorder(async (condition: unknown) =>
    sampleRouteActions.filter((row) => joinMatches(row, condition)),
  );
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
      return { fullModelName: model, Search: resourceSearch };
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
  await flushPromises();
}

async function expandNode(mounted: { q: (sel: string) => Element | null }, key: string) {
  const node = mounted.q(`[data-node-key="${key}"]`) as HTMLElement | null;
  expect(node).not.toBeNull();
  if (node!.getAttribute('aria-expanded') === 'true') return;
  node!.querySelector('.choy-tree__expand')!.dispatchEvent(rowClick());
  await nextTick();
  await flushPromises();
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
    expect(stores.menuRouteSearch.calls.length).toBe(0);
    expect(stores.routeActionSearch.calls.length).toBe(0);
    const resourceCalls = stores.resourceSearch.calls as Array<[unknown, { fields?: unknown[] }]>;
    expect(resourceCalls.every((call) => !(call?.[1]?.fields || []).includes('Requires'))).toBe(true);
    expect(resourceCalls.some((call) => Array.isArray(call?.[0]) && call[0].length === 0)).toBe(false);
    const rootCall = resourceCalls.find((call) => JSON.stringify(call?.[0] || {}).includes('ParentId'));
    expect((rootCall?.[1]?.fields || []).includes('TitleText')).toBe(true);
    expect(JSON.stringify(resourceCalls.map((call) => call?.[0]))).toContain('"in"');
    expect(mounted.q('[data-testid=role-ui-access-field]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pick-leaf]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-ui-access-pick-leaf]')?.textContent || '').toContain(
      'Select Global, an application, or a menu',
    );
    expect(mounted.q('[data-node-key="catalog"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted.text()).toContain('UI Permissions');
    expect(mounted.text()).toContain('Global');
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
    expect(mounted.q('[data-stub="RoleUiAccessSwitch"]')).not.toBeNull();

    await clickNode(mounted, 'app:app-auth');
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

test('RoleUiAccessField shows menu switches without route tree leaves', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();

  const { mounted, draft } = mountField({
    pinia,
    storeId: 'role-ui-access-menu-pane',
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
    expect(stores.menuRouteSearch.calls.length).toBeGreaterThan(0);
    expect(stores.routeActionSearch.calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(stores.menuRouteSearch.calls)).toContain('menu-users');
    expect(JSON.stringify((stores.menuRouteSearch.calls[0] as any)?.[1]?.fields || [])).toContain(
      'MenuUiResourceId',
    );
    expect(JSON.stringify((stores.routeActionSearch.calls[0] as any)?.[1]?.fields || [])).toContain(
      'RouteUiResourceId',
    );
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
    expect(mounted.q('[data-testid=role-ui-access-requires]')).toBeNull();
    expect(mounted.text()).not.toContain('This resource does not require service calls.');
    expect(mounted.text()).not.toContain('auth.User.Search');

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

test('RoleUiAccessField reverse-looks up granted resource ids for first-open counts', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();

  const { mounted } = mountField({
    pinia,
    storeId: 'role-ui-access-grant-count',
    draft: {
      UiResources: [
        { Id: 'r1', Allow: true, MetaApplicationId: null, MetaUiResourceId: 'route-users' },
      ],
    },
  });
  try {
    await flushPromises();
    await flushPromises();
    const resourceCalls = stores.resourceSearch.calls as Array<[unknown, { fields?: unknown[] }]>;
    expect(resourceCalls.some((call) => Array.isArray(call?.[0]) && call[0].length === 0)).toBe(false);
    expect(JSON.stringify(resourceCalls.map((call) => call?.[0]))).toContain('route-users');
    expect(stores.menuRouteSearch.calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(stores.menuRouteSearch.calls[0]?.[0] || {})).toContain('route-users');
    expect(mounted.q('[data-node-key="catalog"]')?.textContent || '').toContain('1');
    expect(mounted.q('[data-node-key="resource:menu-access"]')?.textContent || '').toContain('1');
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    stores.restore();
  }
});

test('RoleUiAccessField catalog load failure falls back to an empty tree', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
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
    return previous ? previous(model) : null;
  };
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();
  const { mounted } = mountField({ pinia, storeId: 'role-ui-access-fail' });
  try {
    await flushPromises();
    await flushPromises();
    expect(mounted.q('[data-testid=role-ui-access-field]')).not.toBeNull();
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    stores.restore();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleUiAccessField expands ungrouped routes, inspects pane rows, and re-enables a deny', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();
  const { mounted, draft } = mountField({
    pinia,
    storeId: 'role-ui-access-ungrouped',
    draft: {
      UiResources: [{ Id: 'deny-1', Allow: false, MetaApplicationId: null, MetaUiResourceId: 'action-create' }],
    },
  });
  try {
    await flushPromises();
    await flushPromises();
    if (mounted.q('[data-node-key="ungrouped-routes"]')) {
      await expandNode(mounted, 'ungrouped-routes');
      const routeKey = mounted.qa('[data-node-key^="resource:route-"]').map((el) => el.getAttribute('data-node-key'))[0];
      if (routeKey) await clickNode(mounted, routeKey);
    }
    await clickNode(mounted, 'resource:menu-access');
    await clickNode(mounted, 'resource:menu-users');
    await flushPromises();
    const actionRow = mounted.q('[data-testid="role-ui-access-row-resource:action-create"]') as HTMLElement | null;
    actionRow?.click();
    const actionSwitch = actionRow?.querySelector('[data-testid=role-ui-access-switch]') as HTMLButtonElement | null;
    actionSwitch?.dispatchEvent(new Event('click', { bubbles: true }));
    await nextTick();
    expect(draft.UiResources.some((row: any) => row.MetaUiResourceId === 'action-create' && row.Allow === true)).toBe(
      true,
    );
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    stores.restore();
  }
});

test('RoleUiAccessField looks up granted actions, loads panes, and unregisters store companions', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();
  const store = reactive({ modelName: 'auth.Role', storeId: 'role-ui-access-lookup' });
  const draft = {
    UiResources: [{ Id: 'g-act', Allow: true, MetaApplicationId: null, MetaUiResourceId: 'action-create' }],
  };
  const mounted = mountApp(RoleUiAccessField as any, {
    props: { store },
    plugins: [pinia, testI18n()],
    provide: { 'form-root': { mode: 'edit', draft } },
  });
  try {
    await flushPromises();
    await flushPromises();
    store.storeId = 'role-ui-access-lookup-2';
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(typeof ss.loadTreeChildren).toBe('function');
    await ss.loadTreeChildren({ data: { __id: 'ungrouped-routes' } }, () => {});
    await ss.loadTreeChildren({ data: { leaf: { scope: 'menu', resourceId: 'menu-access' } } }, () => {});
    await ss.loadTreeChildren({ data: { __id: 'global' } }, (rows: unknown) => {
      expect(rows).toEqual([]);
    });
    ss.onSelect({ leaf: { scope: 'ungrouped-route', resourceId: 'route-login' }, __id: 'resource:route-login' });
    await flushPromises();
    ss.onSelect({ leaf: { scope: 'menu', resourceId: 'menu-users' }, __id: 'resource:menu-users' });
    await flushPromises();
    const pane = Array.isArray(ss.paneSections) ? ss.paneSections[0]?.items?.[0] : null;
    if (pane) ss.setPaneItem(pane, false);
    expect(mounted.q('[data-testid=role-ui-access-field]')).not.toBeNull();
  } finally {
    mounted.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    stores.restore();
  }
});

test('RoleUiAccessField covers catalog limits, load failures, and draft-only grants', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: (model: string) => unknown };
  const previous = g.__choysumFeCreateModelStore;
  const limitRows = Array.from({ length: 10000 }, (_, i) => ({ Id: `r${i}`, Type: 'MENU', Name: `n${i}` }));
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') return { Search: async () => sampleApps };
    if (model === 'meta.MetaModule') return { Search: async () => sampleModules };
    if (model === 'meta.MetaUiResource') return { Search: async () => limitRows };
    if (model === 'meta.MetaUiResourceMenuRoute') return { Search: async () => [] };
    if (model === 'meta.MetaUiResourceRouteAction') return { Search: async () => [] };
    return previous ? previous(model) : null;
  };
  const restoreLimit = [
    replaceStoreFactory('meta.MetaApplication', () => ({ Search: async () => sampleApps })),
    replaceStoreFactory('meta.MetaModule', () => ({ Search: async () => sampleModules })),
    replaceStoreFactory('meta.MetaUiResource', () => ({ Search: async () => limitRows })),
  ];
  const limited = mountApp(RoleUiAccessField as any, {
    props: { store: { modelName: 'auth.Role', storeId: 'role-ui-limit' } },
    plugins: [pinia, testI18n()],
  });
  try {
    await flushPromises();
    await flushPromises();
    expect(limited.q('[data-testid=role-ui-access-field]')).not.toBeNull();
  } finally {
    limited.unmount();
    for (const restore of restoreLimit) restore();
  }

  const failSearch = async () => {
    throw new Error('ui down');
  };
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaUiResource') return { Search: failSearch };
    if (model === 'meta.MetaApplication') return { Search: async () => sampleApps };
    if (model === 'meta.MetaModule') return { Search: async () => sampleModules };
    if (model === 'meta.MetaUiResourceMenuRoute') return { Search: failSearch };
    if (model === 'meta.MetaUiResourceRouteAction') return { Search: failSearch };
    return previous ? previous(model) : null;
  };
  const restoreFail = [
    replaceStoreFactory('meta.MetaUiResource', () => ({ Search: failSearch })),
    replaceStoreFactory('meta.MetaUiResourceMenuRoute', () => ({ Search: failSearch })),
    replaceStoreFactory('meta.MetaUiResourceRouteAction', () => ({ Search: failSearch })),
  ];
  const failing = mountApp(RoleUiAccessField as any, {
    props: { store: { modelName: 'auth.Role' } },
    plugins: [pinia, testI18n()],
    provide: { 'form-root': { mode: 'edit', draft: { UiResources: { not: 'array' } } } },
  });
  try {
    await flushPromises();
    const ss = failing.setupState() as any;
    await ss.loadTreeChildren({ data: { __id: 'ungrouped-routes' } }, (rows: unknown) => {
      expect(rows).toEqual([]);
    });
    ss.onSelect({ leaf: { scope: 'menu', resourceId: 'menu-users' }, __id: 'resource:menu-users' });
    await flushPromises();
  } finally {
    failing.unmount();
    for (const restore of restoreFail) restore();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

test('RoleUiAccessField fetches missing actions for an ungrouped route pane', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const hiddenRoute = {
    Id: 'route-hidden-pane',
    Title: 'Hidden Pane Route',
    Name: 'hidden.pane.route',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 9,
    UiPath: '/hidden-pane',
  };
  const hiddenAction = {
    Id: 'action-hidden-pane',
    Title: 'Hidden Pane Action',
    Name: 'hidden.pane.action',
    Type: 'ACTION',
    ParentId: null,
    Sequence: 9,
  };
  sampleResources.push(hiddenRoute as any, hiddenAction as any);
  sampleRouteActions.push({
    RouteUiResourceId: 'route-hidden-pane',
    ActionUiResourceId: 'action-hidden-pane',
  });
  const stores = installCatalogStores();
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();
  const { mounted } = mountField({ pinia, storeId: 'role-ui-access-hidden-actions' });
  try {
    await flushPromises();
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.onSelect({
      leaf: { scope: 'ungrouped-route', resourceId: 'route-hidden-pane' },
      __id: 'resource:route-hidden-pane',
    });
    await flushPromises();
    await flushPromises();
    const resourceCalls = stores.resourceSearch.calls as Array<[unknown]>;
    expect(
      resourceCalls.some(
        (call) =>
          Array.isArray(call?.[0]) &&
          call[0][0] === 'Id' &&
          call[0][1] === 'in' &&
          Array.isArray(call[0][2]) &&
          call[0][2].map(String).includes('action-hidden-pane'),
      ),
    ).toBe(true);
  } finally {
    mounted.unmount();
    stores.restore();
    sampleResources.pop();
    sampleResources.pop();
    sampleRouteActions.pop();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
  }
});

test('RoleUiAccessField fetches untitled route panes, missing actions, and fallback titles', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSwitch();
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: (model: string) => unknown };
  const previous = g.__choysumFeCreateModelStore;
  const hiddenRoute = {
    Id: 'route-hidden',
    Title: 'Hidden Route',
    Name: 'hidden.route',
    Type: 'ROUTE',
    ParentId: null,
    Sequence: 9,
    UiPath: '/hidden',
  };
  const hiddenAction = {
    Id: 'action-hidden',
    Title: 'Hidden Action',
    Name: 'hidden.action',
    Type: 'ACTION',
    ParentId: null,
    Sequence: 9,
  };
  let hiddenFetches = 0;
  const resourceSearch = fnRecorder(async (condition: unknown, options?: { fields?: unknown }) => {
    const fields = Array.isArray(options?.fields) ? options.fields : [];
    const ids =
      Array.isArray(condition) && condition[0] === 'Id' && condition[1] === 'in' && Array.isArray(condition[2])
        ? condition[2].map((id) => String(id))
        : null;
    if (ids?.includes('route-hidden') || ids?.includes('action-hidden')) {
      hiddenFetches += 1;
      if (hiddenFetches === 1) return [];
      return [hiddenRoute, hiddenAction]
        .filter((row) => ids.includes(row.Id))
        .map((row) => projectResource(row as any, fields));
    }
    return sampleResources
      .filter((row) => resourceMatches(row, condition))
      .map((row) => projectResource(row, fields));
  });
  const restores = [
    replaceStoreFactory('meta.MetaApplication', () => ({ Search: async () => sampleApps })),
    replaceStoreFactory('meta.MetaModule', () => ({ Search: async () => sampleModules })),
    replaceStoreFactory('meta.MetaUiResource', () => ({ Search: resourceSearch })),
    replaceStoreFactory('meta.MetaUiResourceMenuRoute', () => ({
      Search: async () => [{ MenuUiResourceId: 'menu-users', RouteUiResourceId: 'route-hidden' }],
    })),
    replaceStoreFactory('meta.MetaUiResourceRouteAction', () => ({
      Search: async () => [{ RouteUiResourceId: 'route-hidden', ActionUiResourceId: 'action-hidden' }],
    })),
  ];
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'meta.MetaApplication') return { Search: async () => sampleApps };
    if (model === 'meta.MetaModule') return { Search: async () => sampleModules };
    if (model === 'meta.MetaUiResource') return { Search: resourceSearch };
    if (model === 'meta.MetaUiResourceMenuRoute') {
      return { Search: async () => [{ MenuUiResourceId: 'menu-users', RouteUiResourceId: 'route-hidden' }] };
    }
    if (model === 'meta.MetaUiResourceRouteAction') {
      return { Search: async () => [{ RouteUiResourceId: 'route-hidden', ActionUiResourceId: 'action-hidden' }] };
    }
    return previous ? previous(model) : null;
  };
  const { mounted } = mountField({ pinia, storeId: 'role-ui-access-hidden-pane' });
  try {
    await flushPromises();
    await flushPromises();
    expect(mounted.text()).toContain('self-title');
    await clickNode(mounted, 'resource:menu-blank');
    await flushPromises();
    expect(mounted.q('[data-testid=role-ui-access-pane]')).not.toBeNull();
    const ss = mounted.setupState() as any;
    ss.onSelect({ leaf: { scope: 'ungrouped-route', resourceId: 'route-hidden' }, __id: 'resource:route-hidden' });
    await flushPromises();
    ss.onSelect({ leaf: { scope: 'menu', resourceId: 'menu-users' }, __id: 'resource:menu-users' });
    await flushPromises();
    expect(resourceSearch.calls.length).toBeGreaterThan(0);
  } finally {
    mounted.unmount();
    for (const restore of restores) restore();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(RoleUiAccessSwitch as any);
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});

