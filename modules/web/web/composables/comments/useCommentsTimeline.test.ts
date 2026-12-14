// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { effectScope, reactive, ref } from 'vue';
import { useCommentsTimeline } from './useCommentsTimeline';
import { asyncFnRecorder } from '@/web/web/__tests__/mountApp';
import type { CollaborationCaps } from '@/web/web/platform/collaborationCaps';

const CAPS_ALL: CollaborationCaps = { message: true, channels: true, audit: true, document: true };

function flush(): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, 0);
  });
}

function makeSearchQueue() {
  const queue: Array<() => Promise<unknown[]>> = [];
  const search = asyncFnRecorder(
    (_model: string, _resId: string, _fields: readonly string[], _options?: unknown) => {
      const next = queue.shift();
      if (!next) return [];
      return next();
    }
  );
  return {
    search,
    enqueue(factory: () => Promise<unknown[]>) {
      queue.push(factory);
    },
    enqueueResolved(rows: unknown[]) {
      queue.push(() => Promise.resolve(rows));
    },
    enqueueRejected(err: unknown) {
      queue.push(async () => {
        throw err instanceof Error ? err : new Error(String(err));
      });
    },
  };
}

describe('useCommentsTimeline', () => {
  test('uses default store getters when deps are omitted', () => {
    // FE unit host stubs the store registry factory, so the default path resolves instead of throwing.
    const timeline = useCommentsTimeline(ref('partner.Partner'), ref('r1'));
    expect(timeline).toBeTruthy();
    expect(typeof timeline.refresh).toBe('function');
  });

  test('ignores stale refresh results after the record changes', async () => {
    let resolveFirst: ((rows: unknown[]) => void) | undefined;
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueue(
      () =>
        new Promise(resolve => {
          resolveFirst = resolve;
        })
    );
    messages.enqueueResolved([
      { Id: 'm2', Type: 'comment', Body: 'new', AuthorUid: 'u1', CreatedAt: '2024-01-02T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    fields.enqueueResolved([]);

    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');

    await flush();
    resId.value = 'r2';
    await flush();

    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m2']);
    resolveFirst?.([
      { Id: 'm1', Type: 'comment', Body: 'old', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    await flush();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m2']);
    expect(timeline.loading.value).toBe(false);
    scope.stop();
  });

  test('clears loading when the thread identity is empty', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    const model = ref('');
    const resId = ref<string | undefined>('');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value).toEqual([]);
    expect(timeline.loading.value).toBe(false);
    scope.stop();
  });

  test('skips RecordEvent when caps.audit is false', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueResolved([
      { Id: 'm1', Type: 'comment', Body: 'hello', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([
      { Id: 'f1', FieldName: 'Name', Type: 'update', OldValue: { t: 'varchar', v: 'A' }, NewValue: { t: 'varchar', v: 'B' }, ActorId: 'u2', CreatedAt: '2024-01-02T00:00:00.000Z' },
    ]);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: { message: true, channels: false, audit: false, document: true },
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value.map(entry => `${entry.kind}:${entry.id}`)).toEqual(['message:m1']);
    expect(fields.search.calls.length).toBe(0);
    scope.stop();
  });

  test('no-ops when caps.message is false', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: { message: false, channels: false, audit: false, document: false },
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value).toEqual([]);
    expect(messages.search.calls.length).toBe(0);
    expect(fields.search.calls.length).toBe(0);
    scope.stop();
  });

  test('tolerates missing i18n store when building tracked display opts', async () => {
    const { setActivePinia, createPinia } = await import('pinia');
    setActivePinia(undefined as any);
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueResolved([
      { Id: 'm1', Type: 'comment', Body: 'hello', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m1']);
    scope.stop();
    setActivePinia(createPinia());
  });

  test('loads merged timeline entries on success', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueResolved([
      { Id: 'm1', Type: 'comment', Body: 'hello', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([
      { Id: 'f1', FieldName: 'Name', Type: 'update', OldValue: { t: 'varchar', v: 'A' }, NewValue: { t: 'varchar', v: 'B' }, ActorId: 'u2', CreatedAt: '2024-01-02T00:00:00.000Z' },
    ]);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value.map(entry => `${entry.kind}:${entry.id}`)).toEqual(['message:m1', 'recordEvent:f1']);
    expect(timeline.error.value).toBeNull();
    scope.stop();
  });

  test('refreshes when caps.message becomes available', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueResolved([
      { Id: 'm1', Type: 'comment', Body: 'hello', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    const caps = reactive<CollaborationCaps>({ message: false, channels: false, audit: false, document: true });
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value).toEqual([]);
    expect(messages.search.calls.length).toBe(0);
    caps.message = true;
    await flush();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m1']);
    scope.stop();
  });

  test('stores refresh failures', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueResolved([
      { Id: 'm-keep', Type: 'comment', Body: 'kept', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m-keep']);

    messages.enqueueRejected(new Error('timeline failed'));
    fields.enqueueResolved([]);
    await timeline.refresh();
    await flush();
    // Failed Search keeps prior/local rows visible while surfacing the error.
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m-keep']);
    expect(timeline.error.value).toBe('timeline failed');
    expect(timeline.loading.value).toBe(false);

    // Force refresh (thread change) clears previous-thread rows before Search.
    messages.enqueueRejected(new Error('new thread failed'));
    fields.enqueueResolved([]);
    await timeline.refresh({ force: true });
    await flush();
    expect(timeline.entries.value).toEqual([]);
    expect(timeline.error.value).toBe('new thread failed');
    scope.stop();
  });

  test('maps non-Error refresh failures to strings', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueRejected('boom');
    fields.enqueueResolved([]);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.error.value).toBe('boom');
    scope.stop();
  });

  test('upsertMessageEntry inserts without Search and refreshUnlessKnown skips known ids', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueResolved([]);
    fields.enqueueResolved([]);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    const searchesAfterMount = messages.search.calls.length;
    timeline.upsertMessageEntry({
      Id: 'm-local',
      Type: 'comment',
      Body: 'hi',
      AuthorUid: 'u1',
      CreatedAt: '2024-01-03T00:00:00.000Z',
    });
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m-local']);
    expect(messages.search.calls.length).toBe(searchesAfterMount);

    messages.enqueueResolved([
      { Id: 'm-remote', Type: 'comment', Body: 'there', AuthorUid: 'u2', CreatedAt: '2024-01-04T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    await timeline.refreshUnlessKnown('m-local');
    expect(messages.search.calls.length).toBe(searchesAfterMount);

    await timeline.refreshUnlessKnown('m-unknown');
    await flush();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m-remote']);
    scope.stop();
  });

  test('single-flight refresh coalesces overlapping callers with a trailing pass', async () => {
    let resolveFirst: ((rows: unknown[]) => void) | undefined;
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueue(
      () =>
        new Promise(resolve => {
          resolveFirst = resolve;
        })
    );
    messages.enqueueResolved([
      { Id: 'm-trail', Type: 'comment', Body: 'trail', AuthorUid: 'u1', CreatedAt: '2024-01-05T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    fields.enqueueResolved([]);

    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();

    const first = timeline.refresh();
    const second = timeline.refresh();
    expect(messages.search.calls.length).toBe(1);
    resolveFirst?.([
      { Id: 'm-first', Type: 'comment', Body: 'first', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    await Promise.all([first, second]);
    await flush();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m-trail']);
    expect(messages.search.calls.length).toBe(2);
    scope.stop();
  });

  test('ignores stale refresh failures after the record changes', async () => {
    let rejectFirst: ((err: unknown) => void) | undefined;
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueue(
      () =>
        new Promise((_resolve, reject) => {
          rejectFirst = reject;
        })
    );
    messages.enqueueResolved([
      { Id: 'm2', Type: 'comment', Body: 'new', AuthorUid: 'u1', CreatedAt: '2024-01-02T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    fields.enqueueResolved([]);

    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');

    await flush();
    resId.value = 'r2';
    await flush();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m2']);
    rejectFirst?.(new Error('stale'));
    await flush();
    expect(timeline.error.value).toBeNull();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m2']);
    scope.stop();
  });

  test('pages newest window then loadMoreOlder with per-stream before cursors', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    const pageSize = 2;
    messages.enqueueResolved([
      { Id: 'm2', Type: 'comment', Body: 'newer', AuthorUid: 'u1', CreatedAt: '2024-01-02T00:00:00.000Z' },
      { Id: 'm3', Type: 'comment', Body: 'newest', AuthorUid: 'u1', CreatedAt: '2024-01-03T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([
      {
        Id: 'f2',
        FieldName: 'Name',
        Type: 'update',
        OldValue: { t: 'varchar', v: 'A' },
        NewValue: { t: 'varchar', v: 'B' },
        ActorId: 'u2',
        CreatedAt: '2024-01-02T12:00:00.000Z',
      },
      {
        Id: 'f3',
        Type: 'create',
        ActorId: 'u2',
        CreatedAt: '2024-01-03T12:00:00.000Z',
      },
    ]);
    messages.enqueueResolved([
      { Id: 'm1', Type: 'comment', Body: 'older', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([
      {
        Id: 'f1',
        Type: 'create',
        ActorId: 'u2',
        CreatedAt: '2024-01-01T12:00:00.000Z',
      },
    ]);

    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        pageSize,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');

    await flush();
    expect(messages.search.calls[0]?.[3]).toEqual({ limit: pageSize });
    expect(fields.search.calls[0]?.[3]).toEqual({ limit: pageSize });
    expect(timeline.hasMoreOlder.value).toBe(true);
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m2', 'f2', 'm3', 'f3']);

    await timeline.loadMoreOlder();
    await flush();
    expect(messages.search.calls[1]?.[3]).toEqual({
      limit: pageSize,
      before: { CreatedAt: Date.parse('2024-01-02T00:00:00.000Z'), Id: 'm2' },
    });
    expect(fields.search.calls[1]?.[3]).toEqual({
      limit: pageSize,
      before: { CreatedAt: Date.parse('2024-01-02T12:00:00.000Z'), Id: 'f2' },
    });
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m1', 'f1', 'm2', 'f2', 'm3', 'f3']);
    expect(timeline.hasMoreOlder.value).toBe(false);
    expect(timeline.loadingMore.value).toBe(false);
    scope.stop();
  });

  test('clears when message store factory returns null', async () => {
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: CAPS_ALL,
        getMessageStore: () => null as any,
        getRecordEventStore: () => ({ SearchByRecord: async () => [] } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value).toEqual([]);
    expect(timeline.loading.value).toBe(false);
    expect(timeline.hasMoreOlder.value).toBe(false);
    scope.stop();
  });

  test('loadMoreOlder clears hasMore when page rows never become timeline cursors', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    messages.enqueueResolved([
      { Id: '', Type: 'comment', Body: 'ghost', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: { message: true, channels: false, audit: false, document: false },
        pageSize: 1,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.entries.value).toEqual([]);
    expect(timeline.hasMoreOlder.value).toBe(true);
    await timeline.loadMoreOlder();
    await flush();
    expect(timeline.hasMoreOlder.value).toBe(false);
    expect(messages.search.calls.length).toBe(1);
    scope.stop();
  });

  test('loadMoreOlder records Error and non-Error failures', async () => {
    const messages = makeSearchQueue();
    const fields = makeSearchQueue();
    const pageSize = 1;
    messages.enqueueResolved([
      { Id: 'm2', Type: 'comment', Body: 'new', AuthorUid: 'u1', CreatedAt: '2024-01-02T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    messages.enqueueRejected(new Error('load more failed'));
    fields.enqueueResolved([]);
    messages.enqueueResolved([
      { Id: 'm3', Type: 'comment', Body: 'again', AuthorUid: 'u1', CreatedAt: '2024-01-03T00:00:00.000Z' },
    ]);
    fields.enqueueResolved([]);
    messages.enqueueRejected('boom' as any);
    fields.enqueueResolved([]);

    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    const timeline = scope.run(() =>
      useCommentsTimeline(model, resId, {
        caps: { message: true, channels: false, audit: false, document: false },
        pageSize,
        getMessageStore: () => ({ SearchByRecord: messages.search } as any),
        getRecordEventStore: () => ({ SearchByRecord: fields.search } as any),
      })
    );
    if (!timeline) throw new Error('timeline missing');
    await flush();
    expect(timeline.hasMoreOlder.value).toBe(true);

    await timeline.loadMoreOlder();
    await flush();
    expect(timeline.loadMoreError.value).toBe('load more failed');
    expect(timeline.error.value).toBeNull();
    expect(timeline.entries.value.map(entry => entry.id)).toEqual(['m2']);
    expect(timeline.loadingMore.value).toBe(false);

    await timeline.refresh({ force: true });
    await flush();
    expect(timeline.hasMoreOlder.value).toBe(true);
    await timeline.loadMoreOlder();
    await flush();
    expect(timeline.loadMoreError.value).toBe('boom');
    expect(timeline.error.value).toBeNull();
    scope.stop();
  });
});
