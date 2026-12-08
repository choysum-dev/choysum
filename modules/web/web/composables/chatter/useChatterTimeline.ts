// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, inject, ref, watch, type InjectionKey, type Ref } from 'vue';
import {
  useReactiveCollaborationCaps,
  type CollaborationCaps,
} from '@/web/web/platform/collaborationCaps';
import type {
  ChatterMessageRow,
  ChatterTimelineEntry,
} from './chatterTypes';
import { getMessageStore, getRecordEventStore } from './chatterStores';
import {
  compareChatterTimelineEntries,
  mergeChatterTimeline,
  parseChatterTimestamp,
} from './mergeChatterTimeline';
import { buildTrackedDisplayOpts } from '@/web/web/components/chatter/trackedDisplayOpts';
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

export type UseChatterTimelineDeps = {
  getMessageStore?: typeof getMessageStore;
  getRecordEventStore?: typeof getRecordEventStore;
  /**
   * Explicit caps (unit harness). Omit to use reactive registry caps.
   * Pass a reactive object when the harness mutates caps after mount;
   * a plain object is a fixed snapshot.
   */
  caps?: CollaborationCaps;
};

/** Optional override for `useChatterTimeline` (unit harness). */
export type UseChatterTimelineFn = typeof useChatterTimeline;
export const UseChatterTimelineKey: InjectionKey<UseChatterTimelineFn> = Symbol('UseChatterTimeline');

/** Resolve injected timeline factory, else the product default. */
export function useInjectedChatterTimeline(
  model: Ref<string>,
  resId: Ref<string | undefined>,
  deps?: UseChatterTimelineDeps
): ReturnType<typeof useChatterTimeline> {
  const override = inject(UseChatterTimelineKey, null);
  return (override ?? useChatterTimeline)(model, resId, deps);
}

function messageRowToEntry(row: ChatterMessageRow): ChatterTimelineEntry | null {
  const id = String(row?.Id || '').trim();
  let at = parseChatterTimestamp(row?.CreatedAt);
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
  list: ChatterTimelineEntry[],
  entry: ChatterTimelineEntry
): ChatterTimelineEntry[] {
  const next = list.filter(e => !(e.kind === entry.kind && e.id === entry.id));
  next.push(entry);
  next.sort(compareChatterTimelineEntries);
  return next;
}

/**
 * Chatter timeline. Local writes upsert from Post return rows; tip/poll refresh
 * is for other clients / unknown tip ids (SubscribeThread already fans message + audit tips).
 */
export function useChatterTimeline(
  model: Ref<string>,
  resId: Ref<string | undefined>,
  deps?: UseChatterTimelineDeps
) {
  const entries = ref<ChatterTimelineEntry[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);
  let refreshGeneration = 0;
  let inFlight: Promise<void> | null = null;
  let trailingRequested = false;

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

  function hasKnownId(knownId: string): boolean {
    const id = String(knownId || '').trim();
    if (!id) return false;
    return entries.value.some(entry => entry.id === id);
  }

  /** Insert/replace a Message row from Post without a full Search refresh. */
  function upsertMessageEntry(row: ChatterMessageRow): void {
    const entry = messageRowToEntry(row);
    if (!entry) return;
    entries.value = upsertTimelineEntry(entries.value, entry);
    // An in-flight Search must not leave this upsert behind; request a trailing pass.
    if (inFlight) trailingRequested = true;
  }

  async function doRefresh(): Promise<void> {
    const generation = ++refreshGeneration;
    const caps = capsRef.value;
    const threadModel = String(model.value || '').trim();
    const threadResId = String(resId.value || '').trim();
    if (!caps.message || !threadModel || !threadResId) {
      entries.value = [];
      error.value = null;
      loading.value = false;
      return;
    }
    ensureStores(caps);
    if (!messageStore) {
      entries.value = [];
      error.value = null;
      loading.value = false;
      return;
    }

    loading.value = true;
    error.value = null;
    try {
      const messagesPromise = messageStore.SearchByRecord(threadModel, threadResId, [...MESSAGE_FIELDS]);
      const recordEventsPromise =
        caps.audit && recordEventStore
          ? recordEventStore.SearchByRecord(threadModel, threadResId, [...RECORD_EVENT_FIELDS])
          : Promise.resolve([]);
      const [messages, recordEvents] = await Promise.all([messagesPromise, recordEventsPromise]);
      if (generation !== refreshGeneration) return;
      let lang = '';
      try {
        lang = String(useI18nStore().activeLanguage?.code || '').trim();
      } catch {
        lang = '';
      }
      const displayOpts = await buildTrackedDisplayOpts(threadModel, recordEvents, lang);
      if (generation !== refreshGeneration) return;
      entries.value = mergeChatterTimeline(messages, recordEvents, displayOpts);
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
    error,
    refresh,
    refreshUnlessKnown,
    upsertMessageEntry,
  };
}
