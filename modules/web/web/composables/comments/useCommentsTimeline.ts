// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, inject, ref, watch, type InjectionKey, type Ref } from 'vue';
import {
  useReactiveCollaborationCaps,
  type CollaborationCaps,
} from '@/web/web/platform/collaborationCaps';
import type {
  CommentMessageRow,
  CommentsTimelineEntry,
} from './commentsTypes';
import { getMessageStore, getRecordEventStore, type CommentsSearchByRecordOptions } from './commentsStores';
import {
  compareCommentsTimelineEntries,
  mergeCommentsTimeline,
  parseCommentsTimestamp,
} from './mergeCommentsTimeline';
import { buildTrackedDisplayOpts } from '@/web/web/components/comments/trackedDisplayOpts';
import { useI18nStore } from '@/web/web/stores/i18nStore';

const MESSAGE_FIELDS = ['Id', 'Type', 'Body', 'AuthorUid', 'CreatedAt'] as const;
const RECORD_EVENT_FIELDS = [
  'Id',
  'FieldName',
  'Type',
  'Action',
  'OldValue',
  'NewValue',
  'ActorId',
  'CreatedAt',
  'ChangeSetId',
] as const;

/** Newest-window page size for Comments SearchByRecord. */
export const COMMENTS_PAGE_SIZE = 40;

export type UseCommentsTimelineDeps = {
  getMessageStore?: typeof getMessageStore;
  getRecordEventStore?: typeof getRecordEventStore;
  /**
   * Explicit caps (unit harness). Omit to use reactive registry caps.
   * Pass a reactive object when the harness mutates caps after mount;
   * a plain object is a fixed snapshot.
   */
  caps?: CollaborationCaps;
  /** Override page size (unit harness). */
  pageSize?: number;
};

/** Optional override for `useCommentsTimeline` (unit harness). */
export type UseCommentsTimelineFn = typeof useCommentsTimeline;
export const UseCommentsTimelineKey: InjectionKey<UseCommentsTimelineFn> = Symbol('UseCommentsTimeline');

/** Resolve injected timeline factory, else the product default. */
export function useInjectedCommentsTimeline(
  model: Ref<string>,
  resId: Ref<string | undefined>,
  deps?: UseCommentsTimelineDeps
): ReturnType<typeof useCommentsTimeline> {
  const override = inject(UseCommentsTimelineKey, null);
  return (override ?? useCommentsTimeline)(model, resId, deps);
}

function messageRowToEntry(row: CommentMessageRow): CommentsTimelineEntry | null {
  const id = String(row?.Id || '').trim();
  let at = parseCommentsTimestamp(row?.CreatedAt);
  // Local Post rows should always land; fall back when CreatedAt is missing in tests/stubs.
  if (at == null && id) at = Date.now();
  if (!id || at == null) return null;
  return {
    kind: 'message',
    id,
    at,
    type: String(row?.Type || 'comment').trim() || 'comment',
    body: String(row?.Body ?? ''),
    authorUid:
      row?.AuthorUid == null || String(row.AuthorUid).trim() === ''
        ? null
        : String(row.AuthorUid).trim(),
  };
}

function upsertTimelineEntry(
  list: CommentsTimelineEntry[],
  entry: CommentsTimelineEntry
): CommentsTimelineEntry[] {
  const next = list.filter(e => !(e.kind === entry.kind && e.id === entry.id));
  next.push(entry);
  next.sort(compareCommentsTimelineEntries);
  return next;
}

function oldestCursorOfKind(
  list: CommentsTimelineEntry[],
  kind: CommentsTimelineEntry['kind']
): { CreatedAt: number; Id: string } | null {
  for (const entry of list) {
    if (entry.kind !== kind) continue;
    const id = String(entry.id || '').trim();
    if (!id || entry.at == null) continue;
    return { CreatedAt: entry.at, Id: id };
  }
  return null;
}

function mergeTimelinePages(
  current: CommentsTimelineEntry[],
  page: CommentsTimelineEntry[]
): CommentsTimelineEntry[] {
  const byKey = new Map<string, CommentsTimelineEntry>();
  for (const entry of current) {
    byKey.set(`${entry.kind}:${entry.id}`, entry);
  }
  for (const entry of page) {
    byKey.set(`${entry.kind}:${entry.id}`, entry);
  }
  return Array.from(byKey.values()).sort(compareCommentsTimelineEntries);
}

/**
 * Comments timeline. Local writes upsert from Post return rows; tip/poll refresh
 * is for other clients / unknown tip ids (SubscribeThread already fans message + audit tips).
 */
