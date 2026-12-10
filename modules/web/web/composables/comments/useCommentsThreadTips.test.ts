// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, effectScope, h, ref } from 'vue';

import { asyncFnRecorder, fnRecorder, flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useCommentsThreadTips } from './useCommentsThreadTips';

const POLL_MS = 25;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

describe('useCommentsThreadTips', () => {
  const onTips = fnRecorder(async () => undefined);
  const subscribeThread = fnRecorder(() => ({} as any));

  function tipDeps() {
    return {
      onTips: onTips as any,
      subscribeThread: subscribeThread as any,
      pollFallbackMs: POLL_MS,
      tipDebounceMs: 0,
    };
  }

  beforeEach(() => {
    onTips.mockReset();
    onTips.mockImplementation(async () => undefined);
    subscribeThread.mockReset();
    subscribeThread.mockImplementation(() => ({} as any));
  });

  test('starts poll fallback when the tip stream ends without abort', async () => {
    onTips.mockImplementation(async () => undefined);
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    scope.run(() => useCommentsThreadTips(model, resId, refresh, tipDeps()));
    await flushPromises();
    refresh.mockClear();
    await sleep(POLL_MS + 20);
    expect(refresh.calls.length).toBeGreaterThan(0);
    scope.stop();
  });

  test('starts poll fallback when the tip stream rejects', async () => {
    onTips.mockImplementation(async () => {
      throw new Error('stream down');
    });
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    scope.run(() => useCommentsThreadTips(model, resId, refresh, tipDeps()));
    await flushPromises();
    refresh.mockClear();
    await sleep(POLL_MS + 20);
    expect(refresh.calls.length).toBeGreaterThan(0);
    scope.stop();
  });

  test('skips tips when the thread identity is empty', async () => {
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('  ');
    const resId = ref<string | undefined>('  ');
    const scope = effectScope();
    scope.run(() => useCommentsThreadTips(model, resId, refresh, tipDeps()));
    await flushPromises();
    expect(onTips.calls.length).toBe(0);
    scope.stop();
  });

  test('refreshes when thread tips fire', async () => {
    const tip = { messageId: 'm-remote' } as any;
    onTips.mockImplementation(async (_stream: unknown, callback: (t: unknown) => Promise<void>) => {
      await callback(tip);
    });
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    scope.run(() => useCommentsThreadTips(model, resId, refresh, tipDeps()));
    await flushPromises();
    expect(refresh.calls.length).toBeGreaterThan(0);
    expect(refresh.calls[0]?.[0]).toBe(tip);
    scope.stop();
  });

  test('debounces burst tips into one full refresh', async () => {
    const tips = [{ messageId: 'a' }, { messageId: 'b' }] as any[];
    onTips.mockImplementation(async (_stream: unknown, callback: (t: unknown) => Promise<void>) => {
      await callback(tips[0]);
      await callback(tips[1]);
    });
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    scope.run(() =>
      useCommentsThreadTips(model, resId, refresh, {
        ...tipDeps(),
        tipDebounceMs: 30,
        // Keep poll far away so it cannot inflate refresh counts.
        pollFallbackMs: 60_000,
      })
    );
    await flushPromises();
    expect(refresh.calls.length).toBe(0);
    await sleep(50);
    expect(refresh.calls.length).toBe(1);
    // Coalesced bursts force a full refresh (no single known-id tip).
    expect(refresh.calls[0]?.[0]).toBeNull();
    scope.stop();
  });

  test('stops while a debounce timer is pending without flushing', async () => {
    const tip = { messageId: 'pending' } as any;
    onTips.mockImplementation(async (_stream: unknown, callback: (t: unknown) => Promise<void>) => {
      await callback(tip);
    });
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    scope.run(() =>
      useCommentsThreadTips(model, resId, refresh, {
        ...tipDeps(),
        tipDebounceMs: 200,
        pollFallbackMs: 60_000,
      })
    );
    await flushPromises();
    expect(refresh.calls.length).toBe(0);
    scope.stop();
    await sleep(250);
    expect(refresh.calls.length).toBe(0);
  });

  test('stops polling when the thread identity becomes empty', async () => {
    onTips.mockImplementation(async () => undefined);
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    scope.run(() => useCommentsThreadTips(model, resId, refresh, tipDeps()));
    await flushPromises();
    model.value = '';
    resId.value = '';
    await flushPromises();
    refresh.mockClear();
    await sleep(POLL_MS + 20);
    expect(refresh.calls.length).toBe(0);
    scope.stop();
  });

  test('stops tips when the host component unmounts', async () => {
    onTips.mockImplementation(async () => undefined);
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const Host = defineComponent({
      setup() {
        useCommentsThreadTips(model, resId, refresh, tipDeps());
        return () => h('div');
      },
    });
    const mounted = mountApp(Host);
    await flushPromises();
    refresh.mockClear();
    mounted.unmount();
    await sleep(POLL_MS + 20);
    expect(refresh.calls.length).toBe(0);
  });

  test('does not start poll fallback when a tip stream is aborted by a newer subscription', async () => {
    let resolveFirst: (() => void) | undefined;
    let resolveSecond: (() => void) | undefined;
    let call = 0;
    onTips.mockImplementation(() => {
      call += 1;
      if (call === 1) {
        return new Promise<void>(resolve => {
          resolveFirst = resolve;
        });
      }
      return new Promise<void>(resolve => {
        resolveSecond = resolve;
      });
    });
    const refresh = asyncFnRecorder(async () => undefined);
    const model = ref('partner.Partner');
    const resId = ref<string | undefined>('r1');
    const scope = effectScope();
    scope.run(() => useCommentsThreadTips(model, resId, refresh, tipDeps()));
    await flushPromises();
    resId.value = 'r2';
    await flushPromises();

    // Aborted first stream settles while the live second stream is still pending.
    resolveFirst?.();
    await flushPromises();
    refresh.mockClear();
    await sleep(POLL_MS + 20);
    expect(refresh.calls.length).toBe(0);

    resolveSecond?.();
    await flushPromises();
    refresh.mockClear();
    await sleep(POLL_MS + 20);
    expect(refresh.calls.length).toBeGreaterThan(0);
    scope.stop();
  });
});
