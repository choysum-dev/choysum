// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { inject, onScopeDispose, watch, type InjectionKey, type Ref } from 'vue';
import {
  onTips as defaultOnTips,
  subscribeThread as defaultSubscribeThread,
  type Tip,
} from '@/core/web/tip';

const POLL_FALLBACK_MS = 30_000;
/** Coalesce burst tips (e.g. multi-field Append) into one refresh. */
const TIP_DEBOUNCE_MS = 200;

export type ChatterThreadTipRefresh = (tip?: Tip | null) => void | Promise<void>;

export type UseChatterThreadTipsDeps = {
  onTips?: typeof defaultOnTips;
  subscribeThread?: typeof defaultSubscribeThread;
  /** Override poll interval (default 30s); tests pass a short value with real timers. */
  pollFallbackMs?: number;
  /** Override tip debounce (default 200ms); tests may use 0 for immediate flush. */
  tipDebounceMs?: number;
};

/** Optional override for `useChatterThreadTips` (unit harness). */
export type UseChatterThreadTipsFn = typeof useChatterThreadTips;
export const UseChatterThreadTipsKey: InjectionKey<UseChatterThreadTipsFn> = Symbol('UseChatterThreadTips');

/** Resolve injected tips factory, else the product default. */
export function useInjectedChatterThreadTips(
  model: Ref<string>,
  resId: Ref<string | undefined>,
  refresh: ChatterThreadTipRefresh,
  deps?: UseChatterThreadTipsDeps
): void {
  const override = inject(UseChatterThreadTipsKey, null);
  (override ?? useChatterThreadTips)(model, resId, refresh, deps);
}

/**
 * SubscribeThread already fans message.thread.changed and audit.field_change.appended.
 * Debounce tip → refresh; poll remains the stream-failure fallback.
 */
export function useChatterThreadTips(
  model: Ref<string>,
  resId: Ref<string | undefined>,
  refresh: ChatterThreadTipRefresh,
  deps?: UseChatterThreadTipsDeps
): void {
  const onTips = deps?.onTips ?? defaultOnTips;
  const subscribeThread = deps?.subscribeThread ?? defaultSubscribeThread;
  const pollFallbackMs = deps?.pollFallbackMs ?? POLL_FALLBACK_MS;
  const tipDebounceMs = deps?.tipDebounceMs ?? TIP_DEBOUNCE_MS;

  let tipController: AbortController | null = null;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let tipDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingTip: Tip | null = null;

  function stopPollFallback(): void {
    if (pollTimer != null) {
      clearInterval(pollTimer);
    }
    pollTimer = undefined;
  }

  function startPollFallback(): void {
    stopPollFallback();
    pollTimer = setInterval(() => {
      void refresh();
    }, pollFallbackMs);
  }

  function flushPendingTip(): void {
    tipDebounceTimer = undefined;
    const tip = pendingTip;
    pendingTip = null;
    void refresh(tip);
  }

  function scheduleTipRefresh(tip: Tip): void {
    pendingTip = tip;
    if (tipDebounceMs <= 0) {
      if (tipDebounceTimer != null) {
        clearTimeout(tipDebounceTimer);
        tipDebounceTimer = undefined;
      }
      flushPendingTip();
      return;
    }
    if (tipDebounceTimer != null) {
      clearTimeout(tipDebounceTimer);
    }
    tipDebounceTimer = setTimeout(() => {
      flushPendingTip();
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
    pendingTip = null;
  }

  async function startTips(): Promise<void> {
    stopTips();
    const threadModel = String(model.value || '').trim();
    const threadResId = String(resId.value || '').trim();
    if (!threadModel || !threadResId) return;

    tipController = new AbortController();
    const signal = tipController.signal;
    try {
      await onTips(
        subscribeThread(threadModel, threadResId, signal),
        async tip => {
          scheduleTipRefresh(tip);
        },
        signal
      );
    } catch {
      // Stream error; fall through to poll fallback when still subscribed.
    } finally {
      if (!signal.aborted) {
        startPollFallback();
      }
    }
  }

  watch([model, resId], () => {
    void startTips();
  }, { immediate: true });

  // onScopeDispose works in component setup and standalone effectScope (unit tests).
  onScopeDispose(() => {
    stopTips();
  });
}
