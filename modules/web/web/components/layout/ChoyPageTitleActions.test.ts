// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyPageIoMenu from './ChoyPageIoMenu.vue';
import ChoyPageTitleActions from './ChoyPageTitleActions.vue';

describe('ChoyPageTitleActions', () => {
  beforeEach(() => {
    stubSfc(ChoyPageIoMenu as any, {
      name: 'ChoyPageIoMenu',
      setup(_: any, { slots }: any) {
        return () =>
          h('div', { 'data-testid': 'title-io-menu' }, [
            // Default ⋮ trigger path (no custom #trigger from TitleActions).
            h(
              'button',
              { type: 'button', 'data-testid': 'page-io-menu-trigger', 'aria-label': 'More' },
              '⋮',
            ),
            slots.default?.(),
          ]);
      },
    });
  });

  afterEach(() => {
    restoreSfc(ChoyPageIoMenu as any);
  });

  test('renders nothing without io menu or slots', async () => {
    const mounted = mountApp(ChoyPageTitleActions as any, {
      props: {
        hasIoMenu: false,
        actionImport: false,
        actionExport: false,
      },
    });
    await flushPromises();
    expect(mounted.q('.choy-page__title-actions')).toBeNull();
    mounted.unmount();
  });

  test('hosts io menu for overflow and keeps default actions beside it', async () => {
    const mounted = mountApp(ChoyPageTitleActions as any, {
      props: {
        hasIoMenu: true,
        actionImport: true,
        actionExport: false,
      },
      slots: {
        'title-menu': () => h('button', { 'data-testid': 'overflow-item' }, 'More'),
        default: () => h('button', { 'data-testid': 'inline-action' }, 'New'),
      },
    });
    await flushPromises();
    expect(mounted.q('.choy-page__title-actions')).not.toBeNull();
    const ioMenu = mounted.q('[data-testid=title-io-menu]') as HTMLElement | null;
    expect(ioMenu).not.toBeNull();
    expect(ioMenu!.querySelector('[data-testid=overflow-item]')).not.toBeNull();
    const inline = mounted.q('[data-testid=inline-action]') as HTMLElement | null;
    expect(inline?.textContent).toBe('New');
    // Default slot stays beside the IO menu, not inside its overflow slot.
    expect(inline?.parentElement === ioMenu).toBe(false);
    expect(inline?.parentElement?.className || '').toContain('choy-page__title-actions');
    mounted.unmount();
  });

  test('menuTitle renders plain title beside a separate ⋮ menu trigger', async () => {
    const mounted = mountApp(ChoyPageTitleActions as any, {
      props: {
        hasIoMenu: false,
        actionImport: false,
        actionExport: false,
        menuTitle: 'Country list',
        menuTitleClass: 'text-base font-semibold',
      },
      slots: {
        'title-menu': () => h('button', { 'data-testid': 'overflow-item' }, 'Refresh'),
      },
    });
    await flushPromises();
    const title = mounted.q('[data-slot=page-title]') as HTMLElement | null;
    expect(title?.textContent).toBe('Country list');
    expect(title?.className || '').toContain('text-base');
    // Title is not the menu trigger.
    expect(title?.closest('[data-testid=page-io-menu-trigger]')).toBeNull();
    const trigger = mounted.q('[data-testid=page-io-menu-trigger]') as HTMLElement | null;
    expect(trigger).not.toBeNull();
    expect(mounted.q('[data-testid=overflow-item]')?.textContent).toBe('Refresh');

    const writeText = fnRecorder(async () => undefined);
    const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
    const prevNav = g.navigator;
    g.navigator = { clipboard: { writeText } };
    try {
      title!.click();
      await flushPromises();
      expect(writeText.calls.length).toBe(1);
      expect(writeText.calls[0]?.[0]).toBe('Country list');
    } finally {
      g.navigator = prevNav;
    }
    mounted.unmount();
  });
});
