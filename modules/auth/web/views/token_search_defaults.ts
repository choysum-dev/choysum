// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { onActivated, ref, watch, type Ref } from 'vue';
import { useRoute } from 'vue-router';
import type { NamedFilter } from '@/web/web/query/types';
import type Token from '@/auth/service/models/token';
import {
  buildSelectedDefaultFilterGroups,
  userClearedDefaultFilters,
} from '@/web/web/query/utils/search/initialQueryState';
import {
  decodeForcedCondition,
  FORCED_QUERY_KEY,
} from '@/web/web/navigation/forcedConditionQuery';
import { createTranslate } from '@/web/web/i18n';

type TranslateFn = (msgid: string) => string;

const { _t: tokenNotRevokedTranslate } = createTranslate('auth', {
  path: 'web/views/token_search_defaults',
  location: 'tokenNotRevokedDefaultFilter',
});

/** Match Not Revoked presets by query shape (name is i18n). */
function isNotRevokedFilterQuery(query: unknown): boolean {
  return (
    Array.isArray(query) &&
    query.length >= 3 &&
    query[0] === 'Revoked' &&
    query[1] === '=' &&
    query[2] === false
  );
}

/** Default Access Tokens collection filter: active (not revoked) only. Clearable in Search. */
export function tokenNotRevokedDefaultFilter(_t: TranslateFn = tokenNotRevokedTranslate): NamedFilter<Token> {
  return {
    name: _t('Not Revoked'),
    query: ['Revoked', '=', false],
    selected: true,
  };
}

type TokenQueryState = {
  defaultFilters?: NamedFilter<Token>[];
  appliedFilters?: unknown[];
  userClearedDefaultFilters?: boolean;
};

export type EnsureTokenDefaultFiltersOptions = {
  /**
   * True when opened via related-collection navigation (`route.query.condition`).
   * Re-applies the Not Revoked chip even if the user cleared it earlier on this
   * shared store (Form stat count must match the list again).
   */
  relatedCollectionEntry?: boolean;
  /** Session Form pins one JTI; drop stale Not Revoked so revoked tokens stay visible. */
  tokenIdPinnedEntry?: boolean;
};

function deselectNotRevokedInDefaultFilters(qs: TokenQueryState): void {
  if (!Array.isArray(qs.defaultFilters)) return;
  qs.defaultFilters = qs.defaultFilters.map(filter => {
    if (filter && isNotRevokedFilterQuery(filter.query)) {
      return { ...filter, selected: false };
    }
    return filter;
  });
}

export function stripNotRevokedFromAppliedFilters(qs: TokenQueryState): void {
  const applied = qs.appliedFilters;
  if (!Array.isArray(applied) || applied.length === 0) return;
  const next = applied
    .map(group => {
      if (!group || typeof group !== 'object') return group;
      const children = (group as { children?: unknown }).children;
      if (!Array.isArray(children)) return group;
      const filtered = children.filter(child => {
        if (!child || typeof child !== 'object') return true;
        const cond = child as { field?: unknown; operator?: unknown; value?: unknown };
        return !(cond.field === 'Revoked' && cond.operator === '=' && cond.value === false);
      });
      if (filtered.length === 0) return null;
      return { ...(group as object), children: filtered };
    })
    .filter((g): g is NonNullable<typeof g> => g != null);
  qs.appliedFilters = next as TokenQueryState['appliedFilters'];
}

/** True when the route carries a platform hard `condition` (e.g. UserId from User Form). */
export function isTokenRelatedCollectionEntry(
  query: Record<string, unknown> | null | undefined,
): boolean {
  return decodeForcedCondition(query) != null;
}

/**
 * Session Form → Token list pins a single JTI via TokenId=.
 * That target may already be revoked; do not force the Not Revoked chip back on.
 */
export function isTokenIdPinnedRelatedEntry(
  query: Record<string, unknown> | null | undefined,
): boolean {
  const cond = decodeForcedCondition(query);
  return (
    Array.isArray(cond) &&
    cond.length >= 3 &&
    cond[0] === 'TokenId' &&
    cond[1] === '=' &&
    String(cond[2] ?? '').trim() !== ''
  );
}

/** User Form (and similar) related entry that should re-apply Not Revoked for count parity. */
export function shouldRestoreTokenNotRevokedOnRelatedEntry(
  query: Record<string, unknown> | null | undefined,
): boolean {
  return isTokenRelatedCollectionEntry(query) && !isTokenIdPinnedRelatedEntry(query);
}

