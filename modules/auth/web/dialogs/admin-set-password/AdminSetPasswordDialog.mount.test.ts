// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { nextTick, reactive } from 'vue';

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import AdminSetPasswordDialog from './AdminSetPasswordDialog.vue';

describe('AdminSetPasswordDialog form-dialog shell', () => {
  test('mounts with shell chrome and onFooterCancel closes', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const props = reactive({ modelValue: true, recordId: 'u1', username: 'ada' });
    const m = mountApp(AdminSetPasswordDialog as any, {
      props,
      reactiveProps: true,
      plugins: [pinia],
      on: {
        'onUpdate:modelValue': (v: boolean) => {
          props.modelValue = v;
        },
      },
    });
    await flushPromises();
    await nextTick();

    const ss = m.setupState() as {
      formViewRef: unknown;
      onFooterCancel: () => Promise<void>;
      dismissible: boolean | { value: boolean };
      embeddedFormChrome: Record<string, unknown>;
    };
    expect(ss.formViewRef != null || ss.embeddedFormChrome?.embedded === true).toBe(true);
    expect(ss.embeddedFormChrome?.embedded).toBe(true);
    expect(typeof ss.onFooterCancel).toBe('function');

    await ss.onFooterCancel();
    await flushPromises();
    expect(props.modelValue).toBe(false);
    m.unmount();
  });

  test('uses Change password copy when the user already has a usable password', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const m = mountApp(AdminSetPasswordDialog as any, {
      props: { modelValue: true, recordId: 'u1', username: 'ada', hasUsablePassword: true },
      plugins: [pinia],
    });
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as {
      dialogTitle: string | { value: string };
      dialogDescription: string | { value: string };
    };
    const title =
      typeof ss.dialogTitle === 'object' && ss.dialogTitle != null && 'value' in ss.dialogTitle
        ? ss.dialogTitle.value
        : ss.dialogTitle;
    const description =
      typeof ss.dialogDescription === 'object' && ss.dialogDescription != null && 'value' in ss.dialogDescription
        ? ss.dialogDescription.value
        : ss.dialogDescription;
    expect(String(title)).toBe('Change password');
    expect(String(description)).toContain('Change the login password');
    m.unmount();
  });
});