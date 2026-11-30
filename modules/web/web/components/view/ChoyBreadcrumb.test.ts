// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick } from 'vue';
import * as VueRouter from 'vue-router';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
} from '@/web/web/__tests__/mountApp';
import ChoyBreadcrumb from './ChoyBreadcrumb.vue';
import DropdownMenu from '../vendor/ui/dropdown-menu/DropdownMenu.vue';
import DropdownMenuContent from '../vendor/ui/dropdown-menu/DropdownMenuContent.vue';
import DropdownMenuItem from '../vendor/ui/dropdown-menu/DropdownMenuItem.vue';
import DropdownMenuTrigger from '../vendor/ui/dropdown-menu/DropdownMenuTrigger.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function installDropdownStubs() {
  stubSfc(DropdownMenu as any, {
    name: 'DropdownMenu',
    setup(_: any, { slots }: any) {
      return () => h('div', { 'data-testid': 'breadcrumb-dropdown' }, slots.default?.());
    },
  });
  stubSfc(DropdownMenuTrigger as any, {
    name: 'DropdownMenuTrigger',
    setup(_: any, { slots }: any) {
      return () => h('div', { class: 'dropdown-trigger' }, slots.default?.());
    },
  });
  stubSfc(DropdownMenuContent as any, {
    name: 'DropdownMenuContent',
    inheritAttrs: false,
    setup(_: any, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            class: 'dropdown-content',
            'data-testid': attrs['data-testid'] || 'choy-breadcrumb-ellipsis-menu',
          },
          slots.default?.(),
        );
    },
  });
  stubSfc(DropdownMenuItem as any, {
    name: 'DropdownMenuItem',
    props: {
      disabled: { type: Boolean, default: false },
    },
    inheritAttrs: false,
    emits: ['select'],
    setup(props: any, { slots, emit, attrs }: any) {
      return () =>
        h(
          'button',
          {
            type: 'button',
            disabled: props.disabled || undefined,
            'data-testid': attrs['data-testid'],
            onClick: () => {
              if (props.disabled) return;
              emit('select');
            },
          },
          slots.default?.(),
        );
    },
  });
}

function restoreDropdownStubs() {
  restoreSfc(DropdownMenu as any);
  restoreSfc(DropdownMenuTrigger as any);
  restoreSfc(DropdownMenuContent as any);
  restoreSfc(DropdownMenuItem as any);
}

/** Labels from the visible trail only (excludes the ellipsis dropdown). */
function visibleTrailLabels(root: Element | null): string[] {
  if (!root) return [];
  const labels: string[] = [];
  const list = root.querySelector('[data-slot="breadcrumb-list"]');
  if (!list) return labels;
  for (const item of Array.from(list.querySelectorAll('[data-slot="breadcrumb-item"]'))) {
    if (item.querySelector('[data-testid="choy-breadcrumb-ellipsis-menu"]')) continue;
    if (item.querySelector('[data-testid="choy-breadcrumb-ellipsis"]')) continue;
    const text = (item.textContent || '').trim();
    if (text) labels.push(text);
  }
  return labels;
}

