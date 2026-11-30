// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref, computed, inject, getCurrentInstance, watch } from 'vue';
import { useRoute } from 'vue-router';
import { defineStore } from 'pinia';
import { MenuSymbol, getInstalledMenu } from '@/core/web/menu';
import type { Menu, MenuItem } from '@/core/web/menu';
import {
  breadcrumbTrailContainsPath,
  syncBreadcrumbTrailPaths,
} from '../breadcrumbTrailPaths';

/**
 * Resolves the live Menu registry.
 * Store setup may run outside a component (router redirect, effectScope);
 * inject is empty then, so fall back to the installed plugin singleton.
 */
function resolveMenuManager(): Menu | null {
  if (getCurrentInstance()) {
    try {
      const injected = inject(MenuSymbol, null) as Menu | null;
      if (injected) return injected;
    } catch {
      // Inject still failed despite an instance.
    }
  }
  return getInstalledMenu();
}

export const useMenuStore = defineStore('menu', () => {
  const activeMenuId = ref<string | null>(null);
  const routePath = ref('');
  // True after setActiveMenu / related-record retain. Cleared on path changes
  // that leave the breadcrumb trail (unless a one-shot retain is armed).
  const selectionLocked = ref(false);
  // One-shot: the next path change keeps selectionLocked (related-record open
  // onto a URL not yet on the trail).
  const retainSelectionOnNextPathChange = ref(false);
  // selectionLocked value before the related-record retain; restored on cancel.
  let selectionLockedBeforeRetain = false;
  // Monotonic attempt id so overlapping related opens cancel only their own retain.
  let retainAttemptSeq = 0;
  let pendingRetainAttempt = 0;

  // Capture the reactive route during store setup when inject is available.
  // Re-try on later reads so a store created in a router redirect can still
  // pick up the route once a component render provides injection.
  let capturedRoute: { path?: string } | undefined;
  try {
    capturedRoute = useRoute();
    routePath.value = String(capturedRoute?.path || '');
  } catch {
    capturedRoute = undefined;
  }

  /**
   * Binds vue-router injection when a component finally has it.
   * Store setup may have run in a guard with no route; this invalidates
   * the cached activeMenu computed once a path is available.
   */
  function bindRouteFromInjection(): void {
    try {
      const route = capturedRoute ?? useRoute();
      capturedRoute = route;
      const next = String(route.path || '');
      noteRoutePath(next);
    } catch {
      // Route inject is still missing.
    }
  }

  /**
   * Reads the current route path when vue-router injection is available.
   */
  function currentRoutePath(): string {
    if (capturedRoute && typeof capturedRoute.path === 'string') {
      return capturedRoute.path;
    }
    return routePath.value;
  }

  /**
   * Shared lookup for the first navigable menu item.
   */
  function findFirstNavigableMenu(menuItem: MenuItem | null | undefined): MenuItem | null {
    if (!menuItem) return null;

    // Return leaf items with a path immediately.
    if (menuItem.path && (!menuItem.children || menuItem.children.length === 0)) return menuItem;

    // Traverse children recursively, skipping hidden or disabled entries.
    if (Array.isArray(menuItem.children)) {
      for (const child of menuItem.children) {
        if (child.hidden || child.disabled) continue;
        const hit = findFirstNavigableMenu(child);
        if (hit) return hit;
      }
    }

    // Fall back to the current item if it is navigable.
    return menuItem.path ? menuItem : null;
  }

  /**
   * Walk up the path to find a menu, also handling routes without the /web prefix.
   */
  function findMenuByPathWithFallback(rawPath: string): MenuItem | null {
    const menuManager = resolveMenuManager();
    if (!menuManager) return null;

    const normalize = (p: string) => {
      // Trim a trailing slash so path comparisons stay consistent.
      if (p.length > 1 && p.endsWith('/')) return p.slice(0, -1);
      return p;
    };
    const stripWeb = (p: string) => (p.startsWith('/web/') ? p.replace(/^\/web(?=\/)/, '') : p);

    let p = normalize(rawPath);
    while (p && p !== '/') {
      // 1) Match the raw path.
      let found = menuManager.getMenuByPath(p);
      // 2) Match again after removing the /web prefix.
      if (!found) {
        const stripped = stripWeb(p);
        if (stripped !== p) {
          found = menuManager.getMenuByPath(stripped);
        }
      }
      if (found) return found;

      // Move up one path segment.
      const idx = p.lastIndexOf('/');
      if (idx <= 0) break;
      p = p.slice(0, idx);
    }
    // Final attempt at the root path, which usually has no menu entry.
    return null;
  }

  /**
   * Applies a route path.
   * - One-shot related-record retain keeps the source leaf for that change.
   * - Otherwise, a locked selection stays pinned when `next` is still on the
   *   breadcrumb trail (middle crumb / Back within a related-record tour).
   * - Paths off the trail unlock so route matching updates the rail.
   */
  function noteRoutePath(next: string): void {
    if (routePath.value === next) return;
    if (retainSelectionOnNextPathChange.value) {
      retainSelectionOnNextPathChange.value = false;
      pendingRetainAttempt = 0;
    } else if (!(selectionLocked.value && breadcrumbTrailContainsPath(next))) {
      selectionLocked.value = false;
    }
    routePath.value = next;
  }

  /**
   * Keeps the current leaf across the next path change.
   * Related-record opens use this so the breadcrumb can push a page under the
   * source menu instead of rebuilding the destination app trail.
   * Returns an attempt token (0 when nothing is selected). Overlapping retains
   * keep the original lock snapshot; only the latest attempt owns cancellation.
   */
  function retainActiveMenuAcrossNextNavigation(): number {
    if (!activeMenuId.value) return 0;
    if (!retainSelectionOnNextPathChange.value) {
      selectionLockedBeforeRetain = selectionLocked.value;
    }
    selectionLocked.value = true;
    retainSelectionOnNextPathChange.value = true;
    retainAttemptSeq += 1;
    pendingRetainAttempt = retainAttemptSeq;
    return pendingRetainAttempt;
  }

  /**
   * Drops a retain that never saw a path change (navigation aborted or failed).
   * A retain already consumed by noteRoutePath is left alone.
   * When `attempt` is set, only that attempt may cancel (overlapping opens).
   * Restores the lock state from before the first retain in the chain.
   */
  function cancelRetainActiveMenuAcrossNextNavigation(attempt?: number): void {
    if (!retainSelectionOnNextPathChange.value) return;
    if (attempt != null && attempt !== pendingRetainAttempt) return;
    retainSelectionOnNextPathChange.value = false;
    pendingRetainAttempt = 0;
    selectionLocked.value = selectionLockedBeforeRetain;
  }

  /**
   * Active menu synchronized from routing with upward path fallback.
   * When unlocked, a live route match wins so off-trail navigations update the
   * rail; a locked related-record tour (retain or in-trail sticky) keeps the
   * source leaf.
   */
  const activeMenu = computed(() => {
    const path = currentRoutePath();
    void routePath.value;
    const menuManager = resolveMenuManager();
    if (!menuManager) return null;

    if (selectionLocked.value && activeMenuId.value) {
      return menuManager.getMenu(activeMenuId.value) ?? null;
    }

    const fromRoute = findFirstNavigableMenu(findMenuByPathWithFallback(path));
    if (fromRoute) return fromRoute;
    if (activeMenuId.value) return menuManager.getMenu(activeMenuId.value) ?? null;
    return null;
  });

  const activeApp = computed(() => {
    if (!activeMenu.value) return null;
    return findAppRoot(activeMenu.value);
  });

  watch(
    () => currentRoutePath(),
    (next) => {
      noteRoutePath(next);
    },
    { immediate: true, flush: 'sync' },
  );

  // Keep activeMenuId aligned outside the computed so evaluating activeMenu
  // during render cannot retrigger Vue's update cycle.
  watch(
    () => activeMenu.value?.id ?? null,
    (nextId) => {
      // A missing manager is transient; do not drop a manual selection for it.
      if (nextId === null && !resolveMenuManager()) {
        return;
      }
      if (activeMenuId.value !== nextId) {
        activeMenuId.value = nextId;
      }
    },
    { immediate: true, flush: 'sync' },
  );

  /**
   * Sets the active menu id, or clears it when null.
   * Explicit menu selection leaves any related-record tour; drop mirrored trail
   * paths until breadcrumbStore rebuilds for the new leaf (avoids sticky lock
   * on stale module-level paths when the breadcrumb store is absent).
   */
  function setActiveMenu(menu: MenuItem | null) {
    activeMenuId.value = menu ? menu.id : null;
    selectionLocked.value = !!menu;
    syncBreadcrumbTrailPaths([]);
  }

  /**
   * Walks to the app-root ancestor of a menu item.
   */
  function findAppRoot(menu: MenuItem): MenuItem | null {
    let current: MenuItem | null = menu;
    let hops = 0;
    while (current && hops < 64) {
      hops += 1;
      if (!current.__parent) {
        return current;
      }
      current = current.__parent;
    }
    // Hop cap means a cyclic __parent chain; do not treat a mid-chain node as the app root.
    return null;
  }

  return {
    activeMenu,
    activeMenuId,
    activeApp,

    // Methods.
    setActiveMenu,
    retainActiveMenuAcrossNextNavigation,
    cancelRetainActiveMenuAcrossNextNavigation,

    bindRouteFromInjection,

    // Proxies for menuManager methods (no-op safe when Menu inject is missing).
    hasMenu: (id: string) => !!resolveMenuManager()?.hasMenu?.(id),
    getMenu: (id: string) => resolveMenuManager()?.getMenu?.(id),
    getMenuByPath: (path: string) => resolveMenuManager()?.getMenuByPath?.(path),
    getMenuChildren: (id: string) => resolveMenuManager()?.getMenuChildren?.(id) ?? [],
    getMenuParent: (id: string) => resolveMenuManager()?.getMenuParent?.(id) ?? null,
    getMenus: () => resolveMenuManager()?.getMenus?.() ?? [],

    // Helper utilities.
    findFirstNavigableMenu,
  };
});
