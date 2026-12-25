// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createTranslate } from '@/web/web/i18n';

const { _t: _tAdminSetPasswordRule } = createTranslate('auth', {
  scope: 'web/dialogs/admin-set-password/AdminSetPasswordDialog',
});
void [
  _tAdminSetPasswordRule('New password is required'),
  _tAdminSetPasswordRule('Confirm new password is required'),
  _tAdminSetPasswordRule('Password must be at least %s characters'),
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

export type AdminSetPasswordRuleTranslate = (msg: string, ...args: unknown[]) => string;

export function adminSetPasswordNewError(
  value: unknown,
  t: AdminSetPasswordRuleTranslate,
  minLength = 6
): string {
  const raw = String(value ?? '');
  if (!raw) return t('New password is required');
  const min = Number.isInteger(minLength) && minLength > 0 ? minLength : 6;
  if (raw.length < min) return t('Password must be at least %s characters', min);
  return '';
}

export function adminSetPasswordConfirmError(
  value: unknown,
  newPassword: unknown,
  t: AdminSetPasswordRuleTranslate,
): string {
  const raw = String(value ?? '');
  if (!raw) return t('Confirm new password is required');
  if (raw !== String(newPassword ?? '')) return t('Passwords do not match');
  return '';
}

export function adminSetPasswordNewRules(
  t: AdminSetPasswordRuleTranslate,
  minLength = 6
): AdminSetPasswordClientRule[] {
  return [ruleFromError(value => adminSetPasswordNewError(value, t, minLength))];
}

export function adminSetPasswordConfirmRules(
  t: AdminSetPasswordRuleTranslate,
  getNewPassword: () => unknown,
): AdminSetPasswordClientRule[] {
  return [ruleFromError(value => adminSetPasswordConfirmError(value, getNewPassword(), t))];
}
