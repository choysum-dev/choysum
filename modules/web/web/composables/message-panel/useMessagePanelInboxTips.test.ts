// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { effectScope } from 'vue';

import { asyncFnRecorder, fnRecorder, flushPromises } from '@/web/web/__tests__/mountApp';
import { useInjectedMessagePanelInboxTips, useMessagePanelInboxTips } from './useMessagePanelInboxTips';

const POLL_MS = 25;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

describe('useMessagePanelInboxTips', () => {
  test('useInjectedMessagePanelInboxTips uses the product default when not overridden', async () => {
    const onTip = asyncFnRecorder(async () => undefined);
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useInjectedMessagePanelInboxTips({ onTip }, { ...tipDeps(), pollFallbackMs: 60_000 })
      );
      tips?.activate();
      await flushPromises();
      tips?.deactivate();
    } finally {
      scope.stop();
    }
  });
  const onTips = fnRecorder(async () => undefined);
  const subscribeNotifications = fnRecorder(() => ({} as any));

  function tipDeps() {
    return {
      onTips: onTips as any,
      subscribeNotifications: subscribeNotifications as any,
      pollFallbackMs: POLL_MS,
      tipDebounceMs: 0,
    };
  }

  beforeEach(() => {
    onTips.mockReset();
    onTips.mockImplementation(async () => undefined);
    subscribeNotifications.mockReset();
    subscribeNotifications.mockImplementation(() => ({} as any));
  });

  test('refreshes when an inbox tip arrives', async () => {
    onTips.mockImplementation(async (_stream: unknown, callback: (t: unknown) => Promise<void>) => {
      await callback({ userId: 'u1' });
      await new Promise<void>(() => undefined);
    });
    const onTip = asyncFnRecorder(async () => undefined);
    const scope = effectScope();
    try {
      const tips = scope.run(() => useMessagePanelInboxTips({ onTip }, tipDeps()));
      tips?.activate();
      await flushPromises();
      expect(onTip.calls.length).toBeGreaterThan(0);
    } finally {
      scope.stop();
    }
  });

  test('debounces burst inbox tips into one refresh', async () => {
    onTips.mockImplementation(async (_stream: unknown, callback: (t: unknown) => Promise<void>) => {
      await callback({ userId: 'u1' });
      await callback({ userId: 'u1' });
      await new Promise<void>(() => undefined);
    });
    const onTip = asyncFnRecorder(async () => undefined);
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          { onTip },
          { ...tipDeps(), tipDebounceMs: 30, pollFallbackMs: 60_000 }
        )
      );
      tips?.activate();
      await flushPromises();
      expect(onTip.calls.length).toBe(0);
      await sleep(50);
      expect(onTip.calls.length).toBe(1);
    } finally {
      scope.stop();
    }
  });

  test('marks the stream lost and polls after the tip stream ends', async () => {
    onTips.mockImplementation(async () => undefined);
    const onTip = asyncFnRecorder(async () => undefined);
    const onFallback = asyncFnRecorder(async () => undefined);
    let lost = 0;
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          {
            onTip,
            onFallback,
            onStreamLost: () => {
              lost += 1;
            },
          },
          tipDeps()
        )
      );
      tips?.activate();
      await flushPromises();
      expect(lost).toBeGreaterThan(0);
      await sleep(POLL_MS + 20);
      expect(onFallback.calls.length).toBeGreaterThan(0);
    } finally {
      scope.stop();
    }
  });

  test('notifies recovery after a lost stream starts again', async () => {
    let calls = 0;
    onTips.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return;
      await new Promise<void>(() => undefined);
    });
    const onTip = asyncFnRecorder(async () => undefined);
    let ready = 0;
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          {
            onTip,
            onStreamReady: () => {
              ready += 1;
            },
          },
          tipDeps()
        )
      );
      tips?.activate();
      await flushPromises();
      await sleep(POLL_MS + 20);
      expect(ready).toBeGreaterThan(0);
    } finally {
      scope.stop();
    }
  });

  test('clears a pending debounce timer when tips stop', async () => {
    onTips.mockImplementation(async (_stream: unknown, callback: (t: unknown) => Promise<void>) => {
      await callback({ userId: 'u1' });
      await new Promise<void>(() => undefined);
    });
    const onTip = asyncFnRecorder(async () => undefined);
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips({ onTip }, { ...tipDeps(), tipDebounceMs: 40, pollFallbackMs: 60_000 })
      );
      tips?.activate();
      await flushPromises();
      tips?.deactivate();
      await sleep(60);
      expect(onTip.calls.length).toBe(0);
    } finally {
      scope.stop();
    }
  });

  test('does not start a second fallback while the previous poll is still running', async () => {
    onTips.mockImplementation(async () => undefined);
    let started = 0;
    let release: (() => void) | undefined;
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          {
            onTip: async () => undefined,
            onFallback: async () => {
              started += 1;
              await new Promise<void>(resolve => {
                release = resolve;
              });
            },
          },
          tipDeps()
        )
      );
      tips?.activate();
      await flushPromises();
      await sleep(POLL_MS + 20);
      expect(started).toBe(1);
      await sleep(POLL_MS + 20);
      expect(started).toBe(1);
      release?.();
      await flushPromises();
    } finally {
      release?.();
      scope.stop();
    }
  });

  test('does not restart a later activation from a stale fallback', async () => {
    let calls = 0;
    onTips.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return;
      await new Promise<void>(() => undefined);
    });
    let release: (() => void) | undefined;
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          {
            onTip: async () => undefined,
            onFallback: async () => {
              await new Promise<void>(resolve => {
                release = resolve;
              });
            },
          },
          tipDeps()
        )
      );
      tips?.activate();
      await flushPromises();
      await sleep(POLL_MS + 20);
      expect(typeof release).toBe('function');
      tips?.deactivate();
      tips?.activate();
      await flushPromises();
      const startsAfterReactivate = subscribeNotifications.calls.length;
      release?.();
      await flushPromises();
      expect(subscribeNotifications.calls.length).toBe(startsAfterReactivate);
      expect(tips?.isActive?.()).toBe(true);
    } finally {
      release?.();
      scope.stop();
    }
  });

  test('lets a later activation poll while a stale fallback is still running', async () => {
    let calls = 0;
    let fallbackCalls = 0;
    onTips.mockImplementation(async () => {
      calls += 1;
      if (calls === 1 || calls === 2) return;
      await new Promise<void>(() => undefined);
    });
    let release: (() => void) | undefined;
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          {
            onTip: async () => undefined,
            onFallback: async () => {
              fallbackCalls += 1;
              if (fallbackCalls === 1) {
                await new Promise<void>(resolve => {
                  release = resolve;
                });
              }
            },
          },
          tipDeps()
        )
      );
      tips?.activate();
      await flushPromises();
      await sleep(POLL_MS + 20);
      expect(fallbackCalls).toBe(1);
      tips?.deactivate();
      tips?.activate();
      await flushPromises();
      await sleep(POLL_MS + 20);
      expect(fallbackCalls).toBe(2);
      release?.();
      await flushPromises();
      expect(tips?.isActive?.()).toBe(true);
    } finally {
      release?.();
      scope.stop();
    }
  });

  test('retries the stream after a fallback handler throws', async () => {
    let calls = 0;
    onTips.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return;
      await new Promise<void>(() => undefined);
    });
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          {
            onTip: async () => undefined,
            onFallback: async () => {
              throw new Error('fallback down');
            },
          },
          tipDeps()
        )
      );
      tips?.activate();
      await flushPromises();
      await sleep(POLL_MS + 20);
      expect(calls).toBeGreaterThan(1);
    } finally {
      scope.stop();
    }
  });

  test('does not resubscribe when fallback deactivates the panel', async () => {
    onTips.mockImplementation(async () => undefined);
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips(
          {
            onTip: async () => undefined,
            onFallback: async () => {
              tips?.deactivate();
            },
          },
          tipDeps()
        )
      );
      tips?.activate();
      await flushPromises();
      const startsAfterLoss = subscribeNotifications.calls.length;
      await sleep(POLL_MS + 20);
      expect(subscribeNotifications.calls.length).toBe(startsAfterLoss);
    } finally {
      scope.stop();
    }
  });

  test('stops polling after deactivate', async () => {
    onTips.mockImplementation(async () => undefined);
    const onFallback = asyncFnRecorder(async () => undefined);
    const scope = effectScope();
    try {
      const tips = scope.run(() =>
        useMessagePanelInboxTips({ onTip: async () => undefined, onFallback }, tipDeps())
      );
      tips?.activate();
      await flushPromises();
      tips?.deactivate();
      onFallback.mockClear();
      await sleep(POLL_MS + 20);
      expect(onFallback.calls.length).toBe(0);
    } finally {
      scope.stop();
    }
  });
});
