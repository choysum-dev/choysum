// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, effectScope, h, onMounted, ref } from 'vue';

import {
  getLoadingRegistryDebugState,
  loadingRegistryOnRpcFinish,
  loadingRegistryOnRpcStart,
  resetLoadingRegistryForTests,
} from '@/core/web/client/loadingRegistry';
import { fnRecorder, flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import {
  UseNotificationsKey,
  useInjectedNotifications,
  useNotifications,
} from './useNotifications';

const POLL_MS = 25;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Simulate lifecycle RPC chrome tickets. Capture mid-flight counts so silent
 * wrappers are proven (final zeros alone would pass without them).
 */
function bumpRegistryDuringCall(
  spanId: string,
  mid: { barCount: number; userBusyCount: number },
): void {
  loadingRegistryOnRpcStart(spanId);
  const midState = getLoadingRegistryDebugState();
  mid.barCount = midState.barCount;
  mid.userBusyCount = midState.userBusyCount;
  loadingRegistryOnRpcFinish(spanId);
}

describe('useNotifications', () => {
  const SearchInbox = fnRecorder(async () => [] as any[]);
  const MarkRead = fnRecorder(async () => 1);
  const MarkAllRead = fnRecorder(async () => 1);
  const onTips = fnRecorder(async () => undefined);
  const subscribeNotifications = fnRecorder(() => ({} as any));

  function tipDeps() {
    return {
      getNotificationStore: () => ({ SearchInbox, MarkRead, MarkAllRead }) as any,
      onTips: onTips as any,
      subscribeNotifications: subscribeNotifications as any,
      pollFallbackMs: POLL_MS,
    };
  }

  beforeEach(() => {
    resetLoadingRegistryForTests();
    SearchInbox.mockReset();
    SearchInbox.mockImplementation(async () => []);
    MarkRead.mockReset();
    MarkRead.mockImplementation(async () => 1);
    MarkAllRead.mockReset();
    MarkAllRead.mockImplementation(async () => 1);
    onTips.mockReset();
    onTips.mockImplementation(async () => undefined);
    subscribeNotifications.mockReset();
    subscribeNotifications.mockImplementation(() => ({} as any));
  });

  test('starts poll fallback after the notification tip stream ends', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.activate();
    await flushPromises();
    SearchInbox.mockClear();
    await sleep(POLL_MS + 20);
    expect(SearchInbox.calls.length).toBeGreaterThan(0);
    scope.stop();
  });

  test('refresh does not raise global bar or userBusy (silent SearchInbox)', async () => {
    const mid = { barCount: -1, userBusyCount: -1 };
    SearchInbox.mockImplementation(async () => {
      bumpRegistryDuringCall('inbox-refresh', mid);
      return [];
    });
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.refresh();
    expect(mid.barCount).toBe(0);
    expect(mid.userBusyCount).toBe(0);
    const state = getLoadingRegistryDebugState();
    expect(state.barCount).toBe(0);
    expect(state.userBusyCount).toBe(0);
    scope.stop();
  });

  test('markRead does not raise global bar or userBusy (silent MarkRead)', async () => {
    const midMark = { barCount: -1, userBusyCount: -1 };
    const midRefresh = { barCount: -1, userBusyCount: -1 };
    MarkRead.mockImplementation(async () => {
      bumpRegistryDuringCall('inbox-mark-read', midMark);
      return 1;
    });
    SearchInbox.mockImplementation(async () => {
      bumpRegistryDuringCall('inbox-refresh-after-mark', midRefresh);
      return [];
    });
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.markRead('n1');
    expect(midMark.barCount).toBe(0);
    expect(midMark.userBusyCount).toBe(0);
    expect(midRefresh.barCount).toBe(0);
    expect(midRefresh.userBusyCount).toBe(0);
    const state = getLoadingRegistryDebugState();
    expect(state.barCount).toBe(0);
    expect(state.userBusyCount).toBe(0);
    scope.stop();
  });

  test('poll fallback SearchInbox stays silent for global chrome', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.activate();
    await flushPromises();
    SearchInbox.mockClear();
    const mid = { barCount: -1, userBusyCount: -1 };
    SearchInbox.mockImplementation(async () => {
      bumpRegistryDuringCall('inbox-poll', mid);
      return [];
    });
    await sleep(POLL_MS + 20);
    expect(SearchInbox.calls.length).toBeGreaterThan(0);
    expect(mid.barCount).toBe(0);
    expect(mid.userBusyCount).toBe(0);
    const state = getLoadingRegistryDebugState();
    expect(state.barCount).toBe(0);
    expect(state.userBusyCount).toBe(0);
    scope.stop();
  });

  test('stores mark-read failures without throwing', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    MarkRead.mockImplementation(async () => {
      throw new Error('mark failed');
    });
    await inbox.markRead('n1');
    expect(inbox.error.value).toBe('mark failed');
    MarkAllRead.mockImplementation(async () => {
      throw new Error('mark all failed');
    });
    await inbox.markAllRead();
    expect(inbox.error.value).toBe('mark all failed');
    scope.stop();
  });

  test('ignores stale SearchInbox results after a later refresh', async () => {
    let resolveFirst: ((rows: unknown[]) => void) | undefined;
    let call = 0;
    SearchInbox.mockImplementation(() => {
      call += 1;
      if (call === 1) {
        return new Promise(resolve => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve([{ Id: 'n2', IsRead: true }]);
    });

    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    const first = inbox.refresh();
    await Promise.resolve();
    await inbox.refresh();
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n2']);
    resolveFirst?.([{ Id: 'n1', IsRead: false }]);
    await first;
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n2']);
    expect(inbox.loading.value).toBe(false);
    scope.stop();
  });

  test('clears inbox state when refresh is disabled', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => false, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    inbox.rows.value = [{ Id: 'n1', IsRead: false }];
    inbox.error.value = 'old';
    inbox.loading.value = true;
    await inbox.refresh();
    expect(inbox.rows.value).toEqual([]);
    expect(inbox.error.value).toBeNull();
    expect(inbox.loading.value).toBe(false);
    expect(SearchInbox.calls.length).toBe(0);
    scope.stop();
  });

  test('stores SearchInbox failures and ignores markRead without an id', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    let failCount = 0;
    SearchInbox.mockImplementation(async () => {
      failCount += 1;
      if (failCount === 1) throw 'inbox down';
      throw new Error('inbox error');
    });
    await inbox.refresh();
    expect(inbox.error.value).toBe('inbox down');

    await inbox.refresh();
    expect(inbox.error.value).toBe('inbox error');

    await inbox.markRead('  ');
    expect(MarkRead.calls.length).toBe(0);
    await inbox.markRead('');
    expect(MarkRead.calls.length).toBe(0);
    scope.stop();
  });

  test('refreshes when notification tips fire', async () => {
    onTips.mockImplementation(async (_stream, callback: () => Promise<void>) => {
      await callback();
    });
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockClear();
    await inbox.activate();
    await flushPromises();
    expect(SearchInbox.calls.length).toBeGreaterThanOrEqual(2);
    scope.stop();
  });

  test('refreshes after markRead and markAllRead succeed', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockClear();
    await inbox.markRead('n1');
    expect(MarkRead.calls[0]).toEqual([['n1']]);
    expect(SearchInbox.calls.length).toBeGreaterThan(0);

    SearchInbox.mockClear();
    await inbox.markAllRead();
    expect(MarkAllRead.calls.length).toBeGreaterThan(0);
    expect(SearchInbox.calls.length).toBeGreaterThan(0);
    scope.stop();
  });

  test('deactivates and stops polling', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.activate();
    SearchInbox.mockClear();
    inbox.deactivate();
    await sleep(POLL_MS + 20);
    expect(SearchInbox.calls.length).toBe(0);
    scope.stop();
  });

  test('deactivates when the host component unmounts', async () => {
    let inbox: ReturnType<typeof useNotifications> | undefined;
    const Host = defineComponent({
      setup() {
        inbox = useNotifications(() => true, tipDeps());
        onMounted(() => {
          void inbox?.activate();
        });
        return () => h('div');
      },
    });
    const mounted = mountApp(Host);
    await flushPromises();
    SearchInbox.mockClear();
    mounted.unmount();
    await sleep(POLL_MS + 20);
    expect(SearchInbox.calls.length).toBe(0);
    expect(inbox?.rows.value).toEqual([]);
  });

  test('ignores stale refresh results after inbox becomes disabled', async () => {
    let enabled = true;
    let resolveFirst: ((rows: unknown[]) => void) | undefined;
    SearchInbox.mockImplementation(() =>
      new Promise(resolve => {
        resolveFirst = resolve;
      })
    );
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => enabled, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    const first = inbox.refresh();
    enabled = false;
    SearchInbox.mockImplementation(async () => []);
    await inbox.refresh();
    expect(inbox.rows.value).toEqual([]);
    resolveFirst?.([{ Id: 'n1', IsRead: false }]);
    await first;
    expect(inbox.rows.value).toEqual([]);
    scope.stop();
  });

  test('skips tip subscription when refresh completes after deactivate', async () => {
    let resolveInbox: ((rows: unknown[]) => void) | undefined;
    SearchInbox.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveInbox = resolve;
        })
    );
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    const pending = inbox.activate();
    inbox.deactivate();
    resolveInbox?.([]);
    await pending;
    expect(onTips.calls.length).toBe(0);
    scope.stop();
  });

  test('maps mark-all-read failures to strings', async () => {
    MarkAllRead.mockImplementation(async () => {
      throw 'mark all down';
    });
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.markAllRead();
    expect(inbox.error.value).toBe('mark all down');
    scope.stop();
  });

  test('maps mark-read non-Error failures to strings', async () => {
    MarkRead.mockImplementation(async () => {
      throw 'mark down';
    });
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.markRead('n1');
    expect(inbox.error.value).toBe('mark down');
    scope.stop();
  });

  test('ignores stale SearchInbox failures after a later refresh', async () => {
    let rejectFirst: ((err: unknown) => void) | undefined;
    let call = 0;
    SearchInbox.mockImplementation(() => {
      call += 1;
      if (call === 1) {
        return new Promise((_resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve([{ Id: 'n2', IsRead: true }]);
    });

    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    const first = inbox.refresh();
    await Promise.resolve();
    await inbox.refresh();
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n2']);
    rejectFirst?.(new Error('stale'));
    await first;
    expect(inbox.error.value).toBeNull();
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n2']);
    scope.stop();
  });

  test('ignores stale disabled refresh generations', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => false, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    const first = inbox.refresh();
    await inbox.refresh();
    await first;
    expect(inbox.rows.value).toEqual([]);
    expect(inbox.loading.value).toBe(false);
    scope.stop();
  });

  test('counts unread via unfiltered unreadOnly SearchInbox', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) {
        return [{ Id: 'u1' }, { Id: 'u2' }, { Id: 'u3' }];
      }
      return [
        { Id: 'n1', IsRead: true, Source: 'chat' },
        { Id: 'n2', IsRead: true, Source: 'chat' },
      ];
    });
    await inbox.setSourceFilter('chat');
    expect(inbox.rows.value.every(row => row.IsRead === true)).toBe(true);
    expect(inbox.unreadCount.value).toBe(3);
    const badgeOpts = SearchInbox.calls.find(call => (call[0] as any)?.unreadOnly)?.[0] as any;
    expect(badgeOpts?.fields).toEqual(['Id']);
    scope.stop();
  });

  test('does not start poll fallback when tip subscription is aborted', async () => {
    let resolveTips: (() => void) | undefined;
    onTips.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveTips = resolve;
        })
    );
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.activate();
    await flushPromises();
    inbox.deactivate();
    resolveTips?.();
    await flushPromises();
    SearchInbox.mockClear();
    await sleep(POLL_MS + 20);
    expect(SearchInbox.calls.length).toBe(0);
    scope.stop();
  });

  test('starts poll fallback when the tip stream rejects while still subscribed', async () => {
    onTips.mockImplementation(async () => {
      throw new Error('stream down');
    });
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.activate();
    await flushPromises();
    SearchInbox.mockClear();
    await sleep(POLL_MS + 20);
    expect(SearchInbox.calls.length).toBeGreaterThan(0);
    scope.stop();
  });

  test('does not start tips or poll fallback when the inbox is disabled', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => false, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.activate();
    expect(onTips.calls.length).toBe(0);
    SearchInbox.mockClear();
    await sleep(POLL_MS + 20);
    expect(SearchInbox.calls.length).toBe(0);
    scope.stop();
  });

  test('returns early from a disabled refresh when deactivate races inside enabled()', async () => {
    const scope = effectScope();
    let inbox: ReturnType<typeof useNotifications> | undefined;
    let armed = false;
    inbox = scope.run(() =>
      useNotifications(() => {
        if (armed && inbox) {
          inbox.deactivate();
          return false;
        }
        return false;
      }, tipDeps())
    );
    if (!inbox) throw new Error('inbox missing');
    armed = true;
    inbox.rows.value = [{ Id: 'n1', IsRead: false }];
    await inbox.refresh();
    expect(inbox.rows.value).toEqual([]);
    scope.stop();
  });

  test('skips startTips when enabled flips false after activate refresh', async () => {
    const scope = effectScope();
    let calls = 0;
    const inbox = scope.run(() => useNotifications(() => ++calls < 3, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    await inbox.activate();
    expect(onTips.calls.length).toBe(0);
    scope.stop();
  });

  test('passes Source in fields and filters SearchInbox by source', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, { ...tipDeps(), pageLimit: 2 }));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockImplementation(async () => [
      { Id: 'n1', IsRead: false, Source: 'chat', CreatedAt: '2024-01-02T00:00:00.000Z' },
      { Id: 'n2', IsRead: true, Source: 'chat', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ]);
    await inbox.setSourceFilter('chat');
    expect(inbox.sourceFilter.value).toBe('chat');
    const opts = SearchInbox.calls.find(call => !(call[0] as any)?.unreadOnly)?.[0] as any;
    expect(opts.source).toBe('chat');
    expect(opts.fields).toContain('Source');
    expect(opts.limit).toBe(2);
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1', 'n2']);
    expect(inbox.hasMore.value).toBe(true);
    scope.stop();
  });

  test('loadMore appends with before cursor and respects generation invalidation', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, { ...tipDeps(), pageLimit: 2 }));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.before) {
        return [{ Id: 'n3', IsRead: true, Source: 'comment', CreatedAt: '2024-01-01T00:00:00.000Z' }];
      }
      return [
        { Id: 'n1', IsRead: false, Source: 'comment', CreatedAt: '2024-01-03T00:00:00.000Z' },
        { Id: 'n2', IsRead: true, Source: 'comment', CreatedAt: '2024-01-02T00:00:00.000Z' },
      ];
    });
    await inbox.refresh();
    expect(inbox.hasMore.value).toBe(true);
    await inbox.loadMore();
    const loadOpts = SearchInbox.calls[SearchInbox.calls.length - 1]?.[0] as any;
    expect(loadOpts.before).toEqual({ CreatedAt: '2024-01-02T00:00:00.000Z', Id: 'n2' });
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1', 'n2', 'n3']);
    expect(inbox.hasMore.value).toBe(false);

    // Stale loadMore must not clobber a newer refresh.
    let resolveMore: ((rows: unknown[]) => void) | undefined;
    SearchInbox.mockImplementation((opts?: any) => {
      if (opts?.before) {
        return new Promise(resolve => {
          resolveMore = resolve;
        });
      }
      return Promise.resolve([
        { Id: 'fresh', IsRead: false, Source: 'comment', CreatedAt: '2024-02-01T00:00:00.000Z' },
        { Id: 'fresh2', IsRead: true, Source: 'comment', CreatedAt: '2024-01-31T00:00:00.000Z' },
      ]);
    });
    await inbox.refresh();
    expect(inbox.hasMore.value).toBe(true);
    const pendingMore = inbox.loadMore();
    await inbox.refresh();
    resolveMore?.([{ Id: 'stale', IsRead: true, CreatedAt: '2023-01-01T00:00:00.000Z' }]);
    await pendingMore;
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['fresh', 'fresh2']);
    expect(inbox.loadingMore.value).toBe(false);
    scope.stop();
  });

  test('setSourceFilter is a no-op for the same filter and normalizes unknown values', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockClear();
    await inbox.setSourceFilter('all');
    expect(SearchInbox.calls.length).toBe(0);
    await inbox.setSourceFilter('mentions' as any);
    expect(inbox.sourceFilter.value).toBe('all');
    expect(SearchInbox.calls.length).toBe(0);
    await inbox.setSourceFilter(null as any);
    expect(inbox.sourceFilter.value).toBe('all');
    scope.stop();
  });

  test('loadMore stops when the last row has no cursor and records pagination errors separately', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, { ...tipDeps(), pageLimit: 1 }));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) return [];
      if (opts?.before) throw new Error('page fail');
      return [{ Id: 'n1', IsRead: false, Source: 'comment', CreatedAt: '2024-01-02T00:00:00.000Z' }];
    });
    await inbox.refresh();
    expect(inbox.hasMore.value).toBe(true);
    await inbox.loadMore();
    expect(inbox.error.value).toBeNull();
    expect(inbox.loadMoreError.value).toBe('page fail');
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1']);
    expect(inbox.hasMore.value).toBe(true);

    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) return [];
      if (opts?.before) throw 'page down';
      return [{ Id: 'n1', IsRead: false, CreatedAt: '2024-01-02T00:00:00.000Z' }];
    });
    await inbox.loadMore();
    expect(inbox.loadMoreError.value).toBe('page down');

    inbox.rows.value = [{ Id: 'broken', IsRead: false } as any];
    inbox.hasMore.value = true;
    inbox.loadMoreError.value = null;
    await inbox.loadMore();
    expect(inbox.hasMore.value).toBe(false);
    expect(inbox.loadMoreError.value).toBeNull();
    scope.stop();
  });

  test('loadMore ignores stale pagination failures and dedupes empty append pages', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, { ...tipDeps(), pageLimit: 1 }));
    if (!inbox) throw new Error('inbox missing');

    let rejectMore: ((err: unknown) => void) | undefined;
    SearchInbox.mockImplementation((opts?: any) => {
      if (opts?.unreadOnly) return Promise.resolve([]);
      if (opts?.before) {
        return new Promise((_resolve, reject) => {
          rejectMore = reject;
        });
      }
      return Promise.resolve([
        { Id: 'n1', IsRead: false, Source: 'comment', CreatedAt: '2024-01-02T00:00:00.000Z' },
      ]);
    });
    await inbox.refresh();
    const pendingMore = inbox.loadMore();
    await inbox.refresh();
    rejectMore?.(new Error('stale page'));
    await pendingMore;
    expect(inbox.loadMoreError.value).toBeNull();
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1']);

    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) return [];
      if (opts?.before) {
        return [
          { Id: 'n1', IsRead: false, CreatedAt: '2024-01-01T00:00:00.000Z' },
          { Id: '  ', IsRead: false, CreatedAt: '2024-01-01T00:00:00.000Z' },
          { Id: 'n2', IsRead: true, CreatedAt: '2023-12-31T00:00:00.000Z' },
        ];
      }
      return [{ Id: 'n1', IsRead: false, CreatedAt: '2024-01-02T00:00:00.000Z' }];
    });
    await inbox.refresh();
    await inbox.loadMore();
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1', 'n2']);
    expect(inbox.hasMore.value).toBe(true);

    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) return [];
      if (opts?.before) return [];
      return [
        { Id: 'n1', IsRead: false, CreatedAt: '2024-01-02T00:00:00.000Z' },
        { Id: 'n2', IsRead: true, CreatedAt: '2023-12-31T00:00:00.000Z' },
      ];
    });
    await inbox.refresh();
    expect(inbox.hasMore.value).toBe(true);
    // Force a second page request against an empty append.
    inbox.hasMore.value = true;
    await inbox.loadMore();
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1', 'n2']);
    expect(inbox.hasMore.value).toBe(false);
    scope.stop();
  });

  test('preserve-mode refresh keeps the loaded window size for tip sync', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, { ...tipDeps(), pageLimit: 2 }));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) return [{ Id: 'u1' }];
      if (opts?.before) {
        return [
          { Id: 'n3', IsRead: true, CreatedAt: '2024-01-01T00:00:00.000Z' },
          { Id: 'n4', IsRead: true, CreatedAt: '2023-12-31T00:00:00.000Z' },
        ];
      }
      const limit = opts?.limit ?? 2;
      const all = [
        { Id: 'n1', IsRead: false, CreatedAt: '2024-01-04T00:00:00.000Z' },
        { Id: 'n2', IsRead: true, CreatedAt: '2024-01-03T00:00:00.000Z' },
        { Id: 'n3', IsRead: true, CreatedAt: '2024-01-01T00:00:00.000Z' },
        { Id: 'n4', IsRead: true, CreatedAt: '2023-12-31T00:00:00.000Z' },
      ];
      return all.slice(0, limit);
    });
    await inbox.refresh();
    await inbox.loadMore();
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1', 'n2', 'n3', 'n4']);
    SearchInbox.mockClear();
    await inbox.refresh({ mode: 'preserve' });
    const listOpts = SearchInbox.calls.find(call => !(call[0] as any)?.unreadOnly)?.[0] as any;
    expect(listOpts.limit).toBe(4);
    expect(inbox.rows.value.map(row => row.Id)).toEqual(['n1', 'n2', 'n3', 'n4']);
    expect(inbox.unreadCount.value).toBe(1);
    scope.stop();
  });

  test('keeps the previous unread badge when the badge query fails', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, tipDeps()));
    if (!inbox) throw new Error('inbox missing');
    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) return [{ Id: 'u1' }, { Id: 'u2' }];
      return [{ Id: 'n1', IsRead: false }];
    });
    await inbox.refresh();
    expect(inbox.unreadCount.value).toBe(2);
    SearchInbox.mockImplementation(async (opts?: any) => {
      if (opts?.unreadOnly) throw new Error('badge down');
      return [{ Id: 'n1', IsRead: false }];
    });
    await inbox.refresh();
    expect(inbox.unreadCount.value).toBe(2);
    scope.stop();
  });

  test('pageLimit <= 0 falls back to the default page size', async () => {
    const scope = effectScope();
    const inbox = scope.run(() => useNotifications(() => true, { ...tipDeps(), pageLimit: 0 }));
    if (!inbox) throw new Error('inbox missing');
    await inbox.refresh();
    const listOpts = SearchInbox.calls.find(call => !(call[0] as any)?.unreadOnly)?.[0] as any;
    expect(listOpts.limit).toBe(20);
    scope.stop();
  });

  test('useInjectedNotifications uses the provided override factory', async () => {
    const override = fnRecorder((_enabled: () => boolean) => {
      return {
        rows: ref([]),
        loading: ref(false),
        loadingMore: ref(false),
        hasMore: ref(false),
        error: ref(null),
        loadMoreError: ref(null),
        sourceFilter: ref('all'),
        unreadCount: ref(7),
        refresh: async () => undefined,
        loadMore: async () => undefined,
        setSourceFilter: async () => undefined,
        markRead: async () => undefined,
        markAllRead: async () => undefined,
        activate: async () => undefined,
        deactivate: () => undefined,
      } as any;
    });
    let inbox: ReturnType<typeof useNotifications> | undefined;
    const Host = defineComponent({
      setup() {
        inbox = useInjectedNotifications(() => true);
        return () => h('div');
      },
    });
    const mounted = mountApp(Host, {
      provide: {
        [UseNotificationsKey]: override,
      },
    });
    expect(override.calls.length).toBe(1);
    expect(inbox?.unreadCount.value).toBe(7);
    mounted.unmount();
  });

  test('useInjectedNotifications falls back to useNotifications without an override', async () => {
    let inbox: ReturnType<typeof useNotifications> | undefined;
    const Host = defineComponent({
      setup() {
        inbox = useInjectedNotifications(() => false, tipDeps());
        return () => h('div');
      },
    });
    const mounted = mountApp(Host);
    expect(inbox?.unreadCount.value).toBe(0);
    expect(inbox?.sourceFilter.value).toBe('all');
    mounted.unmount();
  });
});
