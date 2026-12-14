// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mount, flushPromises } from '@choysum/test-utils';
import { buildPageMountGlobal } from '@choysum/page-mount';
import { restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoySelectionField from '@/web/web/components/field/ChoySelectionField.vue';
import NotificationFormView from './NotificationFormView.vue';

test('NotificationFormView mounts with Source field in the form shell', async () => {
  stubSfc(ChoySelectionField as any, {
    name: 'ChoySelectionField',
    props: { prop: { type: String, required: true }, readonly: Boolean, store: Object },
    setup(props: { prop: string; readonly?: boolean }) {
      return () =>
        h('div', {
          'data-test': `selection-field-${props.prop}`,
          'data-readonly': props.readonly ? 'true' : 'false',
        });
    },
  } as any);

  const store = { $id: 'fe-stub-notification-form-store', records: {} };
  const wrapper = mount(NotificationFormView as any, {
    props: { store, viewMode: 'readonly' },
    global: buildPageMountGlobal({
      route: { path: '/message/notifications/n1', fullPath: '/message/notifications/n1' },
    }),
  });
  try {
    await flushPromises();
    const root = wrapper.element as HTMLElement;
    const sourceField = root.querySelector('[data-test="selection-field-Source"]');
    expect(sourceField).toBeTruthy();
    expect(sourceField?.getAttribute('data-readonly')).toBe('true');
  } finally {
    wrapper.unmount();
    restoreSfc(ChoySelectionField as any);
  }
});