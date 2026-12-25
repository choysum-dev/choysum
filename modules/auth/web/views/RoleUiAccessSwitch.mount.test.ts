// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { nextTick } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import RoleUiAccessSwitch from './RoleUiAccessSwitch.vue';

test('RoleUiAccessSwitch emits when the local value changes', async () => {
  const updates: boolean[] = [];
  const mounted = mountApp(RoleUiAccessSwitch as any, {
    props: { modelValue: false, label: 'Allow', name: 'allow' },
    reactiveProps: true,
    on: {
      'onUpdate:modelValue': (value: boolean) => updates.push(value),
    },
  });
  await flushPromises();
  const ss = mounted.setupState() as any;
  ss.local = true;
  await nextTick();
  expect(updates).toEqual([true]);
  mounted.props.modelValue = true;
  await nextTick();
  mounted.unmount();
});
