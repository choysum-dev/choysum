// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { nextTick } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyChatterComposer from './ChoyChatterComposer.vue';

type ComposerExposed = {
  setDraft: (text: string) => void;
  submit: () => void;
  clear: () => void;
};

describe('ChoyChatterComposer', () => {
  test('posts trimmed body, clears draft, and shows posting label', async () => {
    const posts: string[] = [];
    const mounted = mountApp(ChoyChatterComposer as any, {
      props: { posting: false },
      reactiveProps: true,
      on: { onPost: (body: string) => posts.push(body) },
    });
    await flushPromises();

    const ta = mounted.q('textarea') as HTMLTextAreaElement | null;
    expect(ta).toBeTruthy();
    expect(String(ta!.getAttribute('placeholder') || '')).toContain('Write a comment');
    expect(String(ta!.getAttribute('name') || '')).toBe('choy_chatter_body');
    expect(String(ta!.getAttribute('id') || '').length).toBeGreaterThan(0);
    expect(String(ta!.getAttribute('autocomplete') || '')).toBe('off');
    expect(String(ta!.getAttribute('aria-label') || '')).toContain('Write a comment');
    expect(mounted.q('[data-anchor="choy.chatter.composer.panel"]')).toBeTruthy();
    // Idle: compact; toolbar hidden until focus/draft.
    expect(mounted.q('[data-anchor="choy.chatter.composer"]')?.getAttribute('data-expanded')).toBe(
      'false',
    );
    expect(mounted.q('[data-anchor="choy.chatter.composer.toolbar"]')).toBeNull();

    const api = mounted.root as ComposerExposed;
    api.setDraft('  hello  ');
    await nextTick();
    expect(mounted.q('[data-anchor="choy.chatter.composer"]')?.getAttribute('data-expanded')).toBe(
      'true',
    );
    const shortcut = mounted.q('[data-anchor="choy.chatter.composer.shortcut"]');
    expect(shortcut).toBeTruthy();
    expect(String(shortcut!.textContent || '')).toMatch(/(Ctrl|⌘)\+Enter to post/);
    api.submit();
    await flushPromises();
    expect(posts).toEqual(['hello']);

    api.clear();
    await nextTick();
    // After clear, empty submit is a no-op.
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
    const mounted = mountApp(ChoyChatterComposer as any, {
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
    const mounted = mountApp(ChoyChatterComposer as any, {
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
    const mounted = mountApp(ChoyChatterComposer as any, {
      props: { posting: false },
      reactiveProps: true,
    });
    await flushPromises();
    const root = mounted.q('[data-anchor="choy.chatter.composer"]') as HTMLElement | null;
    expect(root?.getAttribute('data-expanded')).toBe('false');
    expect(mounted.q('textarea')?.getAttribute('rows')).toBe('1');

    const state = mounted.setupState() as { onFocus: () => void; onBlur: () => void };
    state.onFocus();
    await nextTick();
    expect(root?.getAttribute('data-expanded')).toBe('true');
    expect(mounted.q('textarea')?.getAttribute('rows')).toBe('3');
    expect(mounted.q('[data-anchor="choy.chatter.composer.toolbar"]')).not.toBeNull();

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
});
