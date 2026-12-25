// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  adminSetPasswordConfirmError,
  adminSetPasswordConfirmRules,
  adminSetPasswordNewError,
  adminSetPasswordNewRules,
} from './admin_set_password';

const t = (msg: string, ...args: unknown[]) => {
  let i = 0;
  return msg.replace(/%s/g, () => String(args[i++] ?? ''));
};

test('adminSetPassword field errors: required / length / mismatch', () => {
  expect(adminSetPasswordNewError('', t)).toBe('New password is required');
  expect(adminSetPasswordNewError(null, t)).toBe('New password is required');
  expect(adminSetPasswordNewError('abc', t)).toBe('Password must be at least 6 characters');
  expect(adminSetPasswordConfirmError('', 'newpass', t)).toBe('Confirm new password is required');
  expect(adminSetPasswordConfirmError('other', 'newpass', t)).toBe('Passwords do not match');
  expect(adminSetPasswordConfirmError('newpass', 'newpass', t)).toBe('');
});

test('adminSetPassword rules: validator callbacks for error and success', () => {
  const next = adminSetPasswordNewRules(t)[0];
  let err: Error | undefined;
  next.validator?.(null, '', e => {
    err = e;
  });
  expect(err?.message).toBe('New password is required');
  err = undefined;
  next.validator?.(null, 'newpass', e => {
    err = e;
  });
  expect(err).toBeUndefined();

  const confirm = adminSetPasswordConfirmRules(t, () => 'newpass')[0];
  confirm.validator?.(null, 'newpass', e => {
    err = e;
  });
  expect(err).toBeUndefined();
});