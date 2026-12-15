// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { NamedFilter } from '@/web/web/query/types';
import type Token from '@/auth/service/models/token';

type TranslateFn = (msgid: string) => string;

/** Default Access Tokens collection filter: active (not revoked) only. */
export function tokenNotRevokedDefaultFilter(_t: TranslateFn): NamedFilter<Token> {
  return {
    name: _t('Not Revoked'),
    query: ['Revoked', '=', false],
    selected: true,
  };
}

/**
 * Seed store.queryState.defaultFilters once so List/Kanban/Chart Search
 * apply Revoked=false until the user clears the chip.
 */
export function ensureTokenDefaultFilters(
  store: { state?: { queryState?: { defaultFilters?: NamedFilter<Token>[] } } } | null | undefined,
  _t: TranslateFn,
): void {
  const qs = store?.state?.queryState;
  if (!qs) return;
  if (Array.isArray(qs.defaultFilters) && qs.defaultFilters.length > 0) return;
  qs.defaultFilters = [tokenNotRevokedDefaultFilter(_t)];
}
