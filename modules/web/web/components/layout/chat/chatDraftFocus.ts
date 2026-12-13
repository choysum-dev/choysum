// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

export function resolveChatDraftFocusable(
  raw: unknown,
  scopeRoot: HTMLElement | null,
): HTMLElement | null {
  const host = raw && typeof raw === 'object' && '$el' in raw ? (raw as { $el?: unknown }).$el : raw;
  const tag =
    host && typeof host === 'object' ? String((host as { tagName?: unknown }).tagName || '').toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return host as HTMLElement;
  const el = host && typeof host === 'object' && 'querySelector' in host ? (host as HTMLElement) : null;
  return (
    (el?.querySelector?.('textarea') as HTMLElement | null) ||
    (el?.querySelector?.('input') as HTMLElement | null) ||
    (scopeRoot?.querySelector?.('textarea') as HTMLElement | null) ||
    (scopeRoot?.querySelector?.('input') as HTMLElement | null)
  );
}