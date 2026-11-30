// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  getCurrentInstance,
  onActivated,
  onDeactivated,
  ref,
  toValue,
  watchEffect,
  type MaybeRefOrGetter,
} from 'vue';

export type UseDetailPathCollectionSoftRefreshOptions = {
  /** When false, this host is not a Form detail owner — no soft refresh. */
  detailTo: MaybeRefOrGetter<unknown>;
  /** True after the collection has applied at least once (skip empty first paint races). */
  hasSettled: () => boolean;
  /** Silent re-apply / engine.refresh; KeepAlive reactivate uses stale busy when content exists. */
  refresh: () => void | Promise<void>;
};

/**
 * DetailTo collection hosts (List / Kanban): soft-refresh rows when KeepAlive
 * reactivates after visiting Form (or another sibling). Instance cache ≠ data
 * freshness — without this, breadcrumb back shows pre-edit Search rows.
 *
 * Skips the first KeepAlive activate (same tick as mount bootstrap) via
 * onDeactivated → onActivated; relation pickers with detailTo=false are no-ops.
 */
export function useDetailPathCollectionSoftRefresh(
  opts: UseDetailPathCollectionSoftRefreshOptions
): {
  softRefreshIfDetailHost: () => void;
} {
  let wasDeactivated = false;
  const pendingRefreshAfterSettle = ref(false);

  function runRefresh(): void {
    try {
      void Promise.resolve(opts.refresh()).catch(() => undefined);
    } catch {
      // Host refresh may throw sync before returning a promise.
    }
  }

  function tryRefresh(): void {
    if (toValue(opts.detailTo) === false) return;
    if (!opts.hasSettled()) {
      pendingRefreshAfterSettle.value = true;
      return;
    }
    pendingRefreshAfterSettle.value = false;
    runRefresh();
  }

  function softRefreshIfDetailHost(): void {
    if (toValue(opts.detailTo) === false) return;
    if (!wasDeactivated) return;
    wasDeactivated = false;
    tryRefresh();
  }

  if (getCurrentInstance()) {
    onDeactivated(() => {
      wasDeactivated = true;
    });
    onActivated(softRefreshIfDetailHost);
    watchEffect(() => {
      if (!pendingRefreshAfterSettle.value) return;
      if (!opts.hasSettled()) return;
      // Clear before runRefresh so this effect does not re-enter tryRefresh.
      pendingRefreshAfterSettle.value = false;
      if (toValue(opts.detailTo) === false) return;
      runRefresh();
    });
  }

  return { softRefreshIfDetailHost };
}