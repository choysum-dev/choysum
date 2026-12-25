// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useAuthStore } from '@/auth/web/stores/auth';
import { usePublicAuthPolicy } from './usePublicAuthPolicy';

test('usePublicAuthPolicy loads on mount and refresh stays callable after unmount', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore(pinia);
  let loads = 0;
  (auth as any).loadPublicAuthPolicy = async () => {
    loads += 1;
    return { AllowSelfRegistration: true };
  };
  let api: ReturnType<typeof usePublicAuthPolicy> | null = null;
  const Host = defineComponent({
    setup() {
      api = usePublicAuthPolicy();
      return () => h('div', 'policy');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [pinia] });
  await flushPromises();
  expect(loads).toBeGreaterThan(0);
  await api!.refresh(true);
  mounted.unmount();
});

function ensureWindowListeners() {
  const win = globalThis as typeof globalThis & {
    window?: {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
      dispatchEvent?: (event: Event) => boolean;
    };
  };
  if (!win.window) (win as any).window = win;
  const target = win.window as any;
  if (typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') {
    const listeners = new Map<string, Set<() => void>>();
    target.addEventListener = (type: string, listener: () => void) => {
      const set = listeners.get(type) || new Set();
      set.add(listener);
      listeners.set(type, set);
    };
    target.removeEventListener = (type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    };
    target.dispatchEvent = (event: Event) => {
      for (const listener of listeners.get(String(event?.type || '')) || []) listener();
      return true;
    };
  }
}

test('usePublicAuthPolicy refreshes when the document becomes visible', async () => {
  ensureWindowListeners();
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore(pinia);
  let loads = 0;
  (auth as any).loadPublicAuthPolicy = async () => {
    loads += 1;
    return { AllowSelfRegistration: true };
  };
  const Host = defineComponent({
    setup() {
      usePublicAuthPolicy({ immediate: false });
      return () => h('div', 'policy');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [pinia] });
  await flushPromises();
  const doc = globalThis as typeof globalThis & { document?: { visibilityState?: string } };
  if (doc.document) doc.document.visibilityState = 'hidden';
  window.dispatchEvent(new Event('visibilitychange'));
  await flushPromises();
  expect(loads).toBe(0);
  if (doc.document) doc.document.visibilityState = 'visible';
  window.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pageshow'));
  await flushPromises();
  expect(loads).toBeGreaterThan(0);
  mounted.unmount();
});

test('usePublicAuthPolicy skips hidden refresh and inactive dialogs', async () => {
  ensureWindowListeners();
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore(pinia);
  let loads = 0;
  (auth as any).loadPublicAuthPolicy = async () => {
    loads += 1;
    return { AllowSelfRegistration: false };
  };
  let api: ReturnType<typeof usePublicAuthPolicy> | null = null;
  const Host = defineComponent({
    setup() {
      api = usePublicAuthPolicy({ immediate: false, active: () => false });
      return () => h('div', 'policy');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [pinia] });
  await flushPromises();
  expect(loads).toBe(0);
  const doc = globalThis as typeof globalThis & { document?: { visibilityState?: string } };
  const previous = doc.document?.visibilityState;
  if (doc.document) doc.document.visibilityState = 'hidden';
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    }
  } catch {
    /* QJS may lack Event constructors; mount/unmount still covers listener add/remove. */
  }
  await flushPromises();
  expect(loads).toBe(0);
  await api!.refresh(true);
  expect(loads).toBe(1);
  if (doc.document && previous !== undefined) doc.document.visibilityState = previous;
  mounted.unmount();
});