export function useCommentsTimeline(
  model: Ref<string>,
  resId: Ref<string | undefined>,
  deps?: UseCommentsTimelineDeps
) {
  const pageSize = Math.max(1, Math.floor(deps?.pageSize ?? COMMENTS_PAGE_SIZE));
  const entries = ref<CommentsTimelineEntry[]>([]);
  const loading = ref(false);
  const loadingMore = ref(false);
  const hasMoreOlder = ref(false);
  const error = ref<string | null>(null);
  const loadMoreError = ref<string | null>(null);
  let refreshGeneration = 0;
  let inFlight: Promise<void> | null = null;
  let trailingRequested = false;
  let hasMoreMessages = false;
  let hasMoreRecordEvents = false;
  let loadMoreInFlight: Promise<void> | null = null;

  const capsRef = deps?.caps
    ? computed(() => deps.caps as CollaborationCaps)
    : useReactiveCollaborationCaps();
  const resolveMessageStore = deps?.getMessageStore ?? getMessageStore;
  const resolveRecordEventStore = deps?.getRecordEventStore ?? getRecordEventStore;
  let messageStore: ReturnType<typeof resolveMessageStore> | null = null;
  let recordEventStore: ReturnType<typeof resolveRecordEventStore> | null = null;

  /** Create stores lazily when the corresponding caps become true. */
  function ensureStores(caps: CollaborationCaps): void {
    if (caps.message && !messageStore) {
      messageStore = resolveMessageStore();
    }
    if (caps.message && caps.audit && !recordEventStore) {
      recordEventStore = resolveRecordEventStore();
    }
  }

  function syncHasMoreOlder(): void {
    hasMoreOlder.value = hasMoreMessages || hasMoreRecordEvents;
  }

  function hasKnownId(knownId: string): boolean {
    const id = String(knownId || '').trim();
    if (!id) return false;
    return entries.value.some(entry => entry.id === id);
  }

  /** Insert/replace a Message row from Post without a full Search refresh. */
  function upsertMessageEntry(row: CommentMessageRow): void {
    const entry = messageRowToEntry(row);
    if (!entry) return;
    entries.value = upsertTimelineEntry(entries.value, entry);
    // An in-flight Search must not leave this upsert behind; request a trailing pass.
    if (inFlight) trailingRequested = true;
  }

  async function resolveDisplayLang(): Promise<string> {
    try {
      return String(useI18nStore().activeLanguage?.code || '').trim();
    } catch {
      return '';
    }
  }

  async function doRefresh(): Promise<void> {
    const generation = ++refreshGeneration;
    const caps = capsRef.value;
    const threadModel = String(model.value || '').trim();
    const threadResId = String(resId.value || '').trim();
    if (!caps.message || !threadModel || !threadResId) {
      entries.value = [];
      error.value = null;
      loadMoreError.value = null;
      loading.value = false;
      loadingMore.value = false;
      hasMoreMessages = false;
      hasMoreRecordEvents = false;
      syncHasMoreOlder();
      return;
    }
    ensureStores(caps);
    if (!messageStore) {
      entries.value = [];
      error.value = null;
      loadMoreError.value = null;
      loading.value = false;
      loadingMore.value = false;
      hasMoreMessages = false;
      hasMoreRecordEvents = false;
      syncHasMoreOlder();
      return;
    }

    loading.value = true;
    loadingMore.value = false;
    error.value = null;
    loadMoreError.value = null;
    try {
      const pageOpts: CommentsSearchByRecordOptions = { limit: pageSize };
      const messagesPromise = messageStore.SearchByRecord(
        threadModel,
        threadResId,
        [...MESSAGE_FIELDS],
        pageOpts
      );
      const recordEventsPromise =
        caps.audit && recordEventStore
          ? recordEventStore.SearchByRecord(threadModel, threadResId, [...RECORD_EVENT_FIELDS], pageOpts)
          : Promise.resolve([]);
      const [messages, recordEvents] = await Promise.all([messagesPromise, recordEventsPromise]);
      if (generation !== refreshGeneration) return;
      const lang = await resolveDisplayLang();
      const displayOpts = await buildTrackedDisplayOpts(threadModel, recordEvents, lang);
      if (generation !== refreshGeneration) return;
      entries.value = mergeCommentsTimeline(messages, recordEvents, displayOpts);
      hasMoreMessages = messages.length >= pageSize;
      hasMoreRecordEvents = caps.audit ? recordEvents.length >= pageSize : false;
      syncHasMoreOlder();
    } catch (err) {
      if (generation !== refreshGeneration) return;
      // Keep local upserts / prior rows visible when Search fails.
      error.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (generation === refreshGeneration) loading.value = false;
    }
  }

  /**
   * Single-flight refresh with one trailing pass so overlapping tip/poll calls
   * share work without dropping a late tip. Pass `force` on model/resId changes so
   * a hung prior Search cannot block the new thread (generation still discards stale results).
   */
  async function refresh(opts?: { force?: boolean }): Promise<void> {
    if (inFlight && !opts?.force) {
      trailingRequested = true;
      return inFlight;
    }
    if (opts?.force) {
      // Invalidate in-flight Search results before yielding so a queued
      // continuation for the previous thread cannot write entries.
      refreshGeneration += 1;
      // Drop previous-thread rows immediately; tip-refresh failures still keep
      // current-thread entries because they call refresh() without force.
      entries.value = [];
      error.value = null;
      loadMoreError.value = null;
      loadingMore.value = false;
      hasMoreMessages = false;
      hasMoreRecordEvents = false;
      syncHasMoreOlder();
    }
    let flight!: Promise<void>;
    const run = async () => {
      // Yield so inFlight is assigned before the trailing guard is evaluated.
      await Promise.resolve();
      do {
        trailingRequested = false;
        await doRefresh();
        // Only the flight currently referenced by inFlight may start trailing work.
      } while (trailingRequested && inFlight === flight);
    };
    flight = run();
    inFlight = flight;
    try {
      await flight;
    } finally {
      if (inFlight === flight) inFlight = null;
    }
  }

  /**
   * Tip-driven refresh: skip when tip entity id is already on the timeline
   * (local Post upsert). Empty knownId always refreshes.
   */
  async function refreshUnlessKnown(knownId?: string | null): Promise<void> {
    const id = String(knownId || '').trim();
    if (id && hasKnownId(id)) return;
    await refresh();
  }

  /** Prepend an older page for each stream that still has more history. */
  async function loadMoreOlder(): Promise<void> {
    if (loadingMore.value || loading.value || !hasMoreOlder.value) return;
    if (loadMoreInFlight) return loadMoreInFlight;

    const caps = capsRef.value;
    const threadModel = String(model.value || '').trim();
    const threadResId = String(resId.value || '').trim();
    if (!caps.message || !threadModel || !threadResId || !messageStore) return;

    const generation = refreshGeneration;
    const messageBefore = hasMoreMessages ? oldestCursorOfKind(entries.value, 'message') : null;
    const recordEventBefore =
      hasMoreRecordEvents && caps.audit ? oldestCursorOfKind(entries.value, 'recordEvent') : null;
    if (!messageBefore && !recordEventBefore) {
      hasMoreMessages = false;
      hasMoreRecordEvents = false;
      syncHasMoreOlder();
      return;
    }

    loadingMore.value = true;
    loadMoreError.value = null;
    const run = async () => {
      try {
        ensureStores(caps);
        const messagesPromise =
          messageBefore != null
            ? messageStore!.SearchByRecord(threadModel, threadResId, [...MESSAGE_FIELDS], {
                limit: pageSize,
                before: messageBefore,
              })
            : Promise.resolve([]);
        const recordEventsPromise =
          recordEventBefore != null && recordEventStore
            ? recordEventStore.SearchByRecord(threadModel, threadResId, [...RECORD_EVENT_FIELDS], {
                limit: pageSize,
                before: recordEventBefore,
              })
            : Promise.resolve([]);
        const [messages, recordEvents] = await Promise.all([messagesPromise, recordEventsPromise]);
        if (generation !== refreshGeneration) return;
        const lang = await resolveDisplayLang();
        const displayOpts = await buildTrackedDisplayOpts(threadModel, recordEvents, lang);
        if (generation !== refreshGeneration) return;
        const page = mergeCommentsTimeline(messages, recordEvents, displayOpts);
        entries.value = mergeTimelinePages(entries.value, page);
        if (messageBefore != null) {
          hasMoreMessages = messages.length >= pageSize;
        }
        if (recordEventBefore != null) {
          hasMoreRecordEvents = recordEvents.length >= pageSize;
        }
        syncHasMoreOlder();
      } catch (err) {
        if (generation !== refreshGeneration) return;
        // Keep the existing timeline visible; surface failure next to load-more.
        loadMoreError.value = err instanceof Error ? err.message : String(err);
      } finally {
        // Always clear even if a concurrent refresh bumped generation, so the
        // load-more control cannot stay stuck disabled.
        loadingMore.value = false;
      }
    };
    loadMoreInFlight = run();
    try {
      await loadMoreInFlight;
    } finally {
      loadMoreInFlight = null;
    }
  }

  watch(
    [model, resId, () => capsRef.value.message, () => capsRef.value.audit],
    () => {
      void refresh({ force: true });
    },
    { immediate: true }
  );

  return {
    entries,
    loading,
    loadingMore,
    hasMoreOlder,
    error,
    loadMoreError,
    refresh,
    refreshUnlessKnown,
    loadMoreOlder,
    upsertMessageEntry,
  };
}
