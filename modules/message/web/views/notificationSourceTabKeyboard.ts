// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { NotificationInboxSourceFilter } from '@/web/web/composables/notifications/useNotifications';

const DEFAULT_ORDER: NotificationInboxSourceFilter[] = ['all', 'comment', 'chat'];

/** Wrapped arrow/home/end navigation across inbox source tabs. */
export function nextSourceTabAfterKey(
  current: NotificationInboxSourceFilter,
  key: string,
  order: readonly NotificationInboxSourceFilter[] = DEFAULT_ORDER
): NotificationInboxSourceFilter | undefined {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return undefined;
  const currentIdx = order.indexOf(current);
  if (currentIdx < 0) return undefined;
  let nextIdx = currentIdx;
  if (key === 'Home') nextIdx = 0;
  else if (key === 'End') nextIdx = order.length - 1;
  else if (key === 'ArrowRight') nextIdx = (currentIdx + 1) % order.length;
  else nextIdx = (currentIdx - 1 + order.length) % order.length;
  const next = order[nextIdx];
  if (!next || next === current) return undefined;
  return next;
}