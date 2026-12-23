// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Runtime wrapper around {@link resolveDefaultLandPath} for router redirects
 * and brand click. Reads the live menu tree when Pinia/menu injection is ready;
 * skips leaves whose matched route resource fails `canRoute` (menu grants and
 * route grants are separate buckets); falls back to the Error page when stores
 * are unavailable (early boot / unit mounts).
 */
import { inject, getCurrentInstance } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { canRoute } from '@/auth/web/permission';
import { applyPermissionToMenus } from '@/auth/web/menu/applyPermissionToMenus';
import { MenuSymbol, getInstalledMenu, type MenuItem } from '@/core/web/menu';
import { useMenuStore } from '../stores/menuStore';
import { resolveDefaultLandPath, NO_LAND_PATH } from './resolveDefaultLandPath';

type LandRouter = { resolve: (to: string) => { meta?: unknown } };

/**
 * Vue's `useRouter()` injects without throwing when there is no currentInstance
 * (sync Root/CatchAll redirect). A dangling `undefined.resolve` then fail-closes
 * every leaf and lands on the Error page.
 */
function resolveLandRouter(): LandRouter | undefined {
  try {
    const router = useRouter() as LandRouter | undefined;
    if (!router || typeof router.resolve !== 'function') return undefined;
    return router;
  } catch {
    return undefined;
  }
}

type UiGrantPack = { ui?: { routes?: unknown; menus?: unknown; actions?: unknown } };

/** True when any UI grant bucket has entries (routes / menus / actions, including `*`). */
function hasUiGrantSnapshot(state: unknown): boolean {
  if (!state || typeof state !== 'object') return false;
  const byCompany = (state as { byCompany?: unknown }).byCompany;
  if (!byCompany || typeof byCompany !== 'object') return false;
  for (const pack of Object.values(byCompany as Record<string, UiGrantPack>)) {
    const ui = pack?.ui;
    if (!ui) continue;
    for (const bucket of [ui.routes, ui.menus, ui.actions]) {
      if (Array.isArray(bucket) && bucket.length > 0) return true;
    }
  }
  return false;
}

/** True when the snapshot has at least one route grant (including `*`). */
export function hasRuntimeRouteGrantSnapshot(state: unknown = undefined): boolean {
  let snapshot = state;
  if (snapshot === undefined) {
    try {
      snapshot = useAuthStore().permissionState;
    } catch {
      return false;
    }
  }
  return hasRouteGrantSnapshot(snapshot);
}

/**
 * Land DFS needs both a route grant snapshot and a company scope.
 * Without company context, canMenu fail-closes every leaf.
 */
export function hasRuntimeLandReady(): boolean {
  try {
    const auth = useAuthStore();
    if (!hasRouteGrantSnapshot(auth.permissionState)) return false;
    const meta = (auth.identity as any)?.metadata as any;
    const active = String(meta?.activeCompanyId ?? '').trim();
    const enabled = Array.isArray(meta?.enabledCompanyIds)
      ? meta.enabledCompanyIds.map((id: unknown) => String(id ?? '').trim()).filter(Boolean)
      : [];
    return !!active || enabled.length > 0;
  } catch {
    return false;
  }
}

function hasRouteGrantSnapshot(state: unknown): boolean {
  if (!state || typeof state !== 'object') return false;
  const byCompany = (state as { byCompany?: unknown }).byCompany;
  if (!byCompany || typeof byCompany !== 'object') return false;
  for (const pack of Object.values(byCompany as Record<string, UiGrantPack>)) {
    const routes = pack?.ui?.routes;
    if (Array.isArray(routes) && routes.length > 0) return true;
  }
  return false;
}

function buildRuntimeCanNavigate(): ((path: string) => boolean) | undefined {
  try {
    const auth = useAuthStore();
    const snapshot = auth.permissionState;
    // Empty persist `{ permStateVersion: 0, byCompany: {} }` is truthy but
    // fail-closes canRoute; wait until a real route grant set exists.
    if (!hasRuntimeRouteGrantSnapshot(snapshot)) return undefined;
    const router = resolveLandRouter();
    if (!router) return undefined;
    const meta = (auth.identity as any)?.metadata as any;
    const ctx = {
      activeCompanyId: meta?.activeCompanyId,
      enabledCompanyIds: meta?.enabledCompanyIds,
    };
    return (path: string) => {
      try {
        const resolved = router.resolve(path);
        const resourceId = String((resolved.meta as any)?.resourceId || '').trim();
        // No resource id → treat as reachable (layout / public); authGuard still applies.
        if (!resourceId) return true;
        return canRoute(resourceId, snapshot, ctx);
      } catch {
        // Unverifiable path: skip so DFS can fall through to the next leaf / Error.
        return false;
      }
    };
  } catch {
    return undefined;
  }
}

/**
 * Land DFS uses declared visibility, not permission-projected `hidden`.
 * Root redirect is sync and often runs before the permission snapshot is ready.
 */
function withDeclaredVisibility(item: MenuItem): MenuItem {
  const meta = item.meta as { __permBaseHidden?: boolean } | undefined;
  const hidden = meta && meta.__permBaseHidden !== undefined ? !!meta.__permBaseHidden : !!item.hidden;
  return {
    ...item,
    hidden,
    children: item.children?.map(withDeclaredVisibility),
  };
}

/**
 * Reads the live menu tree without requiring a component inject context.
 */
function readRuntimeMenus(): MenuItem[] {
  try {
    const fromStore = useMenuStore().getMenus?.() ?? [];
    if (fromStore.length) return fromStore;
  } catch {
    // Store setup may throw before router/pinia are ready.
  }
  if (getCurrentInstance()) {
    try {
      const injected = inject(MenuSymbol, null) as { getMenus?: () => MenuItem[] } | null;
      const fromInject = injected?.getMenus?.() ?? [];
      if (fromInject.length) return fromInject;
    } catch {
      // Inject still failed despite an instance.
    }
  }
  return getInstalledMenu()?.getMenus?.() ?? [];
}

export function resolveRuntimeDefaultLandPath(): string {
  try {
    const raw = readRuntimeMenus();
    let uiSnapshotReady = false;
    let snapshot: unknown = null;
    try {
      const auth = useAuthStore();
      snapshot = auth.permissionState;
      // Any UI grant bucket means land can hide menus the user cannot open.
      uiSnapshotReady = hasUiGrantSnapshot(snapshot);
    } catch {
      uiSnapshotReady = false;
    }
    // Restore declared visibility only before a UI grant snapshot exists.
    // After that, project now: Root redirect often runs before the sidebar watch.
    let menus: MenuItem[];
    if (uiSnapshotReady) {
      const auth = useAuthStore();
      const meta = (auth.identity as any)?.metadata as any;
      applyPermissionToMenus(raw, snapshot as any, {
        activeCompanyId: meta?.activeCompanyId,
        enabledCompanyIds: meta?.enabledCompanyIds,
      });
      menus = raw;
    } else {
      menus = raw.map(withDeclaredVisibility);
    }
    return resolveDefaultLandPath({
      menus,
      canNavigate: buildRuntimeCanNavigate(),
    });
  } catch {
    return NO_LAND_PATH;
  }
}
