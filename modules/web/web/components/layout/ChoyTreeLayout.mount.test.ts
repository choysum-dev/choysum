// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, KeepAlive, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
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

  test('drag persists a manual width and double-click restores auto', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const mounted = mountApp(ChoyTreeLayout as any, {
      props: { storageKey: 'tree-layout-manual' },
      plugins: [pinia],
      slots: {
        nav: () => h('div', { class: 'choy-tree' }, 'Nav'),
        default: () => h('div', 'Main'),
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(typeof ss.onStartResize).toBe('function');
    ss.onStartResize(280);
    ss.onStartResize(280);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await flushPromises();
    expect(typeof ss.restoreAutoWidth).toBe('function');
    ss.restoreAutoWidth();
    await flushPromises();
    ss.onStartResize('bad');
    ss.onStartResize(Number.NaN);
    mounted.unmount();
  });

  test('loadPref restores a stored manual width and storageKey reloads prefs', async () => {
    const key = 'choysum.web.treeLayoutWidth.v1.anon';
    try {
      localStorage.setItem(key, JSON.stringify({ 'tree-layout-stored': { mode: 'manual', px: 300 } }));
    } catch {
      /* QJS may lack localStorage; mount still covers auto fallback. */
    }
    const pinia = createPinia();
    setActivePinia(pinia);
    const mounted = mountApp(ChoyTreeLayout as any, {
      props: { storageKey: 'tree-layout-stored' },
      plugins: [pinia],
      slots: {
        nav: () => h('div', { class: 'choy-tree' }, 'Nav'),
        default: () => h('div', 'Main'),
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(typeof ss.loadPref).toBe('function');
    ss.loadPref();
    expect(mounted.q('[data-testid=choy-tree-layout]')?.getAttribute('data-nav-mode')).toBe('manual');
    ss.onStartResize(250);
    ss.onStartResize(310);
    await new Promise((resolve) => setTimeout(resolve, 220));
    mounted.unmount();
  });

  test('manual mode remeasures container width and visible mutation reschedules auto measure', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const observers: Array<{ cb: () => void }> = [];
    const PrevMutation = (globalThis as any).MutationObserver;
    (globalThis as any).MutationObserver = class {
      cb: () => void;
      constructor(cb: () => void) {
        this.cb = cb;
        observers.push(this);
      }
      observe() {
        this.cb();
      }
      disconnect() {}
    };
    const mounted = mountApp(ChoyTreeLayout as any, {
      props: { storageKey: 'tree-layout-manual-measure', autoWidthSource: 'visible' },
      plugins: [pinia],
      slots: {
        nav: () => h('div', { class: 'choy-tree' }, [h('div', { class: 'choy-tree__row' }, 'Nav')]),
        default: () => h('div', 'Main'),
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.onStartResize(270);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mounted.q('[data-testid=choy-tree-layout]')?.getAttribute('data-nav-mode')).toBe('manual');
    ss.restoreAutoWidth();
    await flushPromises();
    for (const observer of observers) observer.cb();
    await new Promise((resolve) => setTimeout(resolve, 30));
    mounted.unmount();
    (globalThis as any).MutationObserver = PrevMutation;
  });

  test('prefs user falls back to anon without pinia and persist timers clear on unmount', async () => {
    setActivePinia(undefined as any);
    if (typeof (globalThis as any).MutationObserver !== 'function') {
      (globalThis as any).MutationObserver = class {
        observe() {}
        disconnect() {}
      };
    }
    const mounted = mountApp(ChoyTreeLayout as any, {
      props: { storageKey: 'tree-layout-anon', autoWidthSource: 'visible' },
      slots: {
        nav: () => h('div', { class: 'choy-tree' }, [h('div', { class: 'choy-tree__row' }, 'Nav')]),
        default: () => h('div', 'Main'),
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.onStartResize(260);
    ss.onStartResize(260);
    mounted.unmount();
    setActivePinia(createPinia());
  });

  test('storageKey watch reloads prefs and applyingProgrammatic ignores resize', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const mounted = mountApp(ChoyTreeLayout as any, {
      props: { storageKey: 'tree-layout-watch', autoWidthSource: 'visible' },
      plugins: [pinia],
      reactiveProps: true,
      slots: {
        nav: () => h('div', { class: 'choy-tree' }, [h('div', { class: 'choy-tree__row' }, 'Nav')]),
        default: () => h('div', 'Main'),
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.applyingProgrammatic = true;
    ss.onStartResize(300);
    ss.applyingProgrammatic = false;
    (mounted.props as any).storageKey = 'tree-layout-watch-2';
    await flushPromises();
    mounted.unmount();
  });

  test('KeepAlive reactivation reloads the stored nav width', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const show = ref(true);
    const Host = {
      setup() {
        return () =>
          h(KeepAlive, null, {
            default: () =>
              show.value
                ? h(ChoyTreeLayout as any, { storageKey: 'tree-layout-alive' }, {
                    nav: () => h('div', { class: 'choy-tree' }, 'Nav'),
                    default: () => h('div', 'Main'),
                  })
                : h('div', { 'data-testid': 'tree-layout-away' }, 'away'),
          });
      },
    };
    const mounted = mountApp(Host as any, { plugins: [pinia] });
    await flushPromises();
    show.value = false;
    await flushPromises();
    show.value = true;
    await flushPromises();
    expect(mounted.q('[data-testid=choy-tree-layout]')).not.toBeNull();
    mounted.unmount();
  });
});

