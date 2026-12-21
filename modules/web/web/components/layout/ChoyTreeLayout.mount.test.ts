// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyTreeLayout from './ChoyTreeLayout.vue';

describe('ChoyTreeLayout mount', () => {
  test('renders nav and default slots', async () => {
    const mounted = mountApp(
      {
        setup() {
          return () =>
            h(
              ChoyTreeLayout as any,
              {},
              {
                nav: () => h('div', { 'data-testid': 'tree-nav' }, 'Categories'),
                default: () => h('div', { 'data-testid': 'tree-main' }, 'Records'),
              },
            );
        },
      } as any,
    );
    await flushPromises();
    expect(mounted.q('[data-testid=choy-tree-layout]')).not.toBeNull();
    expect(String(mounted.q('[data-testid=choy-tree-layout]')?.className || '')).toContain('flex-col');
    expect(mounted.q('[data-testid=tree-nav]')).not.toBeNull();
    expect(mounted.q('[data-testid=tree-main]')).not.toBeNull();
    mounted.unmount();
  });

  test('starts in auto mode and sizes the nav from visible tree rows', async () => {
    const mounted = mountApp(
      {
        setup() {
          return () =>
            h(
              ChoyTreeLayout as any,
              { storageKey: 'tree-layout-auto' },
              {
                nav: () =>
                  h('div', { class: 'choy-tree' }, [
                    h('div', { class: 'choy-tree__row', style: { paddingInlineStart: '0px' } }, [
                      h('div', { class: 'choy-tree__label' }, 'All categories'),
                    ]),
                    h('div', { class: 'choy-tree__row', style: { paddingInlineStart: '16px' } }, [
                      h('div', { class: 'choy-tree__label' }, 'Enabled branch'),
                    ]),
                  ]),
                default: () => h('div', { 'data-testid': 'tree-main' }, 'Records'),
              },
            );
        },
      } as any,
    );
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const root = mounted.q('[data-testid=choy-tree-layout]') as HTMLElement | null;
    expect(root?.getAttribute('data-nav-mode')).toBe('auto');
    expect(root?.getAttribute('data-auto-width-source')).toBe('visible');
    const width = Number(root?.getAttribute('data-nav-width'));
    expect(width).toBeGreaterThanOrEqual(192);
    expect(width).toBeLessThanOrEqual(384);
    mounted.unmount();
  });

  test('tree auto-width source sizes from the full catalog nodes', async () => {
    const mounted = mountApp(
      {
        setup() {
          return () =>
            h(
              ChoyTreeLayout as any,
              {
                storageKey: 'tree-layout-full',
                autoWidthSource: 'tree',
                treeWidthNodes: [
                  {
                    label: 'Data Rules',
                    children: [
                      { label: 'Record Rules (Global)', count: 1 },
                      {
                        label: 'audit',
                        children: [{ label: 'PropertyDefinition', count: 3 }],
                      },
                    ],
                  },
                ],
              },
              {
                nav: () => h('div', { class: 'choy-tree' }, [
                  h('div', { class: 'choy-tree__row' }, [
                    h('div', { class: 'choy-tree__label' }, 'Data Rules'),
                  ]),
                ]),
                default: () => h('div', { 'data-testid': 'tree-main' }, 'Records'),
              },
            );
        },
      } as any,
    );
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const root = mounted.q('[data-testid=choy-tree-layout]') as HTMLElement | null;
    expect(root?.getAttribute('data-auto-width-source')).toBe('tree');
    expect(root?.getAttribute('data-nav-mode')).toBe('auto');
    const width = Number(root?.getAttribute('data-nav-width'));
    expect(width).toBeGreaterThanOrEqual(192);
    expect(width).toBeLessThanOrEqual(384);
    mounted.unmount();
  });
});
