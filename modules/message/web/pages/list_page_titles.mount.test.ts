// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Message collection pages expose translated titles through ChoyPage.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { ChoyPage } from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChannelList from './ChannelList.vue';
import ChannelMemberList from './ChannelMemberList.vue';
import FollowerList from './FollowerList.vue';
import MessageList from './MessageList.vue';
import MessageSubtypeList from './MessageSubtypeList.vue';
import NotificationList from './NotificationList.vue';
import ChannelListView from '../views/ChannelListView.vue';
import ChannelMemberListView from '../views/ChannelMemberListView.vue';
import FollowerListView from '../views/FollowerListView.vue';
import MessageListView from '../views/MessageListView.vue';
import MessageSubtypeListView from '../views/MessageSubtypeListView.vue';
import NotificationListView from '../views/NotificationListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const cases = [
  { Page: ChannelList, View: ChannelListView, title: 'Channels', path: '/message/channels' },
  { Page: ChannelMemberList, View: ChannelMemberListView, title: 'Channel Members', path: '/message/channel-members' },
  { Page: FollowerList, View: FollowerListView, title: 'Followers', path: '/message/followers' },
  { Page: MessageList, View: MessageListView, title: 'Messages', path: '/message/messages' },
  { Page: MessageSubtypeList, View: MessageSubtypeListView, title: 'Subtypes', path: '/message/subtypes' },
  { Page: NotificationList, View: NotificationListView, title: 'Notifications', path: '/message/notifications' },
] as const;

function stubPageChrome(View: unknown) {
  stubSfc(ChoyPage as any, {
    name: 'ChoyPage',
    props: ['title', 'store'],
    setup(props: { title?: string }, { slots }: any) {
      return () => h('div', { 'data-testid': 'message-list-page', 'data-title': props.title || '' }, slots.default?.());
    },
  } as any);
  stubSfc(View as any, {
    name: 'ListViewStub',
    setup: () => () => h('div', { 'data-stub': 'ListView' }),
  } as any);
}

for (const item of cases) {
  test(`${(item.Page as any).name || item.title} renders a translated page title`, async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: item.path, fullPath: item.path, params: {}, meta: {} },
    });
    stubPageChrome(item.View);
    const mounted = mountApp(item.Page as any, {
      plugins: [pinia, router as any],
    });
    try {
      await flushPromises();
      expect(mounted.q('[data-testid=message-list-page]')?.getAttribute('data-title')).toBe(item.title);
    } finally {
      mounted.unmount();
      restoreSfc(ChoyPage as any);
      restoreSfc(item.View as any);
    }
  });
}
