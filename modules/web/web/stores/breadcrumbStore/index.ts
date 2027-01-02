// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref, readonly, nextTick } from 'vue';
import { defineStore } from 'pinia';
import { useRouter } from 'vue-router';
import { isTermReference, type TermReference } from '@/core/service/i18n';
import { createTranslate, type TextSource } from '../../i18n';
import {
  getIntermediateAncestors,
  getMenuBasePath,
  getMenuId,
  getPageTitle as resolvePageTitle,
  isMenuNavigatedCrumb,
  resolveAppRoot,
} from './breadcrumb_helpers';
import { syncBreadcrumbTrailPaths } from '../breadcrumbTrailPaths';

const { _lt } = createTranslate('web', { scope: 'web/stores/breadcrumbStore' });
const pageFallback = _lt('Page');
const detailsFallback = _lt('Details');

/** Max trail length including the menu-root prefix (app + folders + leaf). */
const MAX_STACK = 10;

export type BreadcrumbKind = 'app' | 'folder' | 'menu' | 'page';

/** How the next same-leaf page segment should update the trail (consumed once). */
export type BreadcrumbPageMode = 'push' | 'replace';

export interface BreadcrumbItem {
  title: string;
  titleText?: TermReference;
  path: string;
  clickable: boolean;
  timestamp: number;
  /** app = root; folder = pathless intermediate; menu = leaf; page = deeper segment. */
  kind: BreadcrumbKind;
  /** Menu id for app / folder / leaf segments (used by menu navigation). */
  menuId?: string;
}

/**
 * Breadcrumb trail for menu IA plus optional page segments (not browser history).
 * Stack shape: [app?, ...folders, leaf, ...pages].
 */
