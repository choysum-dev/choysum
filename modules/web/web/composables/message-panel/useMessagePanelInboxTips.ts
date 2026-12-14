// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { inject, onScopeDispose, type InjectionKey } from 'vue';
import {
  onTips as defaultOnTips,
  subscribeNotifications as defaultSubscribeNotifications,
} from '@/core/web/tip';

const POLL_FALLBACK_MS = 30_000;
/** Coalesce burst inbox tips into one list refresh. */
const TIP_DEBOUNCE_MS = 200;

export type ChatInboxTipHandlers = {
  onTip: () => void | Promise<void>;
  onStreamLost?: () => void;
  onStreamReady?: () => void;
  onFallback?: () => void | Promise<void>;
};

export type UseChatInboxTipsDeps = {
  onTips?: typeof defaultOnTips;
  subscribeNotifications?: typeof defaultSubscribeNotifications;
  /** Override poll interval (default 30s); tests pass a short value with real timers. */
  pollFallbackMs?: number;
  /** Override tip debounce (default 200ms); tests may use 0 for immediate flush. */
  tipDebounceMs?: number;
};

export type ChatInboxTipsController = {
  activate: () => void;
  deactivate: () => void;
};

export type UseChatInboxTipsFn = (
  handlers: ChatInboxTipHandlers,
  deps?: UseChatInboxTipsDeps
) => ChatInboxTipsController;

/** Optional override for inbox tips (unit harness). */
export const UseChatInboxTipsKey: InjectionKey<UseChatInboxTipsFn> = Symbol('UseChatInboxTips');

/**
 * Subscribe to the signed-in user's inbox tips while the chat panel is mounted.
 * Debounced tips refresh lists; poll and resubscribe run only after the stream ends or fails.
 */
export function useMessagePanelInboxTips(
  handlers: ChatInboxTipHandlers,
  deps?: UseChatInboxTipsDeps
): ChatInboxTipsController {
  const onTips = deps?.onTips ?? defaultOnTips;
  const subscribeNotifications = deps?.subscribeNotifications ?? defaultSubscribeNotifications;
  const pollFallbackMs = deps?.pollFallbackMs ?? POLL_FALLBACK_MS;
  const tipDebounceMs = deps?.tipDebounceMs ?? TIP_DEBOUNCE_MS;

  let active = false;
  let lost = false;
  let tipController: AbortController | null = null;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let tipDebounceTimer: ReturnType<typeof setTimeout> | undefined;

  function stopPollFallback(): void {
    if (pollTimer != null) clearInterval(pollTimer);
    pollTimer = undefined;
  }

  function startPollFallback(): void {
    stopPollFallback();
    pollTimer = setInterval(() => {
      void handlers.onFallback?.();
      void startTips();
    }, pollFallbackMs);
  }

  function flushPendingTips(): void {
    tipDebounceTimer = undefined;
    void handlers.onTip();
  }

  function scheduleTipRefresh(): void {
    if (tipDebounceMs <= 0) {
      flushPendingTips();
      return;
    }
    if (tipDebounceTimer != null) clearTimeout(tipDebounceTimer);
    tipDebounceTimer = setTimeout(() => {
      flushPendingTips();
    }, tipDebounceMs);
  }

  function stopTips(): void {
    tipController?.abort();
    tipController = null;
    stopPollFallback();
    if (tipDebounceTimer != null) {
      clearTimeout(tipDebounceTimer);
      tipDebounceTimer = undefined;
    }
  }

  async function startTips(): Promise<void> {
    stopTips();
    if (!active) return;

    tipController = new AbortController();
    const signal = tipController.signal;
    const resumeAfterLoss = lost;
    try {
      const running = onTips(
        subscribeNotifications(signal),
        async () => {
          scheduleTipRefresh();
        },
        signal
      );
      if (resumeAfterLoss && !signal.aborted) {
        lost = false;
        stopPollFallback();
        handlers.onStreamReady?.();
      }
      await running;
    } catch {
      // Stream error; fall through to poll fallback when still subscribed.
    } finally {
      if (!signal.aborted && active) {
        lost = true;
        handlers.onStreamLost?.();
        startPollFallback();
      }
    }
  }

  function activate(): void {
    active = true;
    lost = false;
    void startTips();
  }

  function deactivate(): void {
    active = false;
    lost = false;
    stopTips();
  }

  onScopeDispose(() => {
    deactivate();
  });

  return { activate, deactivate };
}

/** Resolve injected inbox tips, else the product default. */
export function useInjectedMessagePanelInboxTips(
  handlers: ChatInboxTipHandlers,
  deps?: UseChatInboxTipsDeps
): ChatInboxTipsController {
  const override = inject(UseChatInboxTipsKey, null);
  return (override ?? useMessagePanelInboxTips)(handlers, deps);
}
