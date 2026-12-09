// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, type App } from 'vue';
import * as VueRouter from 'vue-router';

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyPage from '@/web/web/components/layout/ChoyPage.vue';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';
import {
  clearFieldsByStore,
  exportFieldSelection,
  exportPrimaryFieldSelection,
} from '@/web/web/query/utils/registry/field';
import ChoyFormView from './ChoyFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter as (overrides?: object) => {
  router: {
    push: (to: unknown) => Promise<unknown>;
    currentRoute: { value: { path: string; params?: Record<string, string> } };
  };
};

const NoopLoading = {
  install(app: App) {
    app.directive('loading', {
      mounted() {},
      updated() {},
      unmounted() {},
    });
  },
};

function titledStore() {
  return createUiModelStore({
    fields: [
      { name: 'DisplayName', label: 'Display Name', type: 'varchar' },
      { name: 'Name', label: 'Name', type: 'varchar' },
    ],
    initialValues: { Id: 'r1', DisplayName: 'From Draft', Name: 'Alt' },
  });
}

describe('ChoyFormView titleProp', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  function mountSettings(props: Record<string, unknown> = {}, opts?: { reactiveProps?: boolean }) {
    const store = titledStore();
    const { router } = createFeStubRouter({
      route: { path: '/settings/demo', params: {}, query: {}, meta: { pageTitle: 'Route Title' } },
    });
    const mounted = mountApp(ChoyFormView as any, {
      props: {
        store,
        presentation: 'settings',
        draft: { DisplayName: 'From Draft', Name: 'Alt' },
        titleProp: 'DisplayName',
        showHeader: true,
        showActions: false,
        showMessages: false,
        resolveRecordIdFromRoute: false,
        embedded: true,
        ...props,
      },
      reactiveProps: opts?.reactiveProps,
      plugins: [createPinia(), router as any, NoopLoading],
      stubs: { Breadcrumb: true },
    });
    return { mounted, store };
  }

  test('registers titleProp as companion Browse path and unregisters on unmount', async () => {
    const { mounted, store } = mountSettings();
    await flushPromises();
    const storeId = store.storeId;
    expect(exportFieldSelection(storeId)).toContain('DisplayName');
    // Companion: not an export primary column by default registration order.
    expect(exportPrimaryFieldSelection(storeId)).not.toContain('DisplayName');

    mounted.unmount();
    expect(exportFieldSelection(storeId)).not.toContain('DisplayName');
    clearFieldsByStore(storeId);
  });

  test('chrome title prefers titleProp draft value over route meta', async () => {
    const { mounted } = mountSettings();
    await flushPromises();
    const title = mounted.q('[data-slot=page-title]');
    expect(title?.textContent?.trim()).toBe('From Draft');
    mounted.unmount();
  });

  test('settings.pageTitle overrides titleProp', async () => {
    const { mounted } = mountSettings({
      settings: { pageTitle: 'Explicit Override' },
    });
    await flushPromises();
    const title = mounted.q('[data-slot=page-title]');
    expect(title?.textContent?.trim()).toBe('Explicit Override');
    mounted.unmount();
  });

  test('pageTitle prop overrides settings.pageTitle and titleProp', async () => {
    const { mounted } = mountSettings({
      pageTitle: 'First-class Title',
      settings: { pageTitle: 'Settings Bag' },
      titleProp: 'DisplayName',
    });
    await flushPromises();
    const title = mounted.q('[data-slot=page-title]');
    expect(title?.textContent?.trim()).toBe('First-class Title');
    mounted.unmount();
  });

  test('embedded / settings presentation does not require breadcrumb tip sync', async () => {
    // Regression: titleProp watch must not throw when breadcrumb Pinia is unused.
    const { mounted } = mountSettings({ titleProp: 'DisplayName' });
    await flushPromises();
    expect(mounted.q('[data-slot=page-title]')?.textContent?.trim()).toBe('From Draft');
    mounted.unmount();
  });

  test('titleProp watch re-registers companion path and skips no-op trim twins', async () => {
    const { mounted, store } = mountSettings({}, { reactiveProps: true });
    await flushPromises();
    const storeId = store.storeId;
    expect(exportFieldSelection(storeId)).toContain('DisplayName');

    mounted.props.titleProp = 'Name';
    await flushPromises();
    expect(exportFieldSelection(storeId)).toContain('Name');
    expect(exportFieldSelection(storeId)).not.toContain('DisplayName');
    expect(mounted.q('[data-slot=page-title]')?.textContent?.trim()).toBe('Alt');

    // Same trimmed key must early-return without unregistering the live companion.
    mounted.props.titleProp = 'Name ';
    await flushPromises();
    expect(exportFieldSelection(storeId)).toContain('Name');

    mounted.unmount();
    clearFieldsByStore(storeId);
  });

  test('chrome title uses hosted route title when titleProp value is id-only', async () => {
    const store = titledStore();
    const { router } = createFeStubRouter({
      route: {
        name: 'RecordDetail',
        path: '/records/r1',
        fullPath: '/records/r1',
        params: { id: 'r1' },
        query: {},
        meta: { pageTitle: 'Record Event' },
      },
    });
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyPage as any,
            { store },
            {
              default: () =>
                h(ChoyFormView as any, {
                  store,
                  presentation: 'settings',
                  draft: { Id: 'r1', DisplayName: 'r1', Name: 'Alt' },
                  titleProp: 'DisplayName',
                  recordId: 'r1',
                  resolveRecordIdFromRoute: false,
                  showHeader: true,
                  showActions: false,
                  showMessages: false,
                  embedded: true,
                }),
            }
          );
      },
    });
    const mounted = mountApp(Host, {
      plugins: [createPinia(), router as any, NoopLoading],
      stubs: { Breadcrumb: true },
    });
    await flushPromises();
    // DisplayName === recordId → hosted route title, not the raw id.
    expect(mounted.q('[data-slot=page-title]')?.textContent?.trim()).toBe('Record Event');
    mounted.unmount();
    clearFieldsByStore(store.storeId);
  });

  test('chrome title keeps explicit pageTitle even when equal to recordId', async () => {
    const store = titledStore();
    const { router } = createFeStubRouter({
      route: {
        name: 'RecordDetail',
        path: '/records/r1',
        fullPath: '/records/r1',
        params: { id: 'r1' },
        query: {},
        meta: { pageTitle: 'Record Event' },
      },
    });
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyPage as any,
            { store },
            {
              default: () =>
                h(ChoyFormView as any, {
                  store,
                  presentation: 'settings',
                  draft: { Id: 'r1', DisplayName: 'r1', Name: 'Alt' },
                  pageTitle: 'r1',
                  titleProp: 'DisplayName',
                  recordId: 'r1',
                  resolveRecordIdFromRoute: false,
                  showHeader: true,
                  showActions: false,
                  showMessages: false,
                  embedded: true,
                }),
            }
          );
      },
    });
    const mounted = mountApp(Host, {
      plugins: [createPinia(), router as any, NoopLoading],
      stubs: { Breadcrumb: true },
    });
    await flushPromises();
    expect(mounted.q('[data-slot=page-title]')?.textContent?.trim()).toBe('r1');
    mounted.unmount();
    clearFieldsByStore(store.storeId);
  });

  test('tip sync uses explicit pageTitle immediately on non-embedded mounts', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const crumbs = useBreadcrumbStore();
    crumbs.clearBreadcrumb();
    crumbs.resetBreadcrumb('demo', 'List', '/demo/items');

    const store = titledStore();
    const { router } = createFeStubRouter({
      route: {
        path: '/demo/items/r1',
        params: { id: 'r1' },
        query: {},
        meta: { pageKind: 'record', pageTitle: 'Route Title' },
      },
    });
    const mounted = mountApp(ChoyFormView as any, {
      props: {
        store,
        pageTitle: 'Custom Tip',
        viewMode: 'display',
        embedded: false,
        showHeader: true,
        showActions: false,
        showMessages: false,
        resolveRecordIdFromRoute: false,
        recordId: 'r1',
      },
      plugins: [pinia, router as any, NoopLoading],
      stubs: { Breadcrumb: true },
    });
    await flushPromises();
    const tip = crumbs.breadcrumbStack[crumbs.breadcrumbStack.length - 1];
    expect(tip?.kind).toBe('page');
    expect(tip?.title).toBe('Custom Tip');
    expect(tip?.path).toBe('/demo/items/r1');
    mounted.unmount();
    clearFieldsByStore(store.storeId);
  });

  test('titleProp prefers localStore then controller draft outside settings', async () => {
    const local = createUiModelStore({
      fields: [
        { name: 'DisplayName', label: 'Display Name', type: 'varchar' },
        { name: 'Name', label: 'Name', type: 'varchar' },
      ],
      initialValues: { DisplayName: 'Local Label', Name: 'Local Name' },
    });
    const { mounted: localMounted } = mountSettings({
      localStore: local,
      draft: { DisplayName: 'Draft Label' },
    });
    await flushPromises();
    expect(localMounted.q('[data-slot=page-title]')?.textContent?.trim()).toBe('Local Label');
    localMounted.unmount();

    const store = titledStore();
    const { router } = createFeStubRouter({
      route: { path: '/records/r1', params: { id: 'r1' }, query: {}, meta: {} },
    });
    const mounted = mountApp(ChoyFormView as any, {
      props: {
        store,
        titleProp: 'DisplayName',
        viewMode: 'create',
        embedded: true,
        showHeader: true,
        showActions: false,
        showMessages: false,
        resolveRecordIdFromRoute: false,
        initialValues: { Id: 'r1', DisplayName: 'Controller Draft', Name: 'Alt' },
      },
      plugins: [createPinia(), router as any, NoopLoading],
      stubs: { Breadcrumb: true },
    });
    await flushPromises();
    expect(mounted.q('[data-slot=page-title]')?.textContent?.trim()).toBe('Controller Draft');
    mounted.unmount();
    clearFieldsByStore(store.storeId);
  });
});
