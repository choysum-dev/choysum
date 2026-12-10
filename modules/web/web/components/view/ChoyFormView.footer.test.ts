// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';
import ChoyFormView from './ChoyFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

describe('ChoyFormView #footer', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  test('places #footer content in view-footer outside form-sheet', async () => {
    const { router } = createFeStubRouter({
      route: { name: 'login', path: '/web/login', fullPath: '/web/login', params: {}, query: {}, meta: {} },
    });
    const store = createUiModelStore({
      fields: [{ name: 'Username', label: 'Username', type: 'varchar' }],
      initialValues: { Username: 'admin' },
    });
    const mounted = mountApp(ChoyFormView as any, {
      props: {
        store,
        viewMode: 'display',
        resolveRecordIdFromRoute: false,
        showMessages: false,
        showHeader: false,
        showActions: false,
        recordId: 'rec-1',
      },
      plugins: [createPinia(), router],
      slots: {
        default: () => h('div', { 'data-testid': 'form-fields' }, 'fields'),
        footer: () =>
          h('div', { 'data-anchor': 'choy.comments', 'data-testid': 'form-comments' }, 'comments'),
      },
    });
    await flushPromises();

    const footer = mounted.q('[data-slot="view-footer"]') as HTMLElement | null;
    expect(footer).not.toBeNull();
    expect(footer!.className).toContain('mx-[var(--choy-view-sheet-gutter)]');
    const chatter = mounted.q('[data-testid="form-comments"]') as HTMLElement | null;
    expect(chatter).not.toBeNull();
    expect(chatter!.parentElement).toBe(footer);

    const sheet = mounted.q('[data-testid="form-sheet"]') as HTMLElement | null;
    expect(sheet).not.toBeNull();
    expect(sheet!.querySelector('[data-testid="form-comments"]')).toBeNull();
    expect(mounted.q('[data-testid="form-fields"]')).not.toBeNull();
    expect(sheet!.querySelector('[data-testid="form-fields"]')).not.toBeNull();

    const scroll = mounted.q('[data-slot="view-scroll"]') as HTMLElement | null;
    expect(scroll).not.toBeNull();
    expect(footer!.parentElement).toBe(scroll);
    expect(mounted.q('[data-slot="view-body"]')!.parentElement).toBe(scroll);

    mounted.unmount();
  });

  test('does not render a header Activity jump when #footer is present', async () => {
    const { router } = createFeStubRouter({
      route: { name: 'login', path: '/web/login', fullPath: '/web/login', params: {}, query: {}, meta: {} },
    });
    const store = createUiModelStore({
      fields: [{ name: 'Username', label: 'Username', type: 'varchar' }],
      initialValues: { Username: 'admin' },
    });
    const mounted = mountApp(ChoyFormView as any, {
      props: {
        store,
        viewMode: 'display',
        resolveRecordIdFromRoute: false,
        showMessages: false,
        showHeader: true,
        showActions: false,
        recordId: 'rec-1',
      },
      plugins: [createPinia(), router],
      slots: {
        default: () => h('div', { 'data-testid': 'form-fields' }, 'fields'),
        footer: () =>
          h('div', { 'data-anchor': 'choy.comments', 'data-testid': 'form-comments' }, 'comments'),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-testid="form-jump-activity"]')).toBeNull();
    expect(mounted.q('[data-testid="form-comments"]')).not.toBeNull();
    mounted.unmount();
  });
});
