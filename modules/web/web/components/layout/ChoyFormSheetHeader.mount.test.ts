// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyFormSheetHeader from './ChoyFormSheetHeader.vue';

describe('ChoyFormSheetHeader mount', () => {
  test('renders title and stats slots', async () => {
    const mounted = mountApp(ChoyFormSheetHeader as any, {
      slots: {
        title: () => h('div', { 'data-testid': 'title-slot' }, 'Role Name'),
        stats: () => h('div', { 'data-testid': 'stats-slot' }, 'Stats'),
      },
    });
    await flushPromises();

    const root = mounted.q('[data-testid=choy-form-sheet-header]') as HTMLElement | null;
    expect(root).not.toBeNull();
    expect(root?.className || '').toContain('mb-2');
    expect(mounted.q('[data-testid=choy-form-sheet-title]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).not.toBeNull();
    expect(mounted.q('[data-testid=title-slot]')).not.toBeNull();
    expect(mounted.q('[data-testid=stats-slot]')).not.toBeNull();
    expect(mounted.text()).toContain('Role Name');
    expect(mounted.text()).toContain('Stats');

    mounted.unmount();
  });

  test('omits title pane when title slot is absent', async () => {
    const mounted = mountApp(ChoyFormSheetHeader as any, {
      slots: {
        stats: () => h('div', { 'data-testid': 'stats-only' }, 'Only stats'),
      },
    });
    await flushPromises();

    expect(mounted.q('[data-testid=choy-form-sheet-title]')).toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).not.toBeNull();
    expect(mounted.q('[data-testid=stats-only]')).not.toBeNull();

    mounted.unmount();
  });

  test('omits stats pane when stats slot is absent', async () => {
    const mounted = mountApp(ChoyFormSheetHeader as any, {
      slots: {
        title: () => h('div', { 'data-testid': 'title-only' }, 'Only title'),
      },
    });
    await flushPromises();

    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-title]')).not.toBeNull();
    expect(mounted.q('[data-testid=title-only]')).not.toBeNull();

    mounted.unmount();
  });

  test('emphasizeTitle defaults true and can be disabled', async () => {
    const hero = mountApp(ChoyFormSheetHeader as any, {
      slots: {
        title: () => h('div', { 'data-testid': 'hero-title' }, 'Hero'),
      },
    });
    await flushPromises();
    expect(hero.q('[data-testid=choy-form-sheet-title]')?.getAttribute('data-emphasize')).toBe(
      'true',
    );
    hero.unmount();

    const plain = mountApp(ChoyFormSheetHeader as any, {
      props: { emphasizeTitle: false },
      slots: {
        title: () => h('div', { 'data-testid': 'plain-title' }, 'Plain'),
      },
    });
    await flushPromises();
    expect(plain.q('[data-testid=choy-form-sheet-title]')?.getAttribute('data-emphasize')).toBe(
      'false',
    );
    plain.unmount();
  });
});
