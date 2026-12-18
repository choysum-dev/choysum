// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { nextTick } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyCommentComposer from './ChoyCommentComposer.vue';

type ComposerExposed = {
  setDraft: (text: string) => void;
  submit: () => void;
  clear: () => void;
};

describe('ChoyCommentComposer', () => {
  test('posts trimmed body, clears draft, and shows posting label', async () => {
    const posts: string[] = [];
    const mounted = mountApp(ChoyCommentComposer as any, {
      props: { posting: false },
      reactiveProps: true,
      on: { onPost: (body: string) => posts.push(body) },
    });
    await flushPromises();

    const ta = mounted.q('textarea') as HTMLTextAreaElement | null;
    expect(ta).toBeTruthy();
    expect(String(ta!.getAttribute('placeholder') || '')).toContain('Write a comment');
    expect(String(ta!.getAttribute('name') || '')).toBe('choy_comments_body');
    expect(String(ta!.getAttribute('id') || '').length).toBeGreaterThan(0);
    expect(String(ta!.getAttribute('autocomplete') || '')).toBe('off');
    expect(String(ta!.getAttribute('aria-label') || '')).toContain('Write a comment');
    const root = mounted.q('[data-anchor="choy.comments.composer"]') as HTMLElement | null;
    expect(root).toBeTruthy();
    expect(root!.className).not.toContain('bg-muted');
    const panel = mounted.q('[data-anchor="choy.comments.composer.panel"]') as HTMLElement | null;
    expect(panel).toBeTruthy();
    expect(panel!.className).toContain('border-border/80');
    expect(panel!.className).toContain('focus-within:border-ring');
    expect(panel!.className).toContain('focus-within:bg-card');
    expect(panel!.className).toContain('bg-transparent');
    const textarea = mounted.q('[data-slot="textarea"]') as HTMLElement | null;
    expect(textarea).toBeTruthy();
    expect(textarea!.className).toContain('bg-transparent');
    // Idle: compact; toolbar hidden until focus/draft.
    expect(mounted.q('[data-anchor="choy.comments.composer"]')?.getAttribute('data-expanded')).toBe(
      'false',
    );
    expect(mounted.q('[data-anchor="choy.comments.composer.toolbar"]')).toBeNull();
    expect(mounted.q('textarea')?.getAttribute('rows')).toBe('1');

    const api = mounted.root as ComposerExposed;
    api.setDraft('  hello  ');
    await nextTick();
    expect(mounted.q('[data-anchor="choy.comments.composer"]')?.getAttribute('data-expanded')).toBe(
      'true',
    );
    expect(mounted.q('textarea')?.getAttribute('rows')).toBe('2');
    const shortcut = mounted.q('[data-anchor="choy.comments.composer.shortcut"]');
    expect(shortcut).toBeTruthy();
    expect(String(shortcut!.textContent || '')).toMatch(/(Ctrl|⌘)\+Enter to post/);
    api.submit();
    await flushPromises();
    expect(posts).toEqual(['hello']);

    api.clear();
    await nextTick();
    // After clear, empty submit is a no-op and chrome collapses.
    expect(mounted.q('[data-anchor="choy.comments.composer"]')?.getAttribute('data-expanded')).toBe(
      'false',
    );
    api.submit();
    await flushPromises();
    expect(posts).toEqual(['hello']);

    mounted.props.posting = true;
    await nextTick();
    expect(mounted.text()).toContain('Posting');
    // Guard: submit must be a no-op while a post is already in flight.
    api.setDraft('second');
    api.submit();
    await flushPromises();
    expect(posts).toEqual(['hello']);
    mounted.unmount();
  });

  test('respects placeholder/postLabel props and skips empty submit', async () => {
    const posts: string[] = [];
    const mounted = mountApp(ChoyCommentComposer as any, {
      props: {
        placeholder: 'Say something',
        postLabel: 'Send',
        disabled: false,
      },
      on: { onPost: (body: string) => posts.push(body) },
    });
    await flushPromises();
    expect(mounted.q('textarea')?.getAttribute('placeholder')).toBe('Say something');
    (mounted.root as ComposerExposed).setDraft('hi');
    await nextTick();
    expect(mounted.text()).toContain('Send');

    (mounted.root as ComposerExposed).setDraft('');
    await nextTick();
    (mounted.root as ComposerExposed).submit();
    await flushPromises();
    expect(posts).toEqual([]);
    mounted.unmount();
  });

  test('blank placeholder/postLabel fall back to defaults', async () => {
    const mounted = mountApp(ChoyCommentComposer as any, {
      props: {
        placeholder: '   ',
        postLabel: '',
      },
    });
    await flushPromises();
    expect(String(mounted.q('textarea')?.getAttribute('placeholder') || '')).toContain('Write a comment');
    // Post label appears once expanded (draft keeps toolbar open).
    (mounted.root as ComposerExposed).setDraft('x');
    await nextTick();
    expect(mounted.text()).toContain('Post');
    mounted.unmount();
  });

  test('expands on focus and collapses after clear when empty', async () => {
    const mounted = mountApp(ChoyCommentComposer as any, {
      props: { posting: false },
      reactiveProps: true,
    });
    await flushPromises();
    const root = mounted.q('[data-anchor="choy.comments.composer"]') as HTMLElement | null;
    expect(root?.getAttribute('data-expanded')).toBe('false');
    expect(mounted.q('textarea')?.getAttribute('rows')).toBe('1');

    const state = mounted.setupState() as {
      onFocus: () => void;
      onBlur: () => void;
      onPanelMouseDown: (event: MouseEvent) => void;
    };
    state.onFocus();
    await nextTick();
    expect(root?.getAttribute('data-expanded')).toBe('true');
    expect(mounted.q('textarea')?.getAttribute('rows')).toBe('2');
    expect(mounted.q('[data-anchor="choy.comments.composer.toolbar"]')).not.toBeNull();

    state.onBlur();
    await nextTick();
    expect(root?.getAttribute('data-expanded')).toBe('false');

    (mounted.root as ComposerExposed).setDraft('keep open');
    await nextTick();
    state.onBlur();
    await nextTick();
    // Draft keeps the expanded chrome even without focus.
    expect(root?.getAttribute('data-expanded')).toBe('true');

    (mounted.root as ComposerExposed).clear();
    await nextTick();
    expect(root?.getAttribute('data-expanded')).toBe('false');
    mounted.unmount();
  });

  test('panel mousedown expands; skips when disabled or posting', async () => {
    const mounted = mountApp(ChoyCommentComposer as any, {
      props: { posting: false, disabled: false },
      reactiveProps: true,
    });
    await flushPromises();
    const state = mounted.setupState() as {
      onPanelMouseDown: (event: MouseEvent) => void;
      onBlur: () => void;
    };
    const rootSel = '[data-anchor="choy.comments.composer"]';
    const textareaTarget = { closest: () => null, tagName: 'TEXTAREA' };
    state.onPanelMouseDown({ target: textareaTarget } as unknown as MouseEvent);
    await nextTick();
    expect(mounted.q(rootSel)?.getAttribute('data-expanded')).toBe('true');

    // Button/link targets are ignored.
    state.onBlur();
    await nextTick();
    state.onPanelMouseDown({
      target: { closest: () => ({}), tagName: 'DIV' },
    } as unknown as MouseEvent);
    await nextTick();
    expect(mounted.q(rootSel)?.getAttribute('data-expanded')).toBe('false');

    // Non-textarea panel click expands and schedules focusField.
    state.onPanelMouseDown({
      target: { closest: () => null, tagName: 'DIV' },
    } as unknown as MouseEvent);
    await nextTick();
    await flushPromises();
    expect(mounted.q(rootSel)?.getAttribute('data-expanded')).toBe('true');
    state.onBlur();
    try {
      (document.activeElement as { blur?: () => void } | null)?.blur?.();
    } catch {
      // minimal DOM may not implement blur
    }
    await flushPromises();
    expect(mounted.q(rootSel)?.getAttribute('data-expanded')).toBe('false');

    mounted.props.disabled = true;
    await nextTick();
    state.onPanelMouseDown({ target: textareaTarget } as unknown as MouseEvent);
    await nextTick();
    expect(mounted.q(rootSel)?.getAttribute('data-expanded')).toBe('false');

    mounted.props.disabled = false;
    mounted.props.posting = true;
    await nextTick();
    // Posting itself keeps the composer expanded.
    expect(mounted.q(rootSel)?.getAttribute('data-expanded')).toBe('true');
    mounted.unmount();
  });

  test('submit is a no-op while connectivity is unreachable', async () => {
    const { createPinia, setActivePinia } = await import('pinia');
    const { useConnectivityStore } = await import('@/web/web/stores/connectivityStore');
    setActivePinia(createPinia());
    useConnectivityStore().markUnreachable();

    const posts: string[] = [];
    const mounted = mountApp(ChoyCommentComposer as any, {
      props: { posting: false },
      on: { onPost: (body: string) => posts.push(body) },
    });
    await flushPromises();
    (mounted.root as ComposerExposed).setDraft('offline');
    (mounted.root as ComposerExposed).submit();
    await flushPromises();
    expect(posts).toEqual([]);
    mounted.unmount();
  });

  test('shortcut hint prefers Ctrl on non-Apple navigator.platform', async () => {
    const g = globalThis as {
      navigator?: { platform?: string; userAgent?: string };
    };
    const hadOwn = Object.prototype.hasOwnProperty.call(g, 'navigator');
    const prev = g.navigator;
    Object.defineProperty(g, 'navigator', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: {
        ...(prev || {}),
        platform: 'Win32',
        userAgent: 'Windows',
      },
    });
    try {
      const mounted = mountApp(ChoyCommentComposer as any, {
        props: { posting: false },
      });
      await flushPromises();
      (mounted.root as ComposerExposed).setDraft('x');
      await nextTick();
      expect(
        String(mounted.q('[data-anchor="choy.comments.composer.shortcut"]')?.textContent || ''),
      ).toContain('Ctrl+Enter');
      mounted.unmount();
    } finally {
      if (hadOwn) {
        Object.defineProperty(g, 'navigator', {
          configurable: true,
          enumerable: true,
          writable: true,
          value: prev,
        });
      } else {
        try {
          delete (g as { navigator?: unknown }).navigator;
        } catch {
          Object.defineProperty(g, 'navigator', {
            configurable: true,
            value: undefined,
          });
        }
      }
    }
  });
});
