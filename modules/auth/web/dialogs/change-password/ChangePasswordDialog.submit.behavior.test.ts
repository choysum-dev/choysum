// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { nextTick, reactive } from 'vue';

import { ChoyMessage } from '@/web';
import { useAuthStore } from '@/auth/web/stores/auth';
import { hashPasswordClient } from '@/auth/web/stores/auth/utils';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';

import ChangePasswordDialog from './ChangePasswordDialog.vue';

type SubmitSetup = {
  onSubmit: (ctx: { formData: Record<string, unknown> }) => Promise<unknown>;
  resetForm: () => void;
  formStore: { getField: (name: string) => unknown; setField: (name: string, v: unknown) => void };
  userStore: { ChangePassword?: (...args: unknown[]) => Promise<unknown> };
  saving: boolean | { value: boolean };
};

function unwrapRef<T>(v: T | { value: T }): T {
  if (typeof v === 'object' && v != null && 'value' in (v as object)) {
    return (v as { value: T }).value;
  }
  return v as T;
}

describe('ChangePasswordDialog submit / reset', () => {
  const changePassword = fnRecorder(async (_payload: Record<string, unknown>) => ({}));
  const refreshToken = fnRecorder(async (_force?: boolean) => undefined);
  const messageErrors: string[] = [];
  const messageSuccess: string[] = [];
  // Capture once so afterEach never restores undefined if beforeEach fails early.
  let origError: typeof ChoyMessage.error = ChoyMessage.error.bind(ChoyMessage);
  let origSuccess: typeof ChoyMessage.success = ChoyMessage.success.bind(ChoyMessage);

  beforeEach(() => {
    ensureMessageSpies();
    changePassword.mockReset();
    changePassword.mockImplementation(async () => ({}));
    refreshToken.mockReset();
    refreshToken.mockImplementation(async () => undefined);
  });

  afterEach(() => {
    ChoyMessage.error = origError;
    ChoyMessage.success = origSuccess;
  });

  function ensureMessageSpies() {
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
  }

  async function mountDialog(extraAuth: Record<string, unknown> = {}) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore() as any;
    auth.currentUser = { Id: 'u1', Username: 'ada', ...(extraAuth.currentUser as object) };
    auth.identity = { userId: 'u1' };
    auth.refreshToken = refreshToken;
    if (extraAuth.clearUsername) {
      auth.currentUser = { Id: 'u1' };
    }
    const props = reactive({ modelValue: true });
    const m = mountApp(ChangePasswordDialog as any, {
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
    // Patch the live store instance (factory replace is easy to miss with cached RPC stores).
    (ss.userStore as any).ChangePassword = changePassword;
    return { m, props, auth, ss };
  }

  test('onSubmit: missing username surfaces error and skips RPC', async () => {
    const { m, props, ss } = await mountDialog({ clearUsername: true });
    const out = await ss.onSubmit({
      formData: { CurrentPassword: 'oldpass', NewPassword: 'newpass1' },
    });
    expect(out).toMatchObject({ handled: true, skipSuccessMessage: true });
    expect(changePassword.calls.length).toBe(0);
    expect(messageErrors.some(s => /missing username/i.test(s))).toBe(true);
    expect(props.modelValue).toBe(true);
    m.unmount();
  });

  test('onSubmit: hashes credentials, ChangePassword, refresh, success close', async () => {
    const { m, props, ss } = await mountDialog();
    const out = await ss.onSubmit({
      formData: { CurrentPassword: 'oldpass', NewPassword: 'newpass1' },
    });
    expect(out).toMatchObject({ handled: true, skipSuccessMessage: true });
    expect(changePassword.calls.length).toBe(1);
    const payload = changePassword.calls[0]![0] as Record<string, unknown>;
    expect(payload.CurrentPassword).toBe(await hashPasswordClient('oldpass', 'ada'));
    expect(payload.NewPassword).toBe(await hashPasswordClient('newpass1', 'ada'));
    expect(refreshToken.calls.length).toBe(1);
    expect(messageSuccess.some(s => /Password changed/i.test(s))).toBe(true);
    expect(props.modelValue).toBe(false);
    expect(unwrapRef(ss.saving)).toBe(false);
    m.unmount();
  });

  test('onSubmit: ChangePassword failure keeps dialog open with error', async () => {
    changePassword.mockImplementation(async () => {
      throw new Error('bad current password');
    });
    const { m, props, ss } = await mountDialog();
    await ss.onSubmit({
      formData: { CurrentPassword: 'oldpass', NewPassword: 'newpass1' },
    });
    expect(props.modelValue).toBe(true);
    expect(messageErrors.some(s => /bad current password/i.test(s))).toBe(true);
    expect(refreshToken.calls.length).toBe(0);
    expect(unwrapRef(ss.saving)).toBe(false);
    m.unmount();
  });

  test('onSubmit: refreshToken failure still reports success and closes', async () => {
    refreshToken.mockImplementation(async () => {
      throw new Error('refresh boom');
    });
    const { m, props, ss } = await mountDialog();
    await ss.onSubmit({
      formData: { CurrentPassword: 'oldpass', NewPassword: 'newpass1' },
    });
    expect(changePassword.calls.length).toBe(1);
    expect(messageSuccess.some(s => /Password changed/i.test(s))).toBe(true);
    expect(props.modelValue).toBe(false);
    m.unmount();
  });

  test('resetForm clears password fields', async () => {
    const { m, ss } = await mountDialog();
    ss.formStore.setField('CurrentPassword', 'x');
    ss.formStore.setField('NewPassword', 'y');
    ss.formStore.setField('ConfirmPassword', 'z');
    ss.resetForm();
    expect(ss.formStore.getField('CurrentPassword')).toBe('');
    expect(ss.formStore.getField('NewPassword')).toBe('');
    expect(ss.formStore.getField('ConfirmPassword')).toBe('');
    m.unmount();
  });
});