export const useBreadcrumbStore = defineStore('breadcrumb', () => {
  const breadcrumbStack = ref<BreadcrumbItem[]>([]);
  const currentMenuId = ref<string | null>(null);
  const currentAppId = ref<string | null>(null);
  const routerGuardInstalled = ref(false);
  /** One-shot mode for the next same-leaf page sync; defaults to push when unset. */
  const pendingPageMode = ref<BreadcrumbPageMode | null>(null);
  /** One-shot tip label from open-detail (consumed when pushing/replacing a page crumb). */
  const pendingPageTitle = ref<string | null>(null);
  /** Captured during guard install; store actions cannot reliably re-inject useRouter(). */
  let boundRouter: ReturnType<typeof useRouter> | null = null;
  // Drop any mirrored paths left by a previous Pinia app / test.
  syncBreadcrumbTrailPaths([]);

  /**
   * Installs the router guard that maintains breadcrumbs.
   */
  function installRouterGuard() {
    if (routerGuardInstalled.value) return;

    try {
      const router = useRouter();
      boundRouter = router;

      router.afterEach(async (to, from) => {
        await nextTick();
        await handleRouteChange(to, from);
      });

      routerGuardInstalled.value = true;

      nextTick(async () => {
        const currentRoute = router.currentRoute.value;
        if (currentRoute.path !== '/' && breadcrumbStack.value.length === 0) {
          await handleInitialRoute(currentRoute);
        }
      });
    } catch (error) {
      console.error('Failed to install breadcrumb router guard:', error);
      setTimeout(() => {
        if (!routerGuardInstalled.value) {
          installRouterGuard();
        }
      }, 1000);
    }
  }

  /**
   * Waits briefly for menuStore.activeMenu (route sync may lag cold start).
   */
  async function waitForActiveMenu(maxMs = 500, stepMs = 50): Promise<any | null> {
    const { useMenuStore } = await import('../menuStore');
    const menuStore = useMenuStore();
    const deadline = Date.now() + maxMs;
    while (Date.now() <= deadline) {
      if (menuStore.activeMenu) return menuStore.activeMenu;
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    }
    return menuStore.activeMenu;
  }

  /**
   * Handles the initial route when the page is opened directly.
   */
  async function handleInitialRoute(route: any) {
    try {
      const { useMenuStore } = await import('../menuStore');
      const menuStore = useMenuStore();
      const activeMenu = (await waitForActiveMenu()) || menuStore.activeMenu;
      if (!activeMenu) {
        clearBreadcrumb();
        return;
      }
      syncStackToActiveMenu(activeMenu, route, menuStore.activeApp);
    } catch (err) {
      console.warn('[breadcrumbStore] handleInitialRoute failed', err);
      clearBreadcrumb();
    }
  }

  /**
   * Handles a route change after navigation.
   */
  async function handleRouteChange(to: any, _from: any) {
    try {
      const { useMenuStore } = await import('../menuStore');
      const menuStore = useMenuStore();
      const currentActiveMenu = menuStore.activeMenu;

      if (!currentActiveMenu) {
        clearBreadcrumb();
        return;
      }

      syncStackToActiveMenu(currentActiveMenu, to, menuStore.activeApp);
    } catch (err) {
      console.warn('[breadcrumbStore] handleRouteChange failed', err);
      clearBreadcrumb();
    }
  }

  /**
   * Rebuilds or extends the stack for the active leaf (and ancestor folders) and current route.
   */
  function syncStackToActiveMenu(activeMenu: any, route: any, activeApp: any | null) {
    const leafId = getMenuId(activeMenu);
    const app = activeApp || resolveAppRoot(activeMenu);
    const appId = app ? getMenuId(app) : null;
    const leafPath = getMenuBasePath(route.path, activeMenu);
    // Leaf uses the short menu label; chrome / document title keep route pageTitle.
    const leafSource = activeMenu.titleText || activeMenu.title || pageFallback;
    const sameLeaf = currentMenuId.value === leafId && breadcrumbStack.value.length > 0;
    const sameApp = !!appId && currentAppId.value === appId;

    if (sameLeaf) {
      if (route.path !== leafPath) {
        applySameLeafPage(route);
      } else {
        consumePendingPageMode();
        consumePendingPageTitle();
        truncateToMenuRoot();
      }
      return;
    }

    // Drop unused same-leaf intent when the active leaf changes.
    consumePendingPageMode();

    if (sameApp && app && appId !== leafId) {
      replaceLeafUnderApp(app, activeMenu, leafPath, leafSource);
    } else {
      resetBreadcrumbToAppAndLeaf(app, activeMenu, leafPath, leafSource);
    }

    if (route.path !== leafPath) {
      const pageTitle = resolveTipPageTitle(route);
      if (isUsableTipTitle(pageTitle)) pushBreadcrumb(pageTitle as TextSource, route.path);
    } else {
      // Open-detail title is only for page tips; discard if we landed on the list leaf.
      consumePendingPageTitle();
    }
  }

  function getPageTitle(route: any): TextSource {
    return resolvePageTitle(route, detailsFallback, pageFallback);
  }

  function setPendingPageMode(mode: BreadcrumbPageMode | null) {
    pendingPageMode.value = mode;
  }

  function consumePendingPageMode(): BreadcrumbPageMode {
    const mode = pendingPageMode.value ?? 'push';
    pendingPageMode.value = null;
    return mode;
  }

  /** Arm a one-shot tip label for the next page crumb (open-detail). */
  function setPendingPageTitle(title: string | null | undefined) {
    const text = String(title ?? '').trim();
    pendingPageTitle.value = text || null;
  }

  /** Clear pending tip only when it still matches the title this open armed. */
  function clearPendingPageTitleIf(title: string | null | undefined) {
    const want = String(title ?? '').trim();
    if (!want) return;
    if (String(pendingPageTitle.value ?? '').trim() !== want) return;
    pendingPageTitle.value = null;
  }

  function peekPendingPageTitle(): string | null {
    const text = String(pendingPageTitle.value ?? '').trim();
    return text || null;
  }

  function consumePendingPageTitle(): string | null {
    const text = String(pendingPageTitle.value ?? '').trim();
    pendingPageTitle.value = null;
    return text || null;
  }

  function isUsableTipTitle(source: TextSource | null | undefined): boolean {
    if (source == null) return false;
    if (isTermReference(source)) return true;
    return !!String(source || '').trim();
  }

  /**
   * Prefer pending open-detail title; else route chrome title.
   * Record pages without pending defer the tip entirely — defineRoute maps `title`
   * onto meta.pageTitle, so "explicit" route titles still flash menu/route labels
   * (e.g. 记录事件 → DisplayName). Form ensureTipPageTitle fills after Browse.
   */
  function resolveTipPageTitle(route: any): TextSource | null {
    const pending = consumePendingPageTitle();
    if (pending) return pending;
    if (route?.meta?.pageKind === 'record') {
      return null;
    }
    return getPageTitle(route);
  }

  /**
   * Same menu leaf, deeper than the list path: push a page or replace the tip page.
   */
  function applySameLeafPage(route: any) {
    const pageTitle = resolveTipPageTitle(route);
    const mode = consumePendingPageMode();
    const tip = breadcrumbStack.value[breadcrumbStack.value.length - 1];
    const path = String(route?.path || '');
    const existingIndex = breadcrumbStack.value.findIndex(
      (item) => item.path === path && item.path !== '' && item.kind !== 'folder',
    );
    // History back / create-cancel: drop abandoned page crumbs even when the
    // record title is deferred until Form Browse.
    if (existingIndex > -1 && existingIndex < breadcrumbStack.value.length - 1) {
      breadcrumbStack.value = breadcrumbStack.value.slice(0, existingIndex + 1);
      const current = breadcrumbStack.value[existingIndex];
      if (current) {
        if (isUsableTipTitle(pageTitle)) {
          Object.assign(current, normalizeTitle(pageTitle as TextSource));
        }
        current.timestamp = Date.now();
      }
      applyClickableFlags();
      return;
    }
    if (!isUsableTipTitle(pageTitle)) {
      // Cold record open: keep menu tip until Form ensureTipPageTitle; pager replace
      // still advances the tip path so the next Form sync matches.
      if (mode === 'replace' && tip?.kind === 'page') {
        tip.path = route.path;
        tip.timestamp = Date.now();
        applyClickableFlags();
      }
      return;
    }
    if (mode === 'replace' && tip?.kind === 'page') {
      tip.path = route.path;
      Object.assign(tip, normalizeTitle(pageTitle as TextSource));
      tip.timestamp = Date.now();
      applyClickableFlags();
      return;
    }
    pushBreadcrumb(pageTitle as TextSource, route.path);
  }

  function normalizeTitle(source: TextSource): Pick<BreadcrumbItem, 'title' | 'titleText'> {
    return isTermReference(source)
      ? { title: source.src, titleText: { ...source } }
      : { title: String(source || ''), titleText: undefined };
  }

  function applyClickableFlags() {
    const n = breadcrumbStack.value.length;
    breadcrumbStack.value.forEach((item, i) => {
      item.clickable = i < n - 1;
    });
    syncBreadcrumbTrailPaths(breadcrumbStack.value.map((item) => item.path));
  }

  /** Count of non-page crumbs (app + intermediate folders + leaf). */
  function rootPrefixLength(): number {
    let i = 0;
    while (i < breadcrumbStack.value.length && breadcrumbStack.value[i]?.kind !== 'page') {
      i += 1;
    }
    return i;
  }

  function trimStackPreservingRoot() {
    if (breadcrumbStack.value.length <= MAX_STACK) return;
    const stack = breadcrumbStack.value;
    const prefix = rootPrefixLength();
    // Deep menu roots can fill MAX_STACK; keep app + leaf + newest pages, drop folders.
    if (prefix >= MAX_STACK) {
      const root = stack.slice(0, prefix);
      const app = root.find((item) => item.kind === 'app');
      const leaf = [...root].reverse().find((item) => item.kind === 'menu');
      const kept: BreadcrumbItem[] = [];
      if (app) kept.push(app);
      if (leaf && leaf !== app) kept.push(leaf);
      const pages = stack.slice(prefix);
      const room = Math.max(0, MAX_STACK - kept.length);
      kept.push(...pages.slice(-room));
      breadcrumbStack.value = kept.slice(0, MAX_STACK);
      applyClickableFlags();
      return;
    }
    const keepTail = MAX_STACK - prefix;
    const head = stack.slice(0, prefix);
    const tail = stack.slice(-keepTail);
    breadcrumbStack.value = [...head, ...tail];
    applyClickableFlags();
  }

  function truncateToMenuRoot() {
    const prefix = rootPrefixLength();
    if (prefix <= 0) return;
    breadcrumbStack.value = breadcrumbStack.value.slice(0, prefix);
    applyClickableFlags();
  }

  function buildMenuRootItems(
    app: any | null,
    leaf: any,
    leafPath: string,
    leafSource: TextSource,
    now: number,
  ): BreadcrumbItem[] {
    const leafId = getMenuId(leaf);
    const leafItem: BreadcrumbItem = {
      ...normalizeTitle(leafSource),
      path: leafPath,
      clickable: false,
      timestamp: now,
      kind: 'menu',
      menuId: leafId,
    };

    const appId = app ? getMenuId(app) : null;
    if (!app || !appId || appId === leafId) {
      return [leafItem];
    }

    const appSource = app.titleText || app.title || pageFallback;
    const items: BreadcrumbItem[] = [
      {
        ...normalizeTitle(appSource),
        path: '',
        clickable: false,
        timestamp: now,
        kind: 'app',
        menuId: appId,
      },
    ];

    for (const folder of getIntermediateAncestors(leaf, app)) {
      const folderId = getMenuId(folder);
      if (!folderId || folderId === appId || folderId === leafId) continue;
      const folderSource = folder.titleText || folder.title || pageFallback;
      items.push({
        ...normalizeTitle(folderSource),
        path: folder.path || '',
        clickable: false,
        timestamp: now,
        kind: 'folder',
        menuId: folderId,
      });
    }

    items.push(leafItem);
    return items;
  }

  /**
   * Full reset: [app?, ...folders, leaf].
   */
  function resetBreadcrumbToAppAndLeaf(
    app: any | null,
    leaf: any,
    leafPath: string,
    leafSource: TextSource,
  ) {
    const leafId = getMenuId(leaf);
    const appId = app ? getMenuId(app) : null;
    currentMenuId.value = leafId;
    currentAppId.value = appId;
    breadcrumbStack.value = buildMenuRootItems(app, leaf, leafPath, leafSource, Date.now());
    applyClickableFlags();
  }

  /**
   * Same L1 app, different leaf: keep the app segment when possible, rebuild folders + leaf.
   */
  function replaceLeafUnderApp(
    app: any,
    leaf: any,
    leafPath: string,
    leafSource: TextSource,
  ) {
    const leafId = getMenuId(leaf);
    const appId = getMenuId(app);
    currentMenuId.value = leafId;
    currentAppId.value = appId;

    const now = Date.now();
    const items = buildMenuRootItems(app, leaf, leafPath, leafSource, now);
    const prevApp = breadcrumbStack.value[0];
    if (prevApp?.kind === 'app' && prevApp.menuId === appId && items[0]?.kind === 'app') {
      items[0] = {
        ...prevApp,
        ...normalizeTitle(app.titleText || app.title || pageFallback),
        menuId: appId,
        kind: 'app',
        path: '',
      };
    }
    breadcrumbStack.value = items;
    applyClickableFlags();
  }

  /**
   * Public reset used by tests / callers: treats source as the L2 leaf only.
   */
  function resetBreadcrumb(menuId: string, source: TextSource, menuPath: string) {
    currentMenuId.value = menuId;
    currentAppId.value = null;
    breadcrumbStack.value = [
      {
        ...normalizeTitle(source),
        path: menuPath,
        clickable: false,
        timestamp: Date.now(),
        kind: 'menu',
        menuId,
      },
    ];
    applyClickableFlags();
  }

  /**
   * Pushes a new page segment or truncates to an existing path.
   */
  function pushBreadcrumb(title: TextSource, path: string) {
    // Skip pathless folders/app crumbs; folders with a path must not steal page truncate.
    const existingIndex = breadcrumbStack.value.findIndex(
      (item) => item.path === path && item.path !== '' && item.kind !== 'folder',
    );

    if (existingIndex > -1) {
      breadcrumbStack.value = breadcrumbStack.value.slice(0, existingIndex + 1);
      Object.assign(breadcrumbStack.value[existingIndex], normalizeTitle(title));
    } else {
      breadcrumbStack.value.push({
        ...normalizeTitle(title),
        path,
        clickable: false,
        timestamp: Date.now(),
        kind: 'page',
      });
    }

    applyClickableFlags();
    trimStackPreservingRoot();
  }

  /**
   * Truncates the trail to index and returns a navigable path (null for app crumbs).
   */
  function navigateToBreadcrumb(index: number): string | null {
    if (index < 0 || index >= breadcrumbStack.value.length) {
      return null;
    }

    const targetItem = breadcrumbStack.value[index];
    // App / pathless folder crumbs navigate via menuApi; do not truncate here.
    if (isMenuNavigatedCrumb(targetItem)) {
      return null;
    }

    breadcrumbStack.value = breadcrumbStack.value.slice(0, index + 1);
    applyClickableFlags();
    return targetItem.path || null;
  }

  function updateCurrentTitle(title: TextSource) {
    if (breadcrumbStack.value.length > 0) {
      const currentItem = breadcrumbStack.value[breadcrumbStack.value.length - 1];
      Object.assign(currentItem, normalizeTitle(title));
    }
  }

  /**
   * Replace the tip page crumb label (e.g. Form chrome title) without touching
   * menu/app/folder crumbs. No-op when tip is not a page segment or when path is
   * provided and does not match the tip.
   */
  function replaceTipPageTitle(title: TextSource, opts?: { path?: string }) {
    const tip = breadcrumbStack.value[breadcrumbStack.value.length - 1];
    if (!tip || tip.kind !== 'page') return false;
    const wantPath = String(opts?.path ?? '').trim();
    if (wantPath && tip.path !== wantPath) return false;
    const next = normalizeTitle(title);
    if (!String(next.title || '').trim() && !next.titleText) return false;
    Object.assign(tip, next);
    tip.timestamp = Date.now();
    return true;
  }

  /**
   * Set the tip page label, pushing a page crumb when the trail is still menu-only
   * (deferred tip after a cold record open).
   * When the tip is already a page but path lagged (Form sync before afterEach
   * applySameLeafPage on pager/sibling nav), update in place — do not deepen the trail.
   * Only rewrite when opts.path matches the live route and shares the same menu leaf
   * parent (pager sibling). Related-record opens under a different leaf still push.
   */
  function ensureTipPageTitle(title: TextSource, opts?: { path?: string }) {
    const path = String(opts?.path ?? '').trim();
    if (replaceTipPageTitle(title, opts)) return true;
    if (!path || !isUsableTipTitle(title)) return false;
    const tip = breadcrumbStack.value[breadcrumbStack.value.length - 1];
    if (tip?.kind === 'page') {
      const currentPath = String(boundRouter?.currentRoute.value?.path || '').trim();
      // No bound router / stale Form sync: do not rewrite a tip for another route.
      if (!currentPath || currentPath !== path) return false;
      if (sameMenuLeafParent(tip.path, path)) {
        tip.path = path;
        Object.assign(tip, normalizeTitle(title));
        tip.timestamp = Date.now();
        applyClickableFlags();
        return true;
      }
      // Different leaf (e.g. related-record push): deepen the trail.
      pushBreadcrumb(title, path);
      return true;
    }
    pushBreadcrumb(title, path);
    return true;
  }

  /** True when both paths share the same parent segment (list leaf), e.g. pager siblings. */
  function sameMenuLeafParent(a: string, b: string): boolean {
    const parentOf = (p: string) => {
      const trimmed = String(p || '').replace(/\/+$/, '');
      const idx = trimmed.lastIndexOf('/');
      return idx > 0 ? trimmed.slice(0, idx) : '';
    };
    const pa = parentOf(a);
    const pb = parentOf(b);
    return !!pa && pa === pb;
  }

  function clearBreadcrumb() {
    breadcrumbStack.value = [];
    currentMenuId.value = null;
    currentAppId.value = null;
    pendingPageMode.value = null;
    pendingPageTitle.value = null;
    syncBreadcrumbTrailPaths([]);
  }

  installRouterGuard();

  return {
    breadcrumbStack,
    currentMenuId: readonly(currentMenuId),
    currentAppId: readonly(currentAppId),
    routerGuardInstalled: readonly(routerGuardInstalled),

    resetBreadcrumb,
    pushBreadcrumb,
    setPendingPageMode,
    setPendingPageTitle,
    clearPendingPageTitleIf,
    peekPendingPageTitle,
    navigateToBreadcrumb,
    updateCurrentTitle,
    replaceTipPageTitle,
    ensureTipPageTitle,
    clearBreadcrumb,
  };
});
