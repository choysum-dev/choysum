// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ChoyViewSwitcherOption } from '@/web';

/**
 * Catalog ViewSwitcher options. When route meta has no model (operation deep-link),
 * attach option.to escapes back to the kanban/list collection routes.
 */
export function moduleCatalogViewSwitcherOptions(
  meta: { model?: unknown } | null | undefined,
  labels: { kanban: string; list: string },
): ChoyViewSwitcherOption[] {
  const escape = !String(meta?.model ?? '').trim()
    ? ({
        kanban: '/meta/modules',
        list: '/meta/modules/list',
      } as const)
    : null;
  return [
    {
      value: 'kanban',
      label: labels.kanban,
      ...(escape ? { to: escape.kanban } : {}),
    },
    {
      value: 'list',
      label: labels.list,
      ...(escape ? { to: escape.list } : {}),
    },
  ];
}
