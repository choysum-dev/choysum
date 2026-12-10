// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, inject, onScopeDispose, ref, type InjectionKey } from 'vue';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import { onTips as defaultOnTips, subscribeNotifications as defaultSubscribeNotifications } from '@/core/web/tip';
import { getNotificationStore as defaultGetNotificationStore } from '@/web/web/composables/comments/commentsStores';
import type { NotificationRow } from '@/web/web/composables/comments/commentsTypes';

export type { NotificationRow } from '@/web/web/composables/comments/commentsTypes';

const INBOX_FIELDS = [
  'Id',
  'MessageId',
  'Model',
  'ResId',
  'AuthorUid',
  'BodyPreview',
  'IsRead',
  'CreatedAt',
] as const;
const POLL_FALLBACK_MS = 30_000;

export type UseNotificationsDeps = {
  getNotificationStore?: typeof defaultGetNotificationStore;
  onTips?: typeof defaultOnTips;
  subscribeNotifications?: typeof defaultSubscribeNotifications;
  /** Override poll interval (default 30s); tests pass a short value with real timers. */
  pollFallbackMs?: number;
};

/** Optional override for `useNotifications` (unit harness). */
export type UseNotificationsFn = typeof useNotifications;
export const UseNotificationsKey: InjectionKey<UseNotificationsFn> = Symbol('UseNotifications');

/** Resolve injected inbox factory, else the product default. */
export function useInjectedNotifications(
  enabled: () => boolean,
  deps?: UseNotificationsDeps
): ReturnType<typeof useNotifications> {
  const override = inject(UseNotificationsKey, null);
  return (override ?? useNotifications)(enabled, deps);
}

export function useNotifications(enabled: () => boolean, deps?: UseNotificationsDeps) {
  const rows = ref<NotificationRow[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const resolveNotificationStore = deps?.getNotificationStore ?? defaultGetNotificationStore;
  const onTips = deps?.onTips ?? defaultOnTips;
  const subscribeNotifications = deps?.subscribeNotifications ?? defaultSubscribeNotifications;
  const pollFallbackMs = deps?.pollFallbackMs ?? POLL_FALLBACK_MS;
  // Lazy: avoid createStore until an enabled inbox operation needs it.
  let notificationStore: ReturnType<typeof resolveNotificationStore> | undefined;
  /** Create the notification store on first enabled use. */
  const getStore = () => {
    if (!notificationStore) notificationStore = resolveNotificationStore();
    return notificationStore;
  };
  let tipController: AbortController | null = null;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let refreshGeneration = 0;
  let sessionGeneration = 0;

  const unreadCount = computed(() => rows.value.filter(row => row?.IsRead !== true).length);

  async function refresh(): Promise<void> {
    const generation = ++refreshGeneration;
    if (!enabled()) {
      if (generation !== refreshGeneration) return;
      rows.value = [];
      error.value = null;
      loading.value = false;
      return;
    }
    loading.value = true;
    error.value = null;
    try {
      // Silent: background unread sync must not own global bar / slow-hint.
      const nextRows = await runWithLoading({ silent: true }, () =>
        getStore().SearchInbox({ fields: [...INBOX_FIELDS], limit: 20 }),
      );
      if (generation !== refreshGeneration) return;
      rows.value = nextRows;
    } catch (err) {
      if (generation !== refreshGeneration) return;
      rows.value = [];
      error.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (generation === refreshGeneration) loading.value = false;
    }
  }

  async function markRead(notificationId: string): Promise<void> {
    const id = String(notificationId || '').trim();
    if (!id || !enabled()) return;
    try {
      await runWithLoading({ silent: true }, () => getStore().MarkRead([id]));
      await refresh();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }

  async function markAllRead(): Promise<void> {
    if (!enabled()) return;
    try {
      await runWithLoading({ silent: true }, () => getStore().MarkAllRead());
      await refresh();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }

  function stopPollFallback(): void {
    if (pollTimer != null) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  }

  function startPollFallback(): void {
    stopPollFallback();
    pollTimer = setInterval(() => {
      void refresh();
    }, pollFallbackMs);
  }

  function stopTips(): void {
    tipController?.abort();
    tipController = null;
    stopPollFallback();
  }

  async function startTips(): Promise<void> {
    stopTips();
    if (!enabled()) return;
    tipController = new AbortController();
    const signal = tipController.signal;
    try {
      // Do not wrap the stream wait in silent runWithLoading — that would mute
      // unrelated RPCs for the whole tip lifetime. Streaming RPCs skip chrome at
      // the lifecycle layer; refresh() itself is silent.
      await onTips(
        subscribeNotifications(signal),
        async () => {
          await refresh();
        },
        signal,
      );
    } catch {
      // Stream error; fall through to poll fallback when still subscribed.
    } finally {
      if (!signal.aborted) {
        startPollFallback();
      }
    }
  }

  async function activate(): Promise<void> {
    const session = sessionGeneration;
    await refresh();
    if (session !== sessionGeneration || !enabled()) return;
    void startTips();
  }

  function deactivate(): void {
    sessionGeneration += 1;
    refreshGeneration += 1;
    stopTips();
    rows.value = [];
    error.value = null;
    loading.value = false;
  }

  // onScopeDispose works in component setup and standalone effectScope (unit tests).
  onScopeDispose(() => {
    deactivate();
  });

  return {
    rows,
    loading,
    error,
    unreadCount,
    refresh,
    markRead,
    markAllRead,
    activate,
    deactivate,
  };
}
