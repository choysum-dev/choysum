// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Live Notifications Bell when `count` is omitted; chrome-only badge when `count` is passed (including 0).
 */
export function isChoyNotificationBellLiveMode(count: number | undefined): boolean {
  return count === undefined;
}