describe('ChoyBreadcrumb', () => {
  test('renders short trails without ellipsis and without underline utility', async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            items: [
              { label: 'App', to: '/app' },
              { label: 'Leaf', to: '/leaf' },
              { label: 'Page' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis]')).toBeNull();
    expect(mounted.text()).toContain('App');
    expect(mounted.text()).toContain('Leaf');
    expect(mounted.text()).toContain('Page');
    const root = mounted.q('[data-anchor=choy.breadcrumb]');
    expect(root?.className || '').not.toContain('text-foreground/70');
    const link = mounted.el.querySelector('a');
    expect(link?.className || '').not.toContain('underline');
    mounted.unmount();
  });

  test('collapses middle items to ellipsis when longer than maxItems', async () => {
    installDropdownStubs();
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 4,
            items: [
              { label: 'A', to: '/a' },
              { label: 'B', to: '/b' },
              { label: 'C', to: '/c' },
              { label: 'D', to: '/d' },
              { label: 'E' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis]')).not.toBeNull();
    const root = mounted.q('[data-anchor=choy.breadcrumb]');
    expect(visibleTrailLabels(root)).toEqual(['A', 'D', 'E']);
    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis-menu]')?.textContent || '').toContain(
      'B',
    );
    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis-menu]')?.textContent || '').toContain(
      'C',
    );
    mounted.unmount();
    restoreDropdownStubs();
  });

  test('respects larger maxItems by keeping a longer trailing tail', async () => {
    installDropdownStubs();
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 6,
            items: [
              { label: 'A', to: '/a' },
              { label: 'B', to: '/b' },
              { label: 'C', to: '/c' },
              { label: 'D', to: '/d' },
              { label: 'E', to: '/e' },
              { label: 'F', to: '/f' },
              { label: 'G' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis]')).not.toBeNull();
    const root = mounted.q('[data-anchor=choy.breadcrumb]');
    expect(visibleTrailLabels(root)).toEqual(['A', 'D', 'E', 'F', 'G']);
    mounted.unmount();
    restoreDropdownStubs();
  });

  test('ellipsis menu activates onSelect for a hidden crumb', async () => {
    installDropdownStubs();
    const picks: string[] = [];
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 4,
            items: [
              { label: 'A', to: '/a' },
              {
                label: 'B',
                onSelect: () => {
                  picks.push('B');
                },
              },
              { label: 'C', to: '/c' },
              { label: 'D', to: '/d' },
              { label: 'E' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    const hiddenB = mounted.q('[data-testid=choy-breadcrumb-hidden-0]') as HTMLButtonElement | null;
    expect(hiddenB).not.toBeNull();
    hiddenB!.click();
    await flushPromises();
    expect(picks).toEqual(['B']);
    mounted.unmount();
    restoreDropdownStubs();
  });

  test('ellipsis menu pushes router for a hidden crumb with to', async () => {
    installDropdownStubs();
    const { router } = createFeStubRouter({
      route: { path: '/e', fullPath: '/e', meta: {} },
    });
    const pushes: unknown[] = [];
    const originalPush = router.push?.bind(router);
    router.push = (to: unknown) => {
      pushes.push(to);
      return originalPush ? originalPush(to) : Promise.resolve();
    };
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 4,
            items: [
              { label: 'A', to: '/a' },
              { label: 'B', to: '/b' },
              { label: 'C', to: '/c' },
              { label: 'D', to: '/d' },
              { label: 'E' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any, { plugins: [router] });
    await flushPromises();
    const hiddenB = mounted.q('[data-testid=choy-breadcrumb-hidden-0]') as HTMLButtonElement | null;
    expect(hiddenB).not.toBeNull();
    hiddenB!.click();
    await flushPromises();
    expect(pushes).toContain('/b');
    mounted.unmount();
    restoreDropdownStubs();
  });

  test('width budget shows the full trail when the host is wide enough', async () => {
    installDropdownStubs();
    const PrevRO = (globalThis as any).ResizeObserver;
    const observers: Array<{ cb: ResizeObserverCallback; el: Element }> = [];
    (globalThis as any).ResizeObserver = class {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observers.push({ cb: this.cb, el });
        this.cb([], this as any);
      }
      unobserve() {}
      disconnect() {}
    };

    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 3,
            items: [
              { label: 'A', to: '/a' },
              { label: 'B', to: '/b' },
              { label: 'C', to: '/c' },
              { label: 'D', to: '/d' },
              { label: 'E' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();

    const root = mounted.q('[data-anchor=choy.breadcrumb]') as HTMLElement | null;
    expect(root).not.toBeNull();
    Object.defineProperty(root!, 'clientWidth', { configurable: true, get: () => 800 });

    const measure = mounted.q('[data-testid=choy-breadcrumb-measure]') as HTMLElement | null;
    expect(measure).not.toBeNull();
    const crumbSpans = measure!.querySelectorAll('[data-measure-index]');
    crumbSpans.forEach((node) => {
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 40,
          height: 16,
          top: 0,
          left: 0,
          bottom: 16,
          right: 40,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    });
    const ellipsis = measure!.querySelector('[data-measure=ellipsis]') as HTMLElement | null;
    const sep = measure!.querySelector('[data-measure=sep]') as HTMLElement | null;
    for (const node of [ellipsis, sep]) {
      if (!node) continue;
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 16,
          height: 16,
          top: 0,
          left: 0,
          bottom: 16,
          right: 16,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    }

    observers[0]?.cb([], observers[0]!.el as any);
    await flushPromises();
    await nextTick();

    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis]')).toBeNull();
    expect(visibleTrailLabels(root)).toEqual(['A', 'B', 'C', 'D', 'E']);

    mounted.unmount();
    (globalThis as any).ResizeObserver = PrevRO;
    restoreDropdownStubs();
  });

  test('width budget collapses and keeps hidden crumbs in the menu when narrow', async () => {
    installDropdownStubs();
    const PrevRO = (globalThis as any).ResizeObserver;
    const observers: Array<{ cb: ResizeObserverCallback; el: Element }> = [];
    (globalThis as any).ResizeObserver = class {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observers.push({ cb: this.cb, el });
        this.cb([], this as any);
      }
      unobserve() {}
      disconnect() {}
    };

    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 6,
            items: [
              { label: 'A', to: '/a' },
              { label: 'B', to: '/b' },
              { label: 'C', to: '/c' },
              { label: 'D', to: '/d' },
              { label: 'E' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();

    const root = mounted.q('[data-anchor=choy.breadcrumb]') as HTMLElement | null;
    Object.defineProperty(root!, 'clientWidth', { configurable: true, get: () => 120 });

    const measure = mounted.q('[data-testid=choy-breadcrumb-measure]') as HTMLElement | null;
    const crumbSpans = measure!.querySelectorAll('[data-measure-index]');
    crumbSpans.forEach((node) => {
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 50,
          height: 16,
          top: 0,
          left: 0,
          bottom: 16,
          right: 50,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    });
    for (const sel of ['[data-measure=ellipsis]', '[data-measure=sep]']) {
      const node = measure!.querySelector(sel) as HTMLElement | null;
      if (!node) continue;
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 20,
          height: 16,
          top: 0,
          left: 0,
          bottom: 16,
          right: 20,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    }

    observers[0]?.cb([], observers[0]!.el as any);
    await flushPromises();
    await nextTick();

    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis]')).not.toBeNull();
    expect(visibleTrailLabels(root)).toEqual(['A', 'E']);
    const menuText = mounted.q('[data-testid=choy-breadcrumb-ellipsis-menu]')?.textContent || '';
    expect(menuText).toContain('B');
    expect(menuText).toContain('C');
    expect(menuText).toContain('D');

    mounted.unmount();
    (globalThis as any).ResizeObserver = PrevRO;
    restoreDropdownStubs();
  });

  test('soft maxItems collapses deep trails on mid-width hosts that still fit pixels', async () => {
    installDropdownStubs();
    const PrevRO = (globalThis as any).ResizeObserver;
    const observers: Array<{ cb: ResizeObserverCallback; el: Element }> = [];
    (globalThis as any).ResizeObserver = class {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observers.push({ cb: this.cb, el });
        this.cb([], this as any);
      }
      unobserve() {}
      disconnect() {}
    };

    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 4,
            items: [
              { label: 'A', to: '/a' },
              { label: 'B', to: '/b' },
              { label: 'C', to: '/c' },
              { label: 'D', to: '/d' },
              { label: 'E' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();

    const root = mounted.q('[data-anchor=choy.breadcrumb]') as HTMLElement | null;
    // Under the 720 soft-cap threshold, but wide enough that raw pixels fit.
    Object.defineProperty(root!, 'clientWidth', { configurable: true, get: () => 500 });

    const measure = mounted.q('[data-testid=choy-breadcrumb-measure]') as HTMLElement | null;
    measure!.querySelectorAll('[data-measure-index]').forEach((node) => {
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 20,
          height: 16,
          top: 0,
          left: 0,
          bottom: 16,
          right: 20,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    });
    for (const sel of ['[data-measure=ellipsis]', '[data-measure=sep]']) {
      const node = measure!.querySelector(sel) as HTMLElement | null;
      if (!node) continue;
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 10,
          height: 16,
          top: 0,
          left: 0,
          bottom: 16,
          right: 10,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    }

    observers[0]?.cb([], observers[0]!.el as any);
    await flushPromises();
    await nextTick();

    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis]')).not.toBeNull();
    expect(visibleTrailLabels(root)).toEqual(['A', 'D', 'E']);

    mounted.unmount();
    (globalThis as any).ResizeObserver = PrevRO;
    restoreDropdownStubs();
  });

  test('estimates crumb widths when measure rects are zero and tightens on overflow', async () => {
    installDropdownStubs();
    const PrevRO = (globalThis as any).ResizeObserver;
    const observers: Array<{ cb: ResizeObserverCallback; el: Element }> = [];
    (globalThis as any).ResizeObserver = class {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observers.push({ cb: this.cb, el });
        this.cb([], this as any);
      }
      unobserve() {}
      disconnect() {}
    };

    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyBreadcrumb as any, {
            maxItems: 6,
            items: [
              { label: '访问', to: '/a' },
              { label: '用户', to: '/b' },
              { label: '详情', to: '/c' },
              { label: '公司', to: '/d' },
              { label: '币种' },
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();

    const root = mounted.q('[data-anchor=choy.breadcrumb]') as HTMLElement | null;
    Object.defineProperty(root!, 'clientWidth', { configurable: true, get: () => 400 });

    const measure = mounted.q('[data-testid=choy-breadcrumb-measure]') as HTMLElement | null;
    measure!.querySelectorAll('[data-measure-index]').forEach((node) => {
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 0,
          height: 0,
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    });
    for (const sel of ['[data-measure=ellipsis]', '[data-measure=sep]']) {
      const node = measure!.querySelector(sel) as HTMLElement | null;
      if (!node) continue;
      Object.defineProperty(node, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 0,
          height: 0,
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }),
      });
    }

    const list = mounted.q('[data-testid=choy-breadcrumb-list]') as HTMLElement | null;
    expect(list).not.toBeNull();
    Object.defineProperty(list!, 'clientWidth', { configurable: true, get: () => 200 });
    Object.defineProperty(list!, 'scrollWidth', { configurable: true, get: () => 400 });

    observers[0]?.cb([], observers[0]!.el as any);
    await flushPromises();
    await nextTick();
    await nextTick();

    expect(mounted.q('[data-testid=choy-breadcrumb-ellipsis]')).not.toBeNull();
    expect(visibleTrailLabels(root).length).toBeGreaterThanOrEqual(2);

    mounted.unmount();
    (globalThis as any).ResizeObserver = PrevRO;
    restoreDropdownStubs();
  });

  test('bindObserver remasures once when ResizeObserver is unavailable', async () => {
    const PrevRO = (globalThis as any).ResizeObserver;
    delete (globalThis as any).ResizeObserver;

    const mounted = mountApp(ChoyBreadcrumb as any, {
      props: {
        items: [
          { label: 'A', to: '/a' },
          { label: 'B', to: '/b' },
          { label: 'C' },
        ],
      },
    });
    await flushPromises();
    await nextTick();

    expect(mounted.q('[data-anchor=choy.breadcrumb]')).not.toBeNull();
    expect(mounted.text()).toContain('A');
    expect(mounted.text()).toContain('C');

    mounted.unmount();
    (globalThis as any).ResizeObserver = PrevRO;
  });

  test('readWidths clears caches when the measure strip ref is missing', async () => {
    const PrevRO = (globalThis as any).ResizeObserver;
    const observers: Array<{ cb: ResizeObserverCallback; el: Element }> = [];
    (globalThis as any).ResizeObserver = class {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        observers.push({ cb: this.cb, el });
      }
      unobserve() {}
      disconnect() {}
    };

    const mounted = mountApp(ChoyBreadcrumb as any, {
      props: {
        items: [
          { label: 'A', to: '/a' },
          { label: 'B' },
        ],
      },
    });
    await flushPromises();
    await nextTick();

    // setupState auto-unwraps refs: assign null (do not write `.value`).
    const ss = mounted.setupState() as {
      measureRef: HTMLElement | null;
      remasure: () => void;
      itemWidths: number[];
      ellipsisWidth: number;
      separatorWidth: number;
    };
    expect(ss?.measureRef).toBeTruthy();
    ss.measureRef = null;
    ss.remasure();
    await flushPromises();
    await nextTick();

    expect(ss.itemWidths).toEqual([]);
    expect(ss.ellipsisWidth).toBe(0);
    expect(ss.separatorWidth).toBe(0);

    mounted.unmount();
    (globalThis as any).ResizeObserver = PrevRO;
  });

  test('item prop changes remasure the trail', async () => {
    const PrevRO = (globalThis as any).ResizeObserver;
    (globalThis as any).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    const mounted = mountApp(ChoyBreadcrumb as any, {
      reactiveProps: true,
      props: {
        items: [
          { label: 'A', to: '/a' },
          { label: 'B', to: '/b' },
          { label: 'C' },
        ],
      },
    });
    await flushPromises();
    await nextTick();
    expect(mounted.text()).toContain('A');

    (mounted.props as { items: Array<{ label: string; to?: string }> }).items = [
      { label: 'Home', to: '/' },
      { label: 'Section', to: '/s' },
      { label: 'Detail', to: '/d' },
      { label: 'Leaf' },
    ];
    await flushPromises();
    await nextTick();
    await nextTick();

    expect(mounted.text()).toContain('Home');
    expect(mounted.text()).toContain('Leaf');
    expect(mounted.text()).not.toContain('A');

    mounted.unmount();
    (globalThis as any).ResizeObserver = PrevRO;
  });
});
