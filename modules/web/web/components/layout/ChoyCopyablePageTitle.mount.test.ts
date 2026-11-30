// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { nextTick } from 'vue';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import ChoyCopyablePageTitle from './ChoyCopyablePageTitle.vue';

describe('ChoyCopyablePageTitle', () => {
  test('empty text renders plain heading without copy affordance', async () => {
    const mounted = mountApp(ChoyCopyablePageTitle as any, {
      props: { text: '   ' },
    });
    await flushPromises();
    expect(mounted.q('[data-slot=page-title]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-copyable-page-title]')).toBeNull();
    mounted.unmount();
  });

  test('click copies title text and shows success icon', async () => {
    const writeText = fnRecorder(async () => undefined);
    const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
    const prevNav = g.navigator;
    g.navigator = { clipboard: { writeText } };
    const prevSuccess = ChoyMessage.success;
    const success = fnRecorder((_m?: string) => {});
    ChoyMessage.success = success as typeof ChoyMessage.success;
    try {
      const mounted = mountApp(ChoyCopyablePageTitle as any, {
        props: { text: '  User List  ', id: 't1' },
      });
      await flushPromises();
      const root = mounted.q('[data-testid=choy-copyable-page-title]') as HTMLElement | null;
      expect(root).not.toBeNull();
      expect(root?.getAttribute('id')).toBe('t1');
      expect(mounted.q('[data-testid=choy-copyable-page-title-copy]')).not.toBeNull();
      expect(mounted.q('[data-testid=choy-copyable-page-title-check]')).toBeNull();

      root!.click();
      await flushPromises();
      expect(writeText.calls.length).toBe(1);
      expect(writeText.calls[0]?.[0]).toBe('User List');
      expect(success.calls.length).toBe(1);
      expect(root?.getAttribute('title')).toBe('User List');
      expect(root?.getAttribute('aria-label') || '').toContain('User List');
      expect(mounted.q('[data-testid=choy-copyable-page-title-check]')).not.toBeNull();
      expect(mounted.q('[data-testid=choy-copyable-page-title-copy]')).toBeNull();

      // Rapid re-click while already copied must not stack another toast.
      root!.click();
      await flushPromises();
      expect(writeText.calls.length).toBe(2);
      expect(success.calls.length).toBe(1);
      mounted.unmount();
    } finally {
      g.navigator = prevNav;
      ChoyMessage.success = prevSuccess;
    }
  });

  test('clipboard failure toasts error and keeps copy icon', async () => {
    const writeText = fnRecorder(async () => {
      throw new Error('denied');
    });
    const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
    const prevNav = g.navigator;
    g.navigator = { clipboard: { writeText } };
    const prevError = ChoyMessage.error;
    const error = fnRecorder((_m?: string) => {});
    ChoyMessage.error = error as typeof ChoyMessage.error;
    try {
      const mounted = mountApp(ChoyCopyablePageTitle as any, {
        props: { text: 'Sessions' },
      });
      await flushPromises();
      (mounted.q('[data-testid=choy-copyable-page-title]') as HTMLElement).click();
      await flushPromises();
      expect(error.calls.length).toBe(1);
      expect(mounted.q('[data-testid=choy-copyable-page-title-check]')).toBeNull();
      expect(mounted.q('[data-testid=choy-copyable-page-title-copy]')).not.toBeNull();
      mounted.unmount();
    } finally {
      g.navigator = prevNav;
      ChoyMessage.error = prevError;
    }
  });

  test('icon slot stays opacity-0 until hover', async () => {
    const mounted = mountApp(ChoyCopyablePageTitle as any, {
      props: { text: 'Roles' },
    });
    await flushPromises();
    const icon = mounted.q('[data-testid=choy-copyable-page-title-icon]') as HTMLElement | null;
    expect(icon?.className || '').toContain('opacity-0');
    const root = mounted.q('[data-testid=choy-copyable-page-title]') as HTMLElement;
    root.dispatchEvent(new Event('mouseenter'));
    await nextTick();
    expect(icon?.className || '').toContain('opacity-100');
    mounted.unmount();
  });

  test('success icon returns to copy after timer and Enter copies', async () => {
    const writeText = fnRecorder(async () => undefined);
    const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
    const prevNav = g.navigator;
    g.navigator = { clipboard: { writeText } };
    const prevSuccess = ChoyMessage.success;
    ChoyMessage.success = fnRecorder((_m?: string) => {}) as typeof ChoyMessage.success;
    try {
      const mounted = mountApp(ChoyCopyablePageTitle as any, {
        props: { text: 'Companies' },
      });
      await flushPromises();
      const root = mounted.q('[data-testid=choy-copyable-page-title]') as HTMLElement;
      // QuickJS has no KeyboardEvent; attach key onto a cancelable Event.
      const enter = new Event('keydown', { bubbles: true, cancelable: true });
      Object.defineProperty(enter, 'key', { value: 'Enter' });
      root.dispatchEvent(enter);
      await flushPromises();
      expect(writeText.calls.length).toBe(1);
      expect(mounted.q('[data-testid=choy-copyable-page-title-check]')).not.toBeNull();

      await new Promise<void>((resolve) => setTimeout(resolve, 1600));
      await flushPromises();
      expect(mounted.q('[data-testid=choy-copyable-page-title-check]')).toBeNull();
      expect(mounted.q('[data-testid=choy-copyable-page-title-copy]')).not.toBeNull();
      mounted.unmount();
    } finally {
      g.navigator = prevNav;
      ChoyMessage.success = prevSuccess;
    }
  });

  test('unmount clears pending success timer', async () => {
    const writeText = fnRecorder(async () => undefined);
    const g = globalThis as {
      navigator?: { clipboard?: { writeText?: unknown } };
      clearTimeout: typeof clearTimeout;
      setTimeout: typeof setTimeout;
    };
    const prevNav = g.navigator;
    const realClearTimeout = g.clearTimeout.bind(globalThis);
    const realSetTimeout = g.setTimeout.bind(globalThis);
    const cleared = fnRecorder((_id?: unknown) => {});
    g.navigator = { clipboard: { writeText } };
    g.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      cleared(id);
      return realClearTimeout(id);
    }) as typeof clearTimeout;
    const prevSuccess = ChoyMessage.success;
    ChoyMessage.success = fnRecorder((_m?: string) => {}) as typeof ChoyMessage.success;
    try {
      const mounted = mountApp(ChoyCopyablePageTitle as any, {
        props: { text: 'Tokens' },
      });
      await flushPromises();
      (mounted.q('[data-testid=choy-copyable-page-title]') as HTMLElement).click();
      await flushPromises();
      expect(mounted.q('[data-testid=choy-copyable-page-title-check]')).not.toBeNull();
      const clearsBeforeUnmount = cleared.calls.length;
      mounted.unmount();
      expect(cleared.calls.length).toBeGreaterThan(clearsBeforeUnmount);
    } finally {
      g.navigator = prevNav;
      g.clearTimeout = realClearTimeout;
      g.setTimeout = realSetTimeout;
      ChoyMessage.success = prevSuccess;
    }
  });
});
