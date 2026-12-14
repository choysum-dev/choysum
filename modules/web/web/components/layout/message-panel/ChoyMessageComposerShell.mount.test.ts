// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import ChoyMessageComposerShell from './ChoyMessageComposerShell.vue';

describe('ChoyMessageComposerShell mount', () => {
  test('thread variant shows draft chrome and exposes focus', async () => {
    const wrapper = mountApp(ChoyMessageComposerShell as any, {
      props: {
        variant: 'thread',
        modelValue: 'hi',
        errorMessage: 'send failed',
      },
      on: {
        'onUpdate:modelValue': () => {},
        onSubmit: () => {},
      },
    });
    await flushPromises();
    expect(wrapper.text()).toContain('send failed');
    expect(wrapper.q('[data-test=chat-draft]')).not.toBeNull();
    expect(wrapper.q('[data-test=chat-send-hint]')).not.toBeNull();
    const exposed = wrapper.root as { focusDraft?: () => Promise<void> } | null;
    if (exposed?.focusDraft) await exposed.focusDraft();
    const state = wrapper.setupState() as {
      onDraftKeydown?: (e: {
        key: string;
        shiftKey: boolean;
        isComposing: boolean;
        preventDefault(): void;
      }) => void;
    };
    let submitted = 0;
    const tracked = mountApp(ChoyMessageComposerShell as any, {
      props: { variant: 'thread', modelValue: 'x' },
      on: {
        'onUpdate:modelValue': () => {},
        onSubmit: () => {
          submitted += 1;
        },
      },
    });
    await flushPromises();
    const keyState = tracked.setupState() as typeof state;
    keyState.onDraftKeydown?.({ key: 'a', shiftKey: false, isComposing: false, preventDefault() {} });
    keyState.onDraftKeydown?.({ key: 'Enter', shiftKey: true, isComposing: false, preventDefault() {} });
    keyState.onDraftKeydown?.({ key: 'Enter', shiftKey: false, isComposing: true, preventDefault() {} });
    keyState.onDraftKeydown?.({ key: 'Enter', shiftKey: false, isComposing: false, preventDefault() {} });
    expect(submitted).toBe(1);
    (tracked.q('form') as HTMLFormElement | null)?.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
    expect(submitted).toBe(2);
    const updState = tracked.setupState() as {
      onModelValueUpdate?: (value: string | number | null | undefined) => void;
    };
    let next = '';
    const modelTracked = mountApp(ChoyMessageComposerShell as any, {
      props: { variant: 'thread', modelValue: 'a' },
      on: {
        'onUpdate:modelValue': (v: string) => {
          next = v;
        },
      },
    });
    await flushPromises();
    const modelState = modelTracked.setupState() as typeof updState;
    modelState.onModelValueUpdate?.('typed');
    expect(next).toBe('typed');
    modelState.onModelValueUpdate?.(null);
    expect(next).toBe('');
    let submitClicks = 0;
    const submitTracked = mountApp(ChoyMessageComposerShell as any, {
      props: { variant: 'discussion', modelValue: 'go' },
      on: {
        'onUpdate:modelValue': () => {},
        onSubmit: () => {
          submitClicks += 1;
        },
      },
    });
    await flushPromises();
    (submitTracked.setupState() as { onSubmitClick?: () => void }).onSubmitClick?.();
    expect(submitClicks).toBe(1);
    submitTracked.unmount();
    modelTracked.unmount();
    tracked.unmount();
    wrapper.unmount();
  });

  test('discussion hides attachment slot; thread shows it when document cap is on', async () => {
    const discussion = mountApp(ChoyMessageComposerShell as any, {
      props: {
        variant: 'discussion',
        modelValue: '',
        posting: true,
      },
      on: {
        'onUpdate:modelValue': () => {},
        onSubmit: () => {},
      },
      provide: {
        [CollaborationCapsKey]: { message: true, channels: true, audit: false, document: true },
      },
      slots: {
        attachments: () => h('span', { 'data-testid': 'chat-attach-slot' }, 'attach'),
      },
    });
    await flushPromises();
    expect(discussion.q('[data-test=chat-comment-draft]')).not.toBeNull();
    expect(discussion.q('[data-testid=chat-attach-slot]')).toBeNull();
    discussion.unmount();

    const thread = mountApp(ChoyMessageComposerShell as any, {
      props: {
        variant: 'thread',
        modelValue: '',
        posting: true,
      },
      on: {
        'onUpdate:modelValue': () => {},
        onSubmit: () => {},
      },
      provide: {
        [CollaborationCapsKey]: { message: true, channels: true, audit: false, document: true },
      },
      slots: {
        attachments: () => h('span', { 'data-testid': 'chat-attach-slot' }, 'attach'),
      },
    });
    await flushPromises();
    expect(thread.q('[data-testid=chat-attach-slot]')).not.toBeNull();
    const send = thread.q('[data-test=chat-send]') as HTMLButtonElement | null;
    expect(send?.disabled).toBe(true);
    thread.unmount();
  });

  test('discussion and thread keydown submit rules', async () => {
    for (const variant of ['discussion', 'thread'] as const) {
      let submitted = 0;
      const wrapper = mountApp(ChoyMessageComposerShell as any, {
        props: { variant, modelValue: 'hi' },
        on: {
          'onUpdate:modelValue': () => {},
          onSubmit: () => {
            submitted += 1;
          },
        },
      });
      await flushPromises();
      const state = wrapper.setupState() as {
        onDraftKeydown?: (e: {
          key: string;
          shiftKey: boolean;
          isComposing: boolean;
          preventDefault(): void;
        }) => void;
      };
      state.onDraftKeydown?.({ key: 'Enter', shiftKey: true, isComposing: false, preventDefault() {} });
      state.onDraftKeydown?.({ key: 'Enter', shiftKey: false, isComposing: true, preventDefault() {} });
      state.onDraftKeydown?.({ key: 'Enter', shiftKey: false, isComposing: false, preventDefault() {} });
      expect(submitted).toBe(1);
      wrapper.unmount();
    }
  });
});