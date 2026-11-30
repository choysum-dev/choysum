// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, onMounted } from 'vue';
import * as VueRouter from 'vue-router';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyPage from './ChoyPage.vue';
import {
  useHostPageTitleInView,
  usePageContext,
} from '@/web/web/composables/usePageContext';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const fakeStore = {
  modelName: 'auth.User',
  meta: { fields: {} },
} as any;

function mountWithRouter(Host: any, route?: Record<string, unknown>) {
  const { router } = createFeStubRouter({
    route: {
      name: 'page',
      path: '/',
      fullPath: '/',
      params: {},
      query: {},
      meta: {},
      ...(route || {}),
    },
  });
  return mountApp(Host, { plugins: [router] });
}

describe('ChoyPage title hosting', () => {
  test('hosted title hides the page title-actions / IO band (IO lives in view chrome)', async () => {
    const Claimer = defineComponent({
      setup() {
        const ctx = usePageContext();
        onMounted(() => {
          ctx?.claimPageTitle();
        });
        return () => h('div', { 'data-test': 'claimer' });
      },
    });

    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyPage as any,
            {
              store: fakeStore,
              title: 'Sessions',
              actionImport: true,
              actionExport: true,
              padding: true,
            },
            {
              default: () => h(Claimer),
            },
          );
      },
    });

    const wrapper = mountWithRouter(Host);
    await flushPromises();
    expect(wrapper.q('[data-slot=page-title]')).toBeNull();
    expect(wrapper.q('[data-testid=page-io-menu-trigger]')).toBeNull();
    expect(wrapper.q('.choy-page__title-actions')).toBeNull();
    expect(wrapper.text()).not.toContain('Import');
    const root = wrapper.q('[data-anchor="choy.page"]') as HTMLElement | null;
    expect(root?.className || '').toContain('choy-inset-pad-no-top');
    wrapper.unmount();
  });

  test('opt-in padding: unhosted title keeps page title band, IO menu, and full pad', async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyPage as any, {
            store: fakeStore,
            title: 'Company list',
            actionImport: true,
            actionExport: false,
            padding: true,
            width: 'medium',
          });
      },
    });
    const wrapper = mountWithRouter(Host);
    await flushPromises();
    expect(wrapper.q('[data-slot=page-title]')?.textContent?.trim()).toBe('Company list');
    expect(wrapper.q('[data-testid=page-io-menu-trigger]')).not.toBeNull();
    const root = wrapper.q('[data-anchor="choy.page"]') as HTMLElement | null;
    expect(root?.className || '').toContain('choy-inset-pad');
    expect(root?.className || '').not.toContain('choy-inset-pad-no-top');
    expect(root?.className || '').toContain('max-w-4xl');

    const writeText = fnRecorder(async () => undefined);
    const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
    const prevNav = g.navigator;
    g.navigator = { clipboard: { writeText } };
    try {
      (wrapper.q('[data-slot=page-title]') as HTMLElement).click();
      await flushPromises();
      expect(writeText.calls.length).toBe(1);
      expect(writeText.calls[0]?.[0]).toBe('Company list');
    } finally {
      g.navigator = prevNav;
    }
    wrapper.unmount();
  });

  test('useHostPageTitleInView reads titleActionsIo from the page context', async () => {
    let hostedIo: { actionImport?: boolean; actionExport?: boolean } | null | undefined;
    const HostChild = defineComponent({
      setup() {
        const host = useHostPageTitleInView(true);
        hostedIo = host.pageTitleActionsIo.value ?? null;
        return () => h('div', { 'data-test': 'host-child' });
      },
    });
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyPage as any,
            {
              store: fakeStore,
              title: 'Tokens',
              actionImport: true,
              actionExport: true,
              actionImportUploadHint: 'csv',
              width: 'narrow',
            },
            { default: () => h(HostChild) },
          );
      },
    });
    const wrapper = mountWithRouter(Host);
    await flushPromises();
    expect(hostedIo?.actionImport).toBe(true);
    expect(hostedIo?.actionExport).toBe(true);
    expect(wrapper.q('[data-slot=page-title]')).toBeNull();
    wrapper.unmount();
  });

  test('workspace pages without title prop inherit route meta pageTitle', async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyPage as any, {
            store: fakeStore,
            padding: true,
          });
      },
    });
    const wrapper = mountWithRouter(Host, {
      name: 'CompanyDetail',
      path: '/base/companies/1',
      fullPath: '/base/companies/1',
      params: { id: '1' },
      meta: { pageTitle: 'Company Details' },
    });
    await flushPromises();
    expect(wrapper.q('[data-slot=page-title]')?.textContent?.trim()).toBe('Company Details');
    wrapper.unmount();
  });

  test('width variants apply max-width utility classes', async () => {
    for (const [width, cls] of [
      ['wide', 'max-w-6xl'],
      ['full', 'max-w-none'],
    ] as const) {
      const Host = defineComponent({
        setup() {
          return () =>
            h(ChoyPage as any, {
              store: fakeStore,
              title: 'W',
              width,
              padding: false,
            });
        },
      });
      const wrapper = mountWithRouter(Host);
      await flushPromises();
      const root = wrapper.q('[data-anchor="choy.page"]') as HTMLElement | null;
      expect(root?.className || '').toContain(cls);
      wrapper.unmount();
    }
  });
});
