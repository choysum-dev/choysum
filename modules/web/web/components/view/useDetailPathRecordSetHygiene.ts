// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { onActivated, onMounted, toValue, type MaybeRefOrGetter } from 'vue';
import { useRecordSetStore } from '@/web/web/stores/recordSetStore';

export type UseDetailPathRecordSetHygieneOptions = {
  /** When false, this host does not own Form pager sessions (picker / embed). */
  detailTo: MaybeRefOrGetter<unknown>;
  /** Collection model name; skips clear when active session is another model. */
  modelName: MaybeRefOrGetter<string | undefined | null>;
  /**
   * Relation pickers omit detailTo and set canOpenDetail=false; skip clear so a
   * same-model picker does not wipe the host Form pager. Indexed collection hosts
   * keep the default (canOpenDetail true / omitted) and still clear.
   */
  canOpenDetail?: MaybeRefOrGetter<boolean | ((row: Record<string, unknown>) => boolean) | undefined>;
};

/**
 * Collection detailTo hosts (List / Kanban / future Calendar…): clear the
 * record-set session when returning to this surface so a stale pager does not
 * leak across KeepAlive remounts. Form (the detail target) must not call this.
 */
export function useDetailPathRecordSetHygiene(opts: UseDetailPathRecordSetHygieneOptions): {
  clearRecordSetSessionIfDetailHost: () => void;
} {
  function clearRecordSetSessionIfDetailHost(): void {
    if (toValue(opts.detailTo) === false) return;
    if (opts.canOpenDetail !== undefined && toValue(opts.canOpenDetail) === false) return;
    try {
      const rs = useRecordSetStore();
      const active = rs.active;
      if (!active) return;
      const model = String(toValue(opts.modelName) || '').trim();
      // Bail when host model is not yet known — do not wipe another model's pager.
      if (!model) return;
      // Skip only a *different* known model; empty active.model is stale → clear
      // (same as pre-extract List/Kanban hygiene).
      if (active.model && active.model !== model) return;
      rs.clear();
    } catch {
      // Pinia may be unavailable in unit mounts without an app shell.
    }
  }

  onMounted(clearRecordSetSessionIfDetailHost);
  onActivated(clearRecordSetSessionIfDetailHost);

  return { clearRecordSetSessionIfDetailHost };
}
