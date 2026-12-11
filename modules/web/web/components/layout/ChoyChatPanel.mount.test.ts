// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import ChoyChatPanel from './ChoyChatPanel.vue';

const capsChat = { message: true, chat: true, audit: false, document: false };
const capsNoChat = { message: true, chat: false, audit: false, document: false };

describe('ChoyChatPanel mount', () => {
  test('renders engine when caps.chat is true', async () => {
    const wrapper = mountApp(ChoyChatPanel as any, {
      props: { class: 'ms-1' },
      provide: { [CollaborationCapsKey]: capsChat },
    });
    await flushPromises();
    const engine = wrapper.q('[data-testid="chat-panel-engine"]');
    expect(engine).not.toBeNull();
    expect(String(engine?.getAttribute('class') || '').includes('ms-1')).toBe(true);
    expect(wrapper.q('[data-anchor="choy.chat-panel"]')).not.toBeNull();
    wrapper.unmount();
  });

  test('renders the bubble when caps.message is true and caps.chat is false', async () => {
    const wrapper = mountApp(ChoyChatPanel as any, {
      provide: { [CollaborationCapsKey]: capsNoChat },
    });
    await flushPromises();
    expect(wrapper.q('[data-testid="chat-panel-engine"]')).not.toBeNull();
    expect(wrapper.q('[data-anchor="choy.chat-panel"]')).not.toBeNull();
    wrapper.unmount();
  });

  test('renders nothing when caps.message is false', async () => {
    const wrapper = mountApp(ChoyChatPanel as any, {
      provide: { [CollaborationCapsKey]: { message: false, chat: false, audit: false, document: false } },
    });
    await flushPromises();
    expect(wrapper.q('[data-testid="chat-panel-engine"]')).toBeNull();
    expect(wrapper.q('[data-anchor="choy.chat-panel"]')).toBeNull();
    wrapper.unmount();
  });
});
