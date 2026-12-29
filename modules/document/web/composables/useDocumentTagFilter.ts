// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref, unref, watch, type MaybeRef, type Ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { condition, type QueryCondition } from '@/core/service/api/query';
import { createModelStore } from '@/web/web/stores/registry';
import { normalizeChoyViewRoutePath } from '@/web/web/composables/useChoyViewRouteSwitch';
import { ChoyMessage } from '@/web';
import { createTranslate } from '@/web/web/i18n';

const { _t } = createTranslate('document', { scope: 'web/composables/useDocumentTagFilter' });

export type DocumentTagOption = { Id: string; Name: string };

const NO_MATCH_ID = '__document_tag_filter_none__';
const TAG_SEARCH_LIMIT = 20;
const TAG_JOIN_PAGE = 500;

export type DocumentTagFilterOptions = {
  /** When false, the list ignores and clears `query.tag`. */
  enabled?: MaybeRef<boolean>;
};

function tagFilterEnabled(enabled?: MaybeRef<boolean>): boolean {
  return enabled == null ? true : Boolean(unref(enabled));
}

function refId(value: unknown): string {
  if (value && typeof value === 'object') return String((value as { Id?: unknown }).Id || '').trim();
  return String(value || '').trim();
}

function uniqueIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const raw of ids) {
    const id = String(raw || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  return next;
}

function mapTagRows(rows: unknown): DocumentTagOption[] {
  return (Array.isArray(rows) ? rows : [])
    .map((row: any) => ({
      Id: String(row?.Id || '').trim(),
      Name: String(row?.Name || '').trim(),
    }))
    .filter(row => row.Id);
}

/** Tag filter for the Documents list, stored in `query.tag`. */
export function useDocumentTagFilter(options?: DocumentTagFilterOptions) {
  const route = useRoute();
  const router = useRouter();
  const ownerPath = normalizeChoyViewRoutePath(String(route.path || ''));
  const selectedTagIds = ref<string[]>(tagFilterEnabled(options?.enabled) ? queryTagIds() : []);
  const selectedTags = ref<DocumentTagOption[]>([]);
  const tagSuggestions = ref<DocumentTagOption[]>([]);
  const matchingDocumentIds: Ref<string[] | null> = ref(null);
  const matchReady = ref(false);
  let matchSeq = 0;
  let searchSeq = 0;
  let resolveSeq = 0;

  const tagCondition = computed((): QueryCondition<any> | undefined => {
    if (!tagFilterEnabled(options?.enabled) || !selectedTagIds.value.length) return undefined;
    if (!matchReady.value) return condition({ And: [['Id', 'in', [NO_MATCH_ID]]] });
    const ids = matchingDocumentIds.value;
    if (!ids) return condition({ And: [['Id', 'in', [NO_MATCH_ID]]] });
    return condition({ And: [['Id', 'in', ids.length ? ids : [NO_MATCH_ID]]] });
  });

  function isOwnerRoute(): boolean {
    return normalizeChoyViewRoutePath(String(route.path || '')) === ownerPath;
  }

  function isFilterActive(): boolean {
    return isOwnerRoute() && tagFilterEnabled(options?.enabled);
  }

  function clearTagQuery(): void {
    if (!isOwnerRoute()) return;
    if (!queryTagIds().length) return;
    const next = { ...(route.query as Record<string, unknown>) };
    delete next.tag;
    void router.replace({ path: route.path, query: next as any });
  }

  function queryTagIds(): string[] {
    const raw = route.query.tag;
    const parts = Array.isArray(raw) ? raw : [raw];
    return uniqueIds(parts.flatMap(value => String(value || '').split(',')));
  }

  function queryTagValue(): string {
    return selectedTagIds.value.join(',');
  }

  function syncTagQuery(): void {
    if (!isFilterActive()) return;
    const want = queryTagValue();
    if (queryTagIds().join(',') === want) return;
    const next = { ...(route.query as Record<string, unknown>) };
    if (!want) delete next.tag;
    else next.tag = want;
    void router.replace({ path: route.path, query: next as any });
  }

  async function resolveSelectedTags(ids: string[]): Promise<void> {
    const seq = ++resolveSeq;
    if (!ids.length) {
      selectedTags.value = [];
      return;
    }
    const known = new Map(selectedTags.value.map(tag => [tag.Id, tag]));
    for (const tag of tagSuggestions.value) known.set(tag.Id, tag);
    try {
      const store = createModelStore('document.Tag');
      const rows = await store.Search(condition({ And: [['Id', 'in', ids]] }), {
        fields: ['Id', 'Name'],
        limit: ids.length,
      } as any);
      if (seq !== resolveSeq) return;
      for (const tag of mapTagRows(rows)) known.set(tag.Id, tag);
    } catch {
      if (seq !== resolveSeq) return;
    }
    if (seq !== resolveSeq) return;
    selectedTags.value = ids.map(id => known.get(id) || { Id: id, Name: id });
  }

  async function searchTags(keyword = ''): Promise<void> {
    const seq = ++searchSeq;
    const query = String(keyword || '').trim();
    try {
      const store = createModelStore('document.Tag');
      const domain = query ? condition({ And: [['Name', 'ilike', `%${query}%`]] }) : [];
      const rows = await store.Search(domain as any, {
        fields: ['Id', 'Name'],
        limit: TAG_SEARCH_LIMIT,
      } as any);
      if (seq !== searchSeq) return;
      const selected = new Set(selectedTagIds.value);
      tagSuggestions.value = mapTagRows(rows).filter(tag => !selected.has(tag.Id));
    } catch {
      if (seq !== searchSeq) return;
      tagSuggestions.value = [];
    }
  }

  async function loadMatchingDocuments(tagIds: string[]): Promise<void> {
    const ids = uniqueIds(tagIds);
    const seq = ++matchSeq;
    if (!ids.length) {
      matchingDocumentIds.value = null;
      matchReady.value = false;
      return;
    }
    try {
      const store = createModelStore('document.DocumentTag');
      const rows: unknown[] = [];
      for (let offset = 0; ; offset += TAG_JOIN_PAGE) {
        const page = await store.Search(condition({ And: [['TagId', 'in', ids]] }), {
          fields: ['DocumentId', 'TagId'],
          limit: TAG_JOIN_PAGE,
          offset,
        } as any);
        if (seq !== matchSeq) return;
        const list = Array.isArray(page) ? page : [];
        rows.push(...list);
        if (list.length < TAG_JOIN_PAGE) break;
      }
      const hits = new Map<string, Set<string>>();
      for (const row of rows) {
        const documentId = refId((row as any)?.DocumentId);
        const tagId = refId((row as any)?.TagId);
        if (!documentId || !tagId) continue;
        const owned = hits.get(documentId) || new Set<string>();
        owned.add(tagId);
        hits.set(documentId, owned);
      }
      matchingDocumentIds.value = [...hits.entries()]
        .filter(([, owned]) => ids.every(id => owned.has(id)))
        .map(([documentId]) => documentId);
      matchReady.value = true;
    } catch {
      if (seq !== matchSeq) return;
      if (!Array.isArray(matchingDocumentIds.value)) {
        matchingDocumentIds.value = [];
      }
      matchReady.value = true;
      ChoyMessage.error(_t('Tag filter failed'));
    }
  }

  function setSelectedTagIds(ids: string[]): void {
    selectedTagIds.value = uniqueIds(ids);
  }

  function addTag(id: string, name = ''): void {
    const next = String(id || '').trim();
    if (!next || selectedTagIds.value.includes(next)) return;
    if (name) {
      selectedTags.value = [...selectedTags.value.filter(tag => tag.Id !== next), { Id: next, Name: name }];
    }
    setSelectedTagIds([...selectedTagIds.value, next]);
  }

  function removeTag(id: string): void {
    const next = String(id || '').trim();
    if (!next) return;
    setSelectedTagIds(selectedTagIds.value.filter(tagId => tagId !== next));
  }

  function selectTag(id: string): void {
    const next = String(id || '').trim();
    if (!next) {
      setSelectedTagIds([]);
      return;
    }
    addTag(next);
  }

  watch(
    [selectedTagIds, () => tagFilterEnabled(options?.enabled)],
    ([ids]) => {
      if (!isOwnerRoute()) return;
      if (!tagFilterEnabled(options?.enabled)) {
        if (selectedTagIds.value.length) selectedTagIds.value = [];
        selectedTags.value = [];
        matchingDocumentIds.value = null;
        matchReady.value = false;
        tagSuggestions.value = [];
        clearTagQuery();
        return;
      }
      syncTagQuery();
      void resolveSelectedTags(ids);
      void loadMatchingDocuments(ids);
      const selected = new Set(ids);
      tagSuggestions.value = tagSuggestions.value.filter(tag => !selected.has(tag.Id));
    },
    { immediate: true },
  );

  watch(
    () => queryTagIds().join(','),
    value => {
      if (!isFilterActive()) return;
      if (selectedTagIds.value.join(',') !== value) selectedTagIds.value = queryTagIds();
    },
  );

  return {
    selectedTagIds,
    selectedTags,
    tagSuggestions,
    tagCondition,
    addTag,
    removeTag,
    selectTag,
    searchTags,
  };
}
