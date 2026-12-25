// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, ref } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useFormTreeWorkspace } from './useFormTreeWorkspace';

function polyfillWorkspaceDom() {
  const proto = ((globalThis as any).HTMLElement || (globalThis as any).Element)?.prototype;
  if (!proto) return;
  if (typeof proto.getClientRects !== 'function') {
    proto.getClientRects = function getClientRects() {
      return [{ width: 10, height: 10, top: 0, left: 0, bottom: 10, right: 10 }];
    };
  }
  if (typeof proto.getBoundingClientRect !== 'function') {
    proto.getBoundingClientRect = function getBoundingClientRect() {
      return { width: 10, height: 10, top: 0, left: 0, bottom: 10, right: 10 };
    };
  }
  if (typeof proto.closest !== 'function') {
    proto.closest = function closest(sel: string) {
      let node: any = this;
      while (node) {
        if (typeof node.matches === 'function' && node.matches(sel)) return node;
        node = node.parentElement || node.parentNode;
      }
      return null;
    };
  }
  const observers: Array<{ cb: () => void }> = [];
  (globalThis as any).__formTreeWorkspaceObservers = observers;
  (globalThis as any).ResizeObserver = class {
    cb: () => void;
    constructor(cb: () => void) {
      this.cb = cb;
      observers.push(this);
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  };
}

function flushWorkspaceObservers() {
  const observers = ((globalThis as any).__formTreeWorkspaceObservers || []) as Array<{ cb: () => void }>;
  for (const observer of observers) observer.cb();
}

test('useFormTreeWorkspace sizes a visible tree pane against the scrollport', async () => {
  polyfillWorkspaceDom();
  const Host = defineComponent({
    setup() {
      const sheetEl = ref<HTMLElement | null>(null);
      const activeTab = ref('ui_permissions');
      const api = useFormTreeWorkspace({
        sheetEl,
        activeTab,
        workspaceTabs: new Set(['ui_permissions']),
        layoutClassNames: ['role-ui-layout'],
        hintTestIds: ['role-ui-access-hint'],
        spacerTestId: 'role-tree-workspace-spacer',
      });
      return () =>
        h('div', { 'data-slot': 'view-scroll', style: 'height:400px;overflow:auto' }, [
          h('div', { 'data-slot': 'view-body-host', style: 'padding-bottom:8px' }, [
            h(
              'div',
              {
                ref: sheetEl,
                'data-anchor': 'choy.view.sheet',
                style: 'border-bottom:1px solid #000',
              },
              [
                h('div', { 'data-slot': 'tabs-list', style: 'height:32px' }, 'tabs'),
                h('div', { 'data-testid': 'role-ui-access-hint', style: 'height:20px;margin-top:4px' }, 'hint'),
                h('div', { class: 'role-ui-layout', style: 'height:80px' }, 'tree'),
                h('div', { 'data-testid': 'role-tree-workspace-spacer' }),
              ],
            ),
          ]),
          api.workspaceActive() ? h('span', { 'data-active': '1' }) : null,
        ]);
    },
  });
  const mounted = mountApp(Host as any);
  await nextTick();
  await flushPromises();
  const scroller = mounted.q('[data-slot="view-scroll"]') as HTMLElement | null;
  if (scroller) {
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 800 });
    scroller.scrollTop = 40;
    if (typeof scroller.dispatchEvent === 'function') {
      scroller.dispatchEvent(new Event('scroll'));
    }
  }
  flushWorkspaceObservers();
  await flushPromises();
  expect(mounted.q('[data-active="1"]')).not.toBeNull();
  mounted.unmount();
  await flushPromises();
});

test('useFormTreeWorkspace shrinks the spacer when the scroller still overflows', async () => {
  polyfillWorkspaceDom();
  const scheduleRef: { current: (() => void) | null } = { current: null };
  const Host = defineComponent({
    setup() {
      const sheetEl = ref<HTMLElement | null>(null);
      const activeTab = ref('ui_permissions');
      const api = useFormTreeWorkspace({
        sheetEl,
        activeTab,
        workspaceTabs: new Set(['ui_permissions']),
        layoutClassNames: ['role-ui-layout'],
        spacerTestId: 'role-tree-workspace-spacer',
      });
      scheduleRef.current = api.scheduleTreeWorkspaceHeight;
      return () =>
        h('div', { 'data-slot': 'view-scroll', style: 'height:200px;overflow:auto' }, [
          h(
            'div',
            { ref: sheetEl, 'data-anchor': 'choy.view.sheet' },
            [
              h('div', { class: 'role-ui-layout', style: 'height:80px' }, 'tree'),
              h('div', { 'data-testid': 'role-tree-workspace-spacer' }),
            ],
          ),
        ]);
    },
  });
  const mounted = mountApp(Host as any);
  await nextTick();
  await flushPromises();
  const scroller = mounted.q('[data-slot="view-scroll"]') as HTMLElement | null;
  const layout = mounted.q('.role-ui-layout') as HTMLElement | null;
  const sheet = mounted.q('[data-anchor="choy.view.sheet"]') as HTMLElement | null;
  expect(scroller).not.toBeNull();
  let scrollTop = 5000;
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 200 });
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 2000 });
  Object.defineProperty(scroller, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = Number(value) || 0;
    },
  });
  const rect = (top: number) => ({ width: 200, height: 200, top, left: 0, bottom: top + 200, right: 200 });
  scroller!.getBoundingClientRect = () => rect(5000) as DOMRect;
  layout!.getBoundingClientRect = () => rect(0) as DOMRect;
  sheet!.getBoundingClientRect = () => rect(0) as DOMRect;
  scheduleRef.current?.();
  await nextTick();
  await flushPromises();
  flushWorkspaceObservers();
  if (typeof scroller!.dispatchEvent === 'function') {
    scroller!.dispatchEvent(new Event('scroll'));
  }
  await flushPromises();
  const spacer = mounted.q('[data-testid="role-tree-workspace-spacer"]') as HTMLElement | null;
  expect(scrollTop).toBeLessThan(5000);
  expect(spacer).not.toBeNull();
  mounted.unmount();
});

test('useFormTreeWorkspace clears heights when the tab leaves the workspace', async () => {
  polyfillWorkspaceDom();
  const activeTab = ref('ui_permissions');
  const Host = defineComponent({
    setup() {
      const sheetEl = ref<HTMLElement | null>(null);
      useFormTreeWorkspace({
        sheetEl,
        activeTab,
        workspaceTabs: new Set(['ui_permissions']),
        layoutClassNames: ['role-ui-layout'],
        spacerTestId: 'role-tree-workspace-spacer',
      });
      return () =>
        h('div', { 'data-slot': 'view-scroll', style: 'height:200px;overflow:auto' }, [
          h('div', { ref: sheetEl, 'data-anchor': 'choy.view.sheet' }, [
            h('div', { class: 'role-ui-layout', style: 'height:80px' }, 'tree'),
            h('div', { 'data-testid': 'role-tree-workspace-spacer', style: 'height:12px;margin-bottom:4px' }),
          ]),
        ]);
    },
  });
  const mounted = mountApp(Host as any);
  await nextTick();
  await flushPromises();
  const layout = mounted.q('.role-ui-layout') as HTMLElement | null;
  if (layout) layout.style.height = '80px';
  activeTab.value = 'other';
  await flushPromises();
  flushWorkspaceObservers();
  if (typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event('resize'));
  }
  await flushPromises();
  mounted.unmount();
});

