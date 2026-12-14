// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createTranslate } from '@/web/web/i18n';

const MIN_PASSWORD_LENGTH = 6;

const { _t: _tAdminSetPasswordRule } = createTranslate('auth', {
  scope: 'web/dialogs/admin-set-password/AdminSetPasswordDialog',
});
void [
  _tAdminSetPasswordRule('New password is required'),
  _tAdminSetPasswordRule('Confirm new password is required'),
  _tAdminSetPasswordRule('Password must be at least 6 characters'),
  _tAdminSetPasswordRule('Passwords do not match'),
];

export type AdminSetPasswordClientRule = {
  required?: boolean;
  message?: string;
  validator?: (rule: unknown, value: unknown, cb: (error?: Error) => void) => void;
};

function ruleFromError(check: (value: unknown) => string): AdminSetPasswordClientRule {
  return {
    validator: (_rule: unknown, value: unknown, cb: (error?: Error) => void) => {
      const message = check(value);
      if (message) {
        cb(new Error(message));
        return;
      }
      cb();
    },
  };
}

export function adminSetPasswordNewError(value: unknown, t: (msg: string) => string): string {
  const raw = String(value ?? '');
  if (!raw) return t('New password is required');
  if (raw.length < MIN_PASSWORD_LENGTH) return t('Password must be at least 6 characters');
  return '';
}

export function adminSetPasswordConfirmError(
  value: unknown,
  newPassword: unknown,
  t: (msg: string) => string,
): string {
  const raw = String(value ?? '');
  if (!raw) return t('Confirm new password is required');
  if (raw !== String(newPassword ?? '')) return t('Passwords do not match');
  return '';
}

export function adminSetPasswordNewRules(t: (msg: string) => string): AdminSetPasswordClientRule[] {
  return [ruleFromError(value => adminSetPasswordNewError(value, t))];
}

export function adminSetPasswordConfirmRules(
  t: (msg: string) => string,
  getNewPassword: () => unknown,
): AdminSetPasswordClientRule[] {
  return [ruleFromError(value => adminSetPasswordConfirmError(value, getNewPassword(), t))];
}
