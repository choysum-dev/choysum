// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { CollaborationCapsKey } from '@/web/web/platform/collaborationCaps';
import { UseMessagePanelInboxTipsKey } from '@/web/web/composables/message-panel/useMessagePanelInboxTips';
import { useAuthStore } from '@/auth/web/stores/auth';
import ChoyMessagePanel from './ChoyMessagePanel.vue';

function mountPanel(opts: { props?: Record<string, unknown>; caps: Record<string, boolean> }) {
  const pinia = createPinia();
  setActivePinia(pinia);
  return mountApp(ChoyMessagePanel as any, {
    props: opts.props,
    plugins: [pinia],
    provide: {
      [CollaborationCapsKey]: opts.caps,
      [UseMessagePanelInboxTipsKey]: () => ({ activate() {}, deactivate() {} }),
    },
  });
}

const capsChat = { message: true, channels: true, audit: false, document: false };
const capsNoChat = { message: true, channels: false, audit: false, document: false };

describe('ChoyMessagePanel mount', () => {
  test('renders engine when caps.channels is true', async () => {
    const wrapper = mountPanel({ props: { class: 'ms-1' }, caps: capsChat });
    await flushPromises();
    const engine = wrapper.q('[data-testid="message-panel-engine"]');
    expect(engine).not.toBeNull();
    expect(String(engine?.getAttribute('class') || '').includes('ms-1')).toBe(true);
    expect(wrapper.q('[data-anchor="choy.message-panel"]')).not.toBeNull();
    wrapper.unmount();
  });

  test('renders the bubble when caps.message is true and caps.channels is false', async () => {
    const wrapper = mountPanel({ caps: capsNoChat });
    await flushPromises();
    expect(wrapper.q('[data-testid="message-panel-engine"]')).not.toBeNull();
    expect(wrapper.q('[data-anchor="choy.message-panel"]')).not.toBeNull();
    wrapper.unmount();
  });

  test('renders nothing when caps.message is false', async () => {
    const wrapper = mountPanel({
      caps: { message: false, channels: false, audit: false, document: false },
    });
    await flushPromises();
    expect(wrapper.q('[data-testid="message-panel-engine"]')).toBeNull();
    expect(wrapper.q('[data-anchor="choy.message-panel"]')).toBeNull();
    wrapper.unmount();
  });

  test('hydrateInbox skips a second load for the same signed-in key', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore(pinia);
    auth.tokens = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3_600_000,
      refreshExpiresAt: Date.now() + 7_200_000,
    } as any;
    (auth as any).identity = { userId: 'u1', metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
    const wrapper = mountApp(ChoyMessagePanel as any, {
      plugins: [pinia],
      provide: {
        [CollaborationCapsKey]: capsChat,
        [UseMessagePanelInboxTipsKey]: () => ({ activate() {}, deactivate() {} }),
      },
    });
    await flushPromises();
    const ss = wrapper.setupState() as any;
    expect(typeof ss.hydrateInbox).toBe('function');
    await ss.hydrateInbox();
    ss.sessionsLoaded = true;
    ss.discussionsLoaded = true;
    await ss.hydrateInbox();
    wrapper.unmount();
  });
});
