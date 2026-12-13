// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { inject, onScopeDispose, ref, type InjectionKey, type Ref } from 'vue';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import { onTips as defaultOnTips, subscribeNotifications as defaultSubscribeNotifications } from '@/core/web/tip';
import { getNotificationStore as defaultGetNotificationStore } from '@/web/web/composables/comments/commentsStores';
import type { NotificationRow } from '@/web/web/composables/comments/commentsTypes';
import type { NotificationSource, SearchInboxOptions } from '@/message/service/models/notification';

export type { NotificationRow } from '@/web/web/composables/comments/commentsTypes';

/** Bell list filter: all sources, or a single Notification.Source value. */
export type NotificationInboxSourceFilter = 'all' | NotificationSource;

const INBOX_FIELDS = [
  'Id',
  'MessageId',
  'Model',
  'ResId',
  'AuthorUid',
  'BodyPreview',
  'IsRead',
  'Source',
  'CreatedAt',
] as const;
const INBOX_PAGE_LIMIT = 20;
/** Matches message.Notification SearchInbox server clamp. */
const INBOX_MAX_LIMIT = 200;
const POLL_FALLBACK_MS = 30_000;

export type UseNotificationsDeps = {
  getNotificationStore?: typeof defaultGetNotificationStore;
  onTips?: typeof defaultOnTips;
  subscribeNotifications?: typeof defaultSubscribeNotifications;
  /** Override poll interval (default 30s); tests pass a short value with real timers. */
  pollFallbackMs?: number;
  /** Override page size (default 20); tests may pass a smaller value. */
  pageLimit?: number;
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

function normalizeSourceFilter(value: unknown): NotificationInboxSourceFilter {
  const text = String(value ?? '').trim();
  if (text === 'comment' || text === 'chat') return text;
  return 'all';
}

function buildSearchOptions(
  sourceFilter: NotificationInboxSourceFilter,
  pageLimit: number,
  before?: { CreatedAt: string | number | Date; Id: string }
): SearchInboxOptions {
  const options: SearchInboxOptions = {
    fields: [...INBOX_FIELDS],
    limit: pageLimit,
  };
  if (sourceFilter !== 'all') {
    options.source = sourceFilter;
  }
  if (before) {
    options.before = before;
  }
  return options;
}

function cursorFromRow(row: NotificationRow | undefined): { CreatedAt: string | number | Date; Id: string } | null {
  if (!row) return null;
  const id = String(row.Id || '').trim();
  if (!id || row.CreatedAt == null || row.CreatedAt === '') return null;
  return { CreatedAt: row.CreatedAt as string | number | Date, Id: id };
}

function appendUniqueRows(existing: NotificationRow[], next: NotificationRow[]): NotificationRow[] {
  if (next.length === 0) return existing;
  const seen = new Set(existing.map(row => String(row.Id || '').trim()).filter(Boolean));
  const merged = existing.slice();
  for (const row of next) {
    const id = String(row.Id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push(row);
  }
  return merged;
}

export function useNotifications(enabled: () => boolean, deps?: UseNotificationsDeps) {
  const rows = ref<NotificationRow[]>([]);
  const loading = ref(false);
  const loadingMore = ref(false);
  const hasMore = ref(false);
  const error = ref<string | null>(null);
  const loadMoreError = ref<string | null>(null);
  const sourceFilter: Ref<NotificationInboxSourceFilter> = ref('all');
  /** Unfiltered unread total for the bell badge (independent of source tabs). */
  const unreadCount = ref(0);
  const resolveNotificationStore = deps?.getNotificationStore ?? defaultGetNotificationStore;
  const onTips = deps?.onTips ?? defaultOnTips;
  const subscribeNotifications = deps?.subscribeNotifications ?? defaultSubscribeNotifications;
  const pollFallbackMs = deps?.pollFallbackMs ?? POLL_FALLBACK_MS;
  const pageLimit = deps?.pageLimit && deps.pageLimit > 0 ? deps.pageLimit : INBOX_PAGE_LIMIT;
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

  async function refreshUnreadBadge(generation: number): Promise<void> {
    if (!enabled()) {
      if (generation === refreshGeneration) unreadCount.value = 0;
      return;
    }
    try {
      const unread = await runWithLoading({ silent: true }, () =>
        getStore().SearchInbox({
          unreadOnly: true,
          fields: ['Id'],
          limit: INBOX_MAX_LIMIT,
        })
      );
      if (generation !== refreshGeneration) return;
      unreadCount.value = unread.length;
    } catch {
      // Keep the last known badge count when the badge query fails.
    }
  }

  /**
   * Reload the inbox list.
   * `reset` (default) fetches one page; `preserve` keeps the already-loaded window
   * for tip/poll sync so loadMore pages are not discarded.
   */
  async function refresh(opts?: { mode?: 'reset' | 'preserve' }): Promise<void> {
    const generation = ++refreshGeneration;
    const mode = opts?.mode ?? 'reset';
    if (!enabled()) {
      if (generation !== refreshGeneration) return;
      rows.value = [];
      hasMore.value = false;
      error.value = null;
      loadMoreError.value = null;
      loading.value = false;
      loadingMore.value = false;
      await refreshUnreadBadge(generation);
      return;
    }
    loading.value = true;
    loadingMore.value = false;
    error.value = null;
    loadMoreError.value = null;
    const fetchLimit =
      mode === 'preserve'
        ? Math.min(Math.max(pageLimit, rows.value.length || pageLimit), INBOX_MAX_LIMIT)
        : pageLimit;
    try {
      // Silent: background unread sync must not own global bar / slow-hint.
      const nextRows = await runWithLoading({ silent: true }, () =>
        getStore().SearchInbox(buildSearchOptions(sourceFilter.value, fetchLimit))
      );
      if (generation !== refreshGeneration) return;
      rows.value = nextRows;
      hasMore.value = nextRows.length >= fetchLimit;
    } catch (err) {
      if (generation !== refreshGeneration) return;
      rows.value = [];
      hasMore.value = false;
      error.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (generation === refreshGeneration) loading.value = false;
    }
    await refreshUnreadBadge(generation);
  }

  async function loadMore(): Promise<void> {
    if (!enabled() || loading.value || loadingMore.value || !hasMore.value) return;
    const before = cursorFromRow(rows.value[rows.value.length - 1]);
    if (!before) {
      hasMore.value = false;
      return;
    }
    const generation = ++refreshGeneration;
    loadingMore.value = true;
    loadMoreError.value = null;
    try {
      const nextRows = await runWithLoading({ silent: true }, () =>
        getStore().SearchInbox(buildSearchOptions(sourceFilter.value, pageLimit, before))
      );
      if (generation !== refreshGeneration) return;
      rows.value = appendUniqueRows(rows.value, nextRows);
      hasMore.value = nextRows.length >= pageLimit;
    } catch (err) {
      if (generation !== refreshGeneration) return;
      loadMoreError.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (generation === refreshGeneration) loadingMore.value = false;
    }
  }

  async function setSourceFilter(next: NotificationInboxSourceFilter): Promise<void> {
    const normalized = normalizeSourceFilter(next);
    if (sourceFilter.value === normalized) return;
    sourceFilter.value = normalized;
    await refresh({ mode: 'reset' });
  }

  async function markRead(notificationId: string): Promise<void> {
    const id = String(notificationId || '').trim();
    if (!id || !enabled()) return;
    try {
      await runWithLoading({ silent: true }, () => getStore().MarkRead([id]));
      await refresh({ mode: 'reset' });
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }

  async function markAllRead(): Promise<void> {
    if (!enabled()) return;
    try {
      await runWithLoading({ silent: true }, () => getStore().MarkAllRead());
      await refresh({ mode: 'reset' });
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
      void refresh({ mode: 'preserve' });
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
          await refresh({ mode: 'preserve' });
        },
        signal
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
    await refresh({ mode: 'reset' });
    if (session !== sessionGeneration || !enabled()) return;
    void startTips();
  }

  function deactivate(): void {
    sessionGeneration += 1;
    refreshGeneration += 1;
    stopTips();
    rows.value = [];
    hasMore.value = false;
    error.value = null;
    loadMoreError.value = null;
    unreadCount.value = 0;
    loading.value = false;
    loadingMore.value = false;
  }

  // onScopeDispose works in component setup and standalone effectScope (unit tests).
  onScopeDispose(() => {
    deactivate();
  });

  return {
    rows,
    loading,
    loadingMore,
    hasMore,
    error,
    loadMoreError,
    sourceFilter,
    unreadCount,
    refresh,
    loadMore,
    setSourceFilter,
    markRead,
    markAllRead,
    activate,
    deactivate,
  };
}
