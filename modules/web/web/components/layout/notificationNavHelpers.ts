// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { useRoute, useRouter } from 'vue-router';
import type { NotificationRow } from '@/web/web/composables/notifications/useNotifications';
import {
  resolveModelDetailTarget,
  syncModelRouteIndexFromRouter,
} from '@/web/web/navigation/modelRouteIndex';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import { formatUtcIso } from '@/web/web/utils/datetime';
import { requestOpenMessagePanel } from '@/web/web/composables/message-panel/messagePanelBus';

type RouterLike = {
  push: (to: string | Record<string, unknown>) => unknown;
};

type RouteLike = {
  meta?: unknown;
  params?: Record<string, unknown>;
};

/**
 * Resolve vue-router injects when available (product shell); empty when unit mounts omit the plugin.
 */
export function tryResolveVueRouter(
  useRouterFn: typeof useRouter = useRouter,
  useRouteFn: typeof useRoute = useRoute
): { router?: RouterLike; route?: RouteLike } {
  try {
    return { router: useRouterFn() as RouterLike, route: useRouteFn() as RouteLike };
  } catch {
    return {};
  }
}

/** Best-effort MarkRead: swallow errors so navigation can still proceed. */
export async function markNotificationReadBestEffort(
  markRead: (id: string) => Promise<unknown>,
  id: string
): Promise<void> {
  try {
    await markRead(id);
  } catch {
    // Mark-read is best-effort; callers still navigate.
  }
}

/**
 * Open a notification target (Channel → Chat panel, else business Form), then
 * fire-and-forget mark-read. Returns whether a navigation attempt was made.
 */
export function handleNotificationItemClick(args: {
  row: NotificationRow;
  markRead: (id: string) => Promise<unknown>;
  resolveRouter?: typeof tryResolveVueRouter;
}): boolean {
  const { row, markRead, resolveRouter = tryResolveVueRouter } = args;
  if (row.Id == null || String(row.Id).trim() === '') return false;
  const { router, route } = resolveRouter();
  const model = typeof row.Model === 'string' ? row.Model.trim() : '';
  const resId = row.ResId != null ? String(row.ResId).trim() : '';
  const opensChat = model === 'message.Channel' && !!resId;
  const canNavigate = opensChat || !!(router && model && resId);
  if (opensChat) requestOpenMessagePanel({ channelId: resId });
  else openNotificationRecord({ row, router, route });
  if (row.IsRead !== true) {
    void markNotificationReadBestEffort(markRead, String(row.Id));
  }
  return canNavigate;
}

/** Title: BodyPreview when present, else model/resId fallback, else generic. */
export function formatNotificationTitle(
  row: NotificationRow,
  t: (src: string, ...args: unknown[]) => string
): string {
  const preview = row.BodyPreview != null ? String(row.BodyPreview).trim() : '';
  if (preview) return preview;
  const model = typeof row.Model === 'string' ? row.Model.trim() : '';
  const resId = row.ResId != null ? String(row.ResId).trim() : '';
  if (model && resId) {
    return t('Update on %s (%s)', model, resId);
  }
  return t('New notification');
}

/** Meta line: author and/or timestamp. */
export function formatNotificationMeta(row: NotificationRow): string {
  const author = row.AuthorUid != null ? String(row.AuthorUid).trim() : '';
  const when = formatUtcIso(row.CreatedAt, 'YYYY-MM-DD HH:mm') || '';
  if (author && when) return `${author} · ${when}`;
  return author || when;
}

/**
 * Best-effort navigation to the notification's business Form.
 * No-ops when router/model/resId/route target is missing.
 */
export function openNotificationRecord(args: {
  row: NotificationRow;
  router?: RouterLike | null;
  route?: RouteLike | null;
}): void {
  const { row, router, route } = args;
  const model = typeof row.Model === 'string' ? row.Model.trim() : '';
  const resId = row.ResId != null ? String(row.ResId).trim() : '';
  if (!model || !resId || !router) return;
  try {
    syncModelRouteIndexFromRouter(router as any);
    const to = resolveModelDetailTarget(model, { Id: resId }, {
      meta: route?.meta,
      routeParams: route?.params,
    });
    if (to == null) return;
    openRelatedRecord({ router, to: to as string | Record<string, unknown> });
  } catch {
    // Navigation is best-effort; markRead still applies.
  }
}
