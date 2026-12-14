// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { nextTick, reactive } from 'vue';

import { ChoyMessage } from '@/web';
import { hashPasswordClient } from '@/auth/web/stores/auth/utils';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';

import AdminSetPasswordDialog from './AdminSetPasswordDialog.vue';

type SubmitSetup = {
  onSubmit: (ctx: { formData: Record<string, unknown> }) => Promise<unknown>;
  resetForm: () => void;
  formStore: { getField: (name: string) => unknown; setField: (name: string, v: unknown) => void };
  userStore: { SetPassword?: (...args: unknown[]) => Promise<unknown> };
  saving: boolean | { value: boolean };
};

function unwrapRef<T>(v: T | { value: T }): T {
  if (typeof v === 'object' && v != null && 'value' in (v as object)) {
    return (v as { value: T }).value;
  }
  return v as T;
}

describe('AdminSetPasswordDialog submit / reset', () => {
  const setPassword = fnRecorder(async (_payload: Record<string, unknown>) => ({ Ok: true }));
  const messageErrors: string[] = [];
  const messageSuccess: string[] = [];
  let origError: typeof ChoyMessage.error = ChoyMessage.error.bind(ChoyMessage);
  let origSuccess: typeof ChoyMessage.success = ChoyMessage.success.bind(ChoyMessage);

  beforeEach(() => {
    messageErrors.length = 0;
    messageSuccess.length = 0;
    origError ??= ChoyMessage.error.bind(ChoyMessage);
    origSuccess ??= ChoyMessage.success.bind(ChoyMessage);
    ChoyMessage.error = ((msg: string, opts?: Parameters<typeof ChoyMessage.error>[1]) => {
      messageErrors.push(String(msg));
      return origError(msg, opts);
    }) as typeof ChoyMessage.error;
    ChoyMessage.success = ((msg: string, opts?: Parameters<typeof ChoyMessage.success>[1]) => {
      messageSuccess.push(String(msg));
      return origSuccess(msg, opts);
    }) as typeof ChoyMessage.success;
    setPassword.mockReset();
    setPassword.mockImplementation(async () => ({ Ok: true }));
  });

  afterEach(() => {
    ChoyMessage.error = origError;
    ChoyMessage.success = origSuccess;
  });

  async function mountDialog(extraProps: Record<string, unknown> = {}) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const props = reactive({
      modelValue: true,
      recordId: 'u1',
      username: 'ada',
      ...extraProps,
    });
    const onSuccess = fnRecorder(() => undefined);
    (props as { onSuccess?: () => void }).onSuccess = onSuccess;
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
    const ss = m.setupState() as SubmitSetup;
    (ss.userStore as any).SetPassword = setPassword;
    return { m, props, ss, onSuccess };
  }

  test('onSubmit: missing user id surfaces error and skips RPC', async () => {
    const { m, props, ss } = await mountDialog({ recordId: '' });
    const out = await ss.onSubmit({ formData: { NewPassword: 'newpass1', ConfirmPassword: 'newpass1' } });
    expect(out).toMatchObject({ handled: true, skipSuccessMessage: true });
    expect(setPassword.calls.length).toBe(0);
    expect(messageErrors.some(s => /missing user id/i.test(s))).toBe(true);
    expect(props.modelValue).toBe(true);
    m.unmount();
  });

  test('onSubmit: missing username surfaces error and skips RPC', async () => {
    const { m, props, ss } = await mountDialog({ username: '' });
    const out = await ss.onSubmit({ formData: { NewPassword: 'newpass1', ConfirmPassword: 'newpass1' } });
    expect(out).toMatchObject({ handled: true, skipSuccessMessage: true });
    expect(setPassword.calls.length).toBe(0);
    expect(messageErrors.some(s => /missing username/i.test(s))).toBe(true);
    expect(props.modelValue).toBe(true);
    m.unmount();
  });

  test('onSubmit: hashes password, SetPassword, success close', async () => {
    const { m, props, ss, onSuccess } = await mountDialog();
    const out = await ss.onSubmit({ formData: { NewPassword: 'newpass1', ConfirmPassword: 'newpass1' } });
    expect(out).toMatchObject({ handled: true, skipSuccessMessage: true });
    expect(setPassword.calls.length).toBe(1);
    const payload = setPassword.calls[0]![0] as Record<string, unknown>;
    expect(payload.UserId).toBe('u1');
    expect(payload.Password).toBe(await hashPasswordClient('newpass1', 'ada'));
    expect(onSuccess.calls.length).toBe(1);
    expect(messageSuccess.some(s => /Password set/i.test(s))).toBe(true);
    expect(props.modelValue).toBe(false);
    expect(unwrapRef(ss.saving)).toBe(false);
    m.unmount();
  });

  test('onSubmit: SetPassword failure keeps dialog open with error', async () => {
    setPassword.mockImplementation(async () => {
      throw new Error('set failed');
    });
    const { m, props, ss } = await mountDialog();
    await ss.onSubmit({ formData: { NewPassword: 'newpass1', ConfirmPassword: 'newpass1' } });
    expect(props.modelValue).toBe(true);
    expect(messageErrors.some(s => /set failed/i.test(s))).toBe(true);
    expect(unwrapRef(ss.saving)).toBe(false);
    m.unmount();
  });

  test('resetForm clears password fields', async () => {
    const { m, ss } = await mountDialog();
    ss.formStore.setField('NewPassword', 'x');
    ss.formStore.setField('ConfirmPassword', 'y');
    ss.resetForm();
    expect(ss.formStore.getField('NewPassword')).toBe('');
    expect(ss.formStore.getField('ConfirmPassword')).toBe('');
    m.unmount();
  });
});