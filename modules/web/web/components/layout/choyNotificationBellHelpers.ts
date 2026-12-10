// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { NotificationRow } from '@/web/web/composables/notifications/useNotifications';
import {
  resolveModelDetailTarget,
  syncModelRouteIndexFromRouter,
} from '@/web/web/navigation/modelRouteIndex';
import { openRelatedRecord } from '@/web/web/navigation/openRelatedRecord';
import { formatUtcIso } from '@/web/web/utils/datetime';

type RouterLike = {
  push: (to: string | Record<string, unknown>) => unknown;
};

type RouteLike = {
  meta?: unknown;
  params?: Record<string, unknown>;
};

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
