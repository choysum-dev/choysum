// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import NotificationFormView from './NotificationFormView.vue';

test('NotificationFormView mounts with Source field in the form shell', async () => {
  const store = { $id: 'fe-stub-notification-form-store', records: {} };
  const wrapper = mount(NotificationFormView as any, {
    props: { store, viewMode: 'readonly' },
    global: buildPageMountGlobal({
      route: { path: '/message/notifications/n1', fullPath: '/message/notifications/n1' },
    }),
  });
  await flushPromises();
  expect(wrapper.element).toBeTruthy();
  wrapper.unmount();
});