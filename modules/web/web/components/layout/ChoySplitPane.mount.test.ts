// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoySplitPane from './ChoySplitPane.vue';

describe('ChoySplitPane mount', () => {
  test('renders start and end slots', async () => {
    const mounted = mountApp(
      {
        setup() {
          return () =>
            h(
              ChoySplitPane as any,
              {},
              {
                start: () => h('div', { 'data-testid': 'pane-start' }, 'Nav'),
                end: () => h('div', { 'data-testid': 'pane-end' }, 'Main'),
              },
            );
        },
      } as any,
    );
    await flushPromises();
    expect(mounted.q('[data-testid=choy-split-pane]')).not.toBeNull();
    expect(mounted.text()).toContain('Nav');
    expect(mounted.text()).toContain('Main');
    mounted.unmount();
  });

  test('forwards pixel size unit to the start panel', async () => {
    const mounted = mountApp(
      {
        setup() {
          return () =>
            h(
              ChoySplitPane as any,
              {
                startSize: 240,
                startMinSize: 192,
                startMaxSize: 384,
                startSizeUnit: 'px',
              },
              {
                start: () => h('div', { 'data-testid': 'pane-start' }, 'Nav'),
                end: () => h('div', { 'data-testid': 'pane-end' }, 'Main'),
              },
            );
        },
      } as any,
    );
    await flushPromises();
    const panel = mounted.q('[data-reka-stub=SplitterPanel]') as HTMLElement | null;
    expect(panel?.getAttribute('data-size-unit')).toBe('px');
    mounted.unmount();
  });

  test('pixel resize waits until the splitter group publishes a layout', async () => {
    const mounted = mountApp(ChoySplitPane as any, {
      props: {
        startSize: 240,
        startMinSize: 192,
        startMaxSize: 384,
        startSizeUnit: 'px',
      },
      slots: {
        start: () => h('div', { 'data-testid': 'pane-start' }, 'Nav'),
        end: () => h('div', { 'data-testid': 'pane-end' }, 'Main'),
      },
    });
    try {
      await flushPromises();
      await new Promise((resolve) => setTimeout(resolve, 40));
      const panel = mounted.q('[data-reka-stub=SplitterPanel]') as HTMLElement | null;
      expect(panel).not.toBeNull();
      expect(panel?.getAttribute('data-size-unit')).toBe('px');
      expect(typeof mounted.root?.resizeStart).toBe('function');
      mounted.root.resizeStart(200);
      await flushPromises();
      expect(panel?.getAttribute('data-panel-size')).toBe('240');
      const state = mounted.setupState() as { onLayout?: (sizes: number[]) => void } | null;
      expect(typeof state?.onLayout).toBe('function');
      state?.onLayout?.([22, 78]);
      await flushPromises();
      expect(panel?.getAttribute('data-panel-size')).toBe('200');
      (state as any)?.onStartResize?.(180);
      (state as any)?.onHandleDblClick?.({ preventDefault() {} });
      expect(typeof mounted.root?.getStartSize).toBe('function');
      mounted.root.getStartSize();
      const raf = (globalThis as any).requestAnimationFrame;
      (globalThis as any).requestAnimationFrame = undefined;
      try {
        mounted.root.resizeStart(210);
        await flushPromises();
      } finally {
        (globalThis as any).requestAnimationFrame = raf;
      }
    } finally {
      mounted.unmount();
    }
  });

  test('pixel start size retries without requestAnimationFrame', async () => {
    const raf = (globalThis as any).requestAnimationFrame;
    (globalThis as any).requestAnimationFrame = undefined;
    const mounted = mountApp(ChoySplitPane as any, {
      props: {
        startSize: 240,
        startMinSize: 192,
        startMaxSize: 384,
        startSizeUnit: 'px',
      },
      slots: {
        start: () => h('div', { 'data-testid': 'pane-start' }, 'Nav'),
        end: () => h('div', { 'data-testid': 'pane-end' }, 'Main'),
      },
    });
    try {
      await flushPromises();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mounted.q('[data-testid=choy-split-pane]')).not.toBeNull();
    } finally {
      mounted.unmount();
      (globalThis as any).requestAnimationFrame = raf;
    }
  });

  test('stacks start and end panes below the stackBelow width', async () => {
    const media = ((query: string) =>
      ({
        matches: true,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList) as (query: string) => MediaQueryList;
    const g = globalThis as typeof globalThis & { matchMedia?: (query: string) => MediaQueryList };
    const previous = g.matchMedia;
    // FE host matchMedia may ignore assignment; a huge stackBelow still matches a real viewport.
    if (typeof g.matchMedia !== 'function') g.matchMedia = media;

    const mounted = mountApp(
      {
        setup() {
          return () =>
            h(
              ChoySplitPane as any,
              { stackBelow: 100000 },
              {
                start: () => h('div', { 'data-testid': 'pane-start' }, 'Nav'),
                end: () => h('div', { 'data-testid': 'pane-end' }, 'Main'),
              },
            );
        },
      } as any,
    );
    try {
      await flushPromises();
      const root = mounted.q('[data-testid=choy-split-pane]') as HTMLElement | null;
      expect(root?.getAttribute('data-stacked')).toBe('true');
      expect(root?.className || '').toContain('flex-col');
      const start = mounted.q('.choy-split-pane__start') as HTMLElement | null;
      expect(start?.className || '').toContain('max-h-[40vh]');
      expect(mounted.q('[data-testid=pane-start]')).not.toBeNull();
      expect(mounted.q('[data-testid=pane-end]')).not.toBeNull();
      mounted.unmount();
    } finally {
      g.matchMedia = previous;
    }
  });
});