/** True when applied Search groups already include Revoked=false. */
export function appliedIncludesNotRevoked(qs: TokenQueryState | null | undefined): boolean {
  const applied = qs?.appliedFilters;
  if (!Array.isArray(applied) || applied.length === 0) return false;
  for (const g of applied) {
    if (!g || typeof g !== 'object') continue;
    const children = (g as { children?: unknown }).children;
    if (!Array.isArray(children)) continue;
    for (const c of children) {
      if (!c || typeof c !== 'object') continue;
      const cond = c as { field?: unknown; operator?: unknown; value?: unknown };
      if (cond.field === 'Revoked' && cond.operator === '=' && cond.value === false) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Related-collection re-entry must remount Search when the shared store no longer
 * carries the Not Revoked chip (cleared or empty).
 */
export function tokenRelatedDefaultsNeedUiRemount(
  qs: TokenQueryState | null | undefined,
): boolean {
  if (!qs) return true;
  return userClearedDefaultFilters(qs) || !appliedIncludesNotRevoked(qs);
}

function ensureNotRevokedPreset(qs: TokenQueryState, _t: TranslateFn = tokenNotRevokedTranslate): NamedFilter<Token>[] {
  const preset = tokenNotRevokedDefaultFilter(_t);
  const existing = Array.isArray(qs.defaultFilters) ? qs.defaultFilters.slice() : [];
  const hasNotRevoked = existing.some((f) => f && isNotRevokedFilterQuery(f.query));
  if (!hasNotRevoked) {
    existing.unshift(preset);
  } else {
    for (let i = 0; i < existing.length; i++) {
      const f = existing[i];
      if (f && isNotRevokedFilterQuery(f.query)) {
        existing[i] = { ...f, name: preset.name, query: preset.query };
      }
    }
  }
  qs.defaultFilters = existing;
  return existing;
}

/**
 * Ensure Token List/Kanban/Chart expose the clearable "Not Revoked" default.
 * Menu entry respects userClearedDefaultFilters; related-collection entry resets it.
 */
export function ensureTokenDefaultFilters(
  store: { state?: { queryState?: TokenQueryState } } | null | undefined,
  _t: TranslateFn = tokenNotRevokedTranslate,
  opts?: EnsureTokenDefaultFiltersOptions,
): void {
  const qs = store?.state?.queryState;
  if (!qs) return;

  ensureNotRevokedPreset(qs, _t);

  if (opts?.tokenIdPinnedEntry) {
    stripNotRevokedFromAppliedFilters(qs);
    deselectNotRevokedInDefaultFilters(qs);
    qs.appliedFilters = Array.isArray(qs.appliedFilters) ? qs.appliedFilters : [];
    return;
  }

  if (opts?.relatedCollectionEntry) {
    // Fresh Form → list intent: restore defaults so the chip matches Form O2M counts.
    qs.userClearedDefaultFilters = undefined;
    qs.appliedFilters = buildSelectedDefaultFilterGroups(
      qs.defaultFilters,
    ) as TokenQueryState['appliedFilters'];
    return;
  }

  if (userClearedDefaultFilters(qs)) return;
  const applied = qs.appliedFilters;
  if (Array.isArray(applied) && applied.length > 0) return;
  qs.appliedFilters = buildSelectedDefaultFilterGroups(
    qs.defaultFilters,
  ) as TokenQueryState['appliedFilters'];
}

type TokenDefaultsStore = { state?: { queryState?: TokenQueryState } } | null | undefined;

/**
 * Keep Token collection defaults in sync with menu vs related-collection entry.
 * Bumps `searchRemountKey` when related entry restores a cleared Not Revoked chip
 * so KeepAlive Search remounts and re-reads appliedFilters.
 */
export function useTokenCollectionSearchDefaults(
  store: TokenDefaultsStore,
  _t: TranslateFn = tokenNotRevokedTranslate,
): { searchRemountKey: Ref<number> } {
  const route = useRoute();
  const searchRemountKey = ref(0);

  function sync() {
    const routeQuery = route.query as Record<string, unknown>;
    const tokenIdPin = isTokenIdPinnedRelatedEntry(routeQuery);
    const restoreNotRevoked = shouldRestoreTokenNotRevokedOnRelatedEntry(routeQuery);
    const qs = store?.state?.queryState;
    const needRemount =
      (restoreNotRevoked && tokenRelatedDefaultsNeedUiRemount(qs)) ||
      (tokenIdPin && appliedIncludesNotRevoked(qs));
    ensureTokenDefaultFilters(store, _t, {
      relatedCollectionEntry: restoreNotRevoked,
      tokenIdPinnedEntry: tokenIdPin,
    });
    if (needRemount) {
      searchRemountKey.value += 1;
    }
  }

  sync();
  watch(
    () => route.query[FORCED_QUERY_KEY],
    () => {
      sync();
    },
  );
  onActivated(() => {
    sync();
  });

  return { searchRemountKey };
}
