// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import ChoyChatComposerShell from './ChoyChatComposerShell.vue';

describe('ChoyChatComposerShell mount', () => {
  test('thread variant shows draft chrome and exposes focus', async () => {
    const wrapper = mountApp(ChoyChatComposerShell as any, {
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
    wrapper.unmount();
  });

  test('discussion variant and document attachment slot', async () => {
    const wrapper = mountApp(ChoyChatComposerShell as any, {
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
        [CollaborationCapsKey]: { message: true, chat: true, audit: false, document: true },
      },
      slots: {
        attachments: () => h('span', { 'data-testid': 'chat-attach-slot' }, 'attach'),
      },
    });
    await flushPromises();
    expect(wrapper.q('[data-test=chat-comment-draft]')).not.toBeNull();
    expect(wrapper.q('[data-testid=chat-attach-slot]')).not.toBeNull();
    const send = wrapper.q('[data-test=chat-comment-send]') as HTMLButtonElement | null;
    expect(send?.disabled).toBe(true);
    wrapper.unmount();
  });
});