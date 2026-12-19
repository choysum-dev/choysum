// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { useConnectivityStore } from '../../stores/connectivityStore';
import ChoyViewBase from './ChoyViewBase.vue';

describe('ChoyViewBase', () => {
  test('assembles container, thirds action bar, title, and busy body', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: {
        showActions: true,
        pageTitle: 'Partners',
        pageTitleId: 'title-1',
        chromeAnchor: 'choy.test.view-chrome',
        'data-anchor': 'choy.test-view',
        busy: false,
        hasFrame: true,
        hasSettled: true,
      },
      slots: {
        'primary-actions': () => h('button', { 'data-testid': 'primary-new' }, 'New'),
        'secondary-actions': () => h('button', { 'data-testid': 'secondary' }, 'More'),
        center: () => h('div', { 'data-testid': 'center' }, 'Search'),
        'trailing': () => h('div', { 'data-testid': 'right' }, 'Right'),
        default: () => h('div', { 'data-testid': 'body' }, 'Body'),
      },
    });
    await flushPromises();

    const root = mounted.q('[data-slot=view-container]') as HTMLElement | null;
    expect(root).not.toBeNull();
    expect(root?.getAttribute('data-anchor')).toBe('choy.test-view');
    expect(root?.className || '').toContain('gap-5');

    expect(mounted.q('[data-anchor="choy.test.view-chrome"]')).not.toBeNull();
    expect(mounted.q('[data-slot=view-action-bar]')?.getAttribute('data-layout')).toBe('thirds');
    expect(mounted.q('[data-slot=page-title]')?.textContent).toBe('Partners');
    expect(mounted.q('[data-slot=page-title]')?.id).toBe('title-1');
    expect(mounted.q('[data-testid=primary-new]')?.textContent).toBe('New');
    expect(mounted.q('[data-testid=secondary]')?.textContent).toBe('More');
    expect(mounted.q('[data-testid=center]')?.textContent).toBe('Search');
    expect(mounted.q('[data-testid=right]')?.textContent).toBe('Right');
    expect(mounted.q('[data-testid=body]')?.textContent).toBe('Body');
    expect(mounted.q('[data-slot=view-body-host]')).not.toBeNull();

    const writeText = fnRecorder(async () => undefined);
    const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
    const prevNav = g.navigator;
    g.navigator = { clipboard: { writeText } };
    try {
      (mounted.q('[data-slot=page-title]') as HTMLElement).click();
      await flushPromises();
      expect(writeText.calls.length).toBe(1);
      expect(writeText.calls[0]?.[0]).toBe('Partners');
    } finally {
      g.navigator = prevNav;
    }

    // Identity before actions: title precedes primary / secondary in the leading column.
    const leading = mounted.q('[data-slot=view-action-bar-leading]') as HTMLElement | null;
    expect(leading).not.toBeNull();
    expect(mounted.q('[data-slot=view-action-bar-identity]')).not.toBeNull();
    expect(mounted.q('[data-slot=view-action-bar-actions]')).not.toBeNull();
    const text = (leading!.textContent || '').replace(/\s+/g, ' ');
    const titleIdx = text.indexOf('Partners');
    const newIdx = text.indexOf('New');
    const moreIdx = text.indexOf('More');
    expect(titleIdx).toBeGreaterThanOrEqual(0);
    expect(newIdx).toBeGreaterThan(titleIdx);
    expect(moreIdx).toBeGreaterThan(newIdx);
    mounted.unmount();
  });

  test('omits header when showHeader is false', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: { showHeader: false, pageTitle: 'Hidden' },
      slots: {
        'primary-actions': () => h('button', { 'data-testid': 'primary' }, 'New'),
        default: () => h('div', { 'data-testid': 'body' }, 'Body'),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-slot=view-header]')).toBeNull();
    expect(mounted.q('[data-testid=primary]')).toBeNull();
    expect(mounted.q('[data-testid=body]')?.textContent).toBe('Body');
    mounted.unmount();
  });

  test('renders header-extra inside view-header under action bar (not in body)', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: { showActions: true },
      slots: {
        'primary-actions': () => h('span', 'acts'),
        'header-extra': () => h('div', { 'data-testid': 'extra' }, 'Controls'),
        default: () => h('div', { 'data-testid': 'body' }, 'Body'),
      },
    });
    await flushPromises();
    const header = mounted.q('[data-slot=view-header]') as HTMLElement | null;
    const extra = mounted.q('[data-slot=view-header-extra]') as HTMLElement | null;
    expect(extra?.querySelector('[data-testid=extra]')?.textContent).toBe('Controls');
    expect(header?.querySelector('[data-slot=view-header-extra]')).not.toBeNull();
    expect(header!.className).toContain('gap-2');
    expect(header!.className).toContain('mx-[var(--choy-view-sheet-gutter)]');
    expect(extra!.className.split(/\s+/)).not.toContain('pt-1');
    expect(extra!.className.split(/\s+/)).not.toContain('pb-2');
    expect(mounted.q('[data-slot=view-body]')?.querySelector('[data-slot=view-header-extra]')).toBeNull();
    expect(mounted.q('[data-slot=view-body-host]')).not.toBeNull();
    mounted.unmount();
  });

  test('showHeader=false still renders header-extra in view-header (Chart controls parity)', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: { showHeader: false },
      slots: {
        'header-extra': () => h('div', { 'data-testid': 'extra' }, 'Controls'),
        default: () => h('div', { 'data-testid': 'body' }, 'Body'),
      },
    });
    await flushPromises();
    const header = mounted.q('[data-slot=view-header]') as HTMLElement | null;
    expect(header).not.toBeNull();
    expect(header?.querySelector('[data-testid=extra]')?.textContent).toBe('Controls');
    expect(mounted.q('[data-slot=view-action-bar]')).toBeNull();
    expect(mounted.q('[data-testid=body]')?.textContent).toBe('Body');
    mounted.unmount();
  });

  test('forwards busy host attrs and retry/cancel emits', async () => {
    setActivePinia(createPinia());
    useConnectivityStore().resetForTests();
    const onRetry = fnRecorder(() => {});
    const onCancel = fnRecorder(() => {});
    try {
      const mounted = mountApp(ChoyViewBase as any, {
        props: {
          showHeader: false,
          busy: false,
          error: new Error('boom'),
          hasFrame: true,
          hasSettled: true,
          errorFallbackTitle: 'Failed',
          busyHostClass: 'custom-busy',
          // Conflicting keys must not override typed BusyHost props (attrs spread first).
          busyHostAttrs: {
            'data-anchor': 'choy.form-view',
            'data-region': 'sheet',
            error: null,
            busy: true,
          },
        },
        on: {
          onRetry: () => onRetry(),
          onCancel: () => onCancel(),
        },
        slots: {
          default: () => h('div', { 'data-testid': 'body' }, 'Body'),
        },
      });
      await flushPromises();

      const host = mounted.q('[data-slot=view-body-host]') as HTMLElement | null;
      expect(host?.getAttribute('data-anchor')).toBe('choy.form-view');
      expect(host?.getAttribute('data-region')).toBe('sheet');
      expect(host?.className || '').toContain('custom-busy');
      expect(host?.getAttribute('aria-busy')).not.toBe('true');

      expect(mounted.q('[data-testid=choy-view-surface-error]')).not.toBeNull();
      mounted.click('[data-testid=choy-view-surface-error-retry]');
      await flushPromises();
      expect(onRetry.calls.length).toBe(1);
      mounted.click('[data-testid=choy-view-surface-error-cancel]');
      await flushPromises();
      expect(onCancel.calls.length).toBe(1);
      mounted.unmount();
    } finally {
      useConnectivityStore().resetForTests();
    }
  });

  test('mounts plain page title beside a separate ⋮ overflow trigger when showTitleOverflow', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: {
        showActions: true,
        pageTitle: 'Partners',
        showTitleOverflow: true,
        pageTitleActionsIo: { actionImport: false, actionExport: false },
      },
      slots: {
        'primary-actions': () => h('button', { 'data-testid': 'primary' }, 'New'),
        'title-menu': () => h('div', { 'data-testid': 'overflow-item' }, 'Refresh'),
        default: () => h('div', 'body'),
      },
    });
    await flushPromises();
    expect(mounted.q('.choy-page__title-actions')).not.toBeNull();
    expect(mounted.q('[data-testid=overflow-item]')?.textContent).toBe('Refresh');
    const title = mounted.q('[data-slot=page-title]') as HTMLElement | null;
    expect(title?.textContent).toBe('Partners');
    expect(title?.className || '').toContain('max-w-[10rem]');
    expect(title?.className || '').toContain('text-base');
    expect(title?.className || '').toContain('truncate');
    // Title is identity only; ⋮ is the menu trigger.
    expect(title?.closest('[data-testid=page-io-menu-trigger]')).toBeNull();
    expect(mounted.q('[data-testid=page-io-menu-trigger]')).not.toBeNull();
    mounted.unmount();
  });

  test('skips leading secondary tray when secondary-actions absent', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: { showActions: true, pageTitle: 'T' },
      slots: {
        'primary-actions': () => h('span', 'a'),
        default: () => h('div', 'body'),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-slot=view-action-bar-leading]')).not.toBeNull();
    const actionsOnly = mounted.q('[data-slot=view-action-bar-actions]') as HTMLElement | null;
    expect(actionsOnly?.querySelector('[data-slot=separator]')).toBeNull();
    mounted.unmount();
  });

  test('puts secondary-actions in the leading secondary tray after platform', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: { showActions: true, pageTitle: 'T' },
      slots: {
        'primary-actions': () => h('button', { 'data-testid': 'platform' }, 'Edit'),
        'secondary-actions': () => h('button', { 'data-testid': 'leading-secondary' }, 'Load Demo'),
        default: () => h('div', 'body'),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=platform]')?.textContent).toBe('Edit');
    expect(mounted.q('[data-testid=leading-secondary]')?.textContent).toBe('Load Demo');
    const actions = mounted.q('[data-slot=view-action-bar-actions]') as HTMLElement | null;
    expect(actions?.querySelector('[data-slot=separator]')).not.toBeNull();
    const trays = mounted.qa('[data-testid=choy-action-tray]');
    expect(trays.length).toBe(2);
    mounted.unmount();
  });

  test('renders #nav in view-body under view-header and keeps busy host on the main pane', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: {
        showActions: true,
        pageTitle: 'Records',
        busy: false,
        hasFrame: true,
        hasSettled: true,
      },
      slots: {
        nav: () => h('div', { 'data-testid': 'view-nav' }, 'Categories'),
        default: () => h('div', { 'data-testid': 'body' }, 'Body'),
      },
    });
    await flushPromises();
    const header = mounted.q('[data-slot=view-header]') as HTMLElement | null;
    const body = mounted.q('[data-slot=view-body]') as HTMLElement | null;
    const nav = mounted.q('[data-testid=view-nav]') as HTMLElement | null;
    const host = mounted.q('[data-slot=view-body-host]') as HTMLElement | null;
    expect(header).not.toBeNull();
    expect(body?.querySelector('[data-testid=choy-tree-layout]')).not.toBeNull();
    expect(header?.querySelector('[data-testid=view-nav]')).toBeNull();
    expect(nav?.textContent).toBe('Categories');
    expect(host?.querySelector('[data-testid=view-nav]')).toBeNull();
    expect(host?.querySelector('[data-testid=body]')?.textContent).toBe('Body');
    mounted.unmount();
  });

  test('merges default page-title classes with BEM pageTitleClass', async () => {
    setActivePinia(createPinia());
    const mounted = mountApp(ChoyViewBase as any, {
      props: {
        showActions: true,
        pageTitle: 'Partners',
        pageTitleClass: 'choy-list-view__page-title',
      },
      slots: {
        default: () => h('div', 'body'),
      },
    });
    await flushPromises();
    const title = mounted.q('[data-slot=page-title]') as HTMLElement | null;
    expect(title?.className || '').toContain('choy-list-view__page-title');
    expect(title?.className || '').toContain('max-w-[10rem]');
    expect(title?.className || '').toContain('text-base');
    expect(title?.className || '').toContain('font-semibold');
    // Thirds ActionBar pads center when product view omits #center.
    expect(mounted.q('[data-slot=view-action-bar-center]')).not.toBeNull();
    mounted.unmount();
  });
});
