// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createTranslate } from '@/web/web/i18n';

// Literal `_t` anchors keep RuleItem msgids in the auth catalog.
const { _t: _tChangePasswordRule } = createTranslate('auth', {
  scope: 'web/dialogs/change-password/ChangePasswordDialog',
});
void [
  _tChangePasswordRule('Current password is required'),
  _tChangePasswordRule('New password is required'),
  _tChangePasswordRule('Confirm new password is required'),
  _tChangePasswordRule('Password must be at least %s characters'),
  _tChangePasswordRule('Passwords do not match'),
  _tChangePasswordRule('New password must differ from the current password'),
];

export type ChangePasswordForm = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
};

export type ChangePasswordClientRule = {
  required?: boolean;
  message?: string;
  validator?: (rule: unknown, value: unknown, cb: (error?: Error) => void) => void;
};

function ruleFromError(check: (value: unknown) => string): ChangePasswordClientRule {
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

export type ChangePasswordRuleTranslate = (msg: string, ...args: unknown[]) => string;

export function changePasswordCurrentError(value: unknown, t: ChangePasswordRuleTranslate): string {
  if (value == null || value === '') return t('Current password is required');
  return '';
}

export function changePasswordNewError(
  value: unknown,
  currentPassword: unknown,
  t: ChangePasswordRuleTranslate,
  minLength = 6
): string {
  const raw = String(value ?? '');
  if (!raw) return t('New password is required');
  const min = Number.isInteger(minLength) && minLength > 0 ? minLength : 6;
  if (raw.length < min) return t('Password must be at least %s characters', min);
  if (raw === String(currentPassword ?? '')) {
    return t('New password must differ from the current password');
  }
  return '';
}

export function changePasswordConfirmError(
  value: unknown,
  newPassword: unknown,
  t: ChangePasswordRuleTranslate,
): string {
  const raw = String(value ?? '');
  if (!raw) return t('Confirm new password is required');
  if (raw !== String(newPassword ?? '')) return t('Passwords do not match');
  return '';
}

export function changePasswordCurrentRules(t: ChangePasswordRuleTranslate): ChangePasswordClientRule[] {
  return [ruleFromError(value => changePasswordCurrentError(value, t))];
}

export function changePasswordNewRules(
  t: ChangePasswordRuleTranslate,
  getCurrentPassword: () => unknown,
  minLength = 6
): ChangePasswordClientRule[] {
  return [ruleFromError(value => changePasswordNewError(value, getCurrentPassword(), t, minLength))];
}

export function changePasswordConfirmRules(
  t: ChangePasswordRuleTranslate,
  getNewPassword: () => unknown,
): ChangePasswordClientRule[] {
  return [ruleFromError(value => changePasswordConfirmError(value, getNewPassword(), t))];
}

/**
 * Aggregate client validation (tests / non-field callers).
 * Returns the first error message, or null when valid.
 */
export function validateChangePasswordForm(
  form: ChangePasswordForm,
  messages: {
    currentRequired: string;
    newRequired: string;
    confirmRequired: string;
    tooShort: string;
    mismatch: string;
    sameAsCurrent: string;
  },
): string | null {
  const mapped: Record<string, string> = {
    'Current password is required': messages.currentRequired,
    'New password is required': messages.newRequired,
    'Confirm new password is required': messages.confirmRequired,
    'Password must be at least %s characters': messages.tooShort,
    'Passwords do not match': messages.mismatch,
    'New password must differ from the current password': messages.sameAsCurrent,
  };
  const t = (key: string) =>
    key === 'Password must be at least %s characters' ? messages.tooShort : mapped[key] ?? key;
  return (
    changePasswordCurrentError(form.currentPassword, t) ||
    changePasswordNewError(form.newPassword, form.currentPassword, t) ||
    changePasswordConfirmError(form.confirmPassword, form.newPassword, t) ||
    null
  );
}
