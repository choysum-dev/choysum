// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { onMounted, onUnmounted, ref, type Ref } from 'vue';
import { useAuthStore, DEFAULT_PUBLIC_AUTH_POLICY, type PublicAuthPolicy } from '../stores/auth';

export type UsePublicAuthPolicyOptions = {
  /** Load immediately after mount. Dialogs pass false and refresh when opened. */
  immediate?: boolean;
  /** When set, visibility refresh runs only while this returns true. */
  active?: () => boolean;
};

function canListenWindow(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    typeof window.removeEventListener === 'function'
  );
}

/**
 * Load public auth policy and refresh it when the tab becomes visible.
 * Probe failures keep product defaults from the auth store.
 */
export function usePublicAuthPolicy(opts?: UsePublicAuthPolicyOptions): {
  policy: Ref<PublicAuthPolicy>;
  refresh: (force?: boolean) => Promise<PublicAuthPolicy>;
} {
  const authStore = useAuthStore();
  const policy = ref<PublicAuthPolicy>({ ...DEFAULT_PUBLIC_AUTH_POLICY });

  function isActive(): boolean {
    return opts?.active ? opts.active() : true;
  }

  async function refresh(force = true): Promise<PublicAuthPolicy> {
    const next =
      typeof authStore.loadPublicAuthPolicy === 'function'
        ? await authStore.loadPublicAuthPolicy({ force })
        : { ...DEFAULT_PUBLIC_AUTH_POLICY };
    policy.value = next;
    return next;
  }

  function onDocumentVisible() {
    if (!isActive()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    void refresh(true);
  }

  onMounted(() => {
    if (opts?.immediate !== false && isActive()) {
      void refresh(true);
    }
    if (canListenWindow()) {
      window.addEventListener('visibilitychange', onDocumentVisible);
      window.addEventListener('pageshow', onDocumentVisible);
    }
  });
  onUnmounted(() => {
    if (canListenWindow()) {
      window.removeEventListener('visibilitychange', onDocumentVisible);
      window.removeEventListener('pageshow', onDocumentVisible);
    }
  });

  return { policy, refresh };
}
