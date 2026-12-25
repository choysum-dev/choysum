// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '../error';
import { createTranslate } from '@/web/web/i18n';
import { formatLoginError } from './login_form';

// Literal `_t` anchors keep RuleItem msgids in the auth catalog.
// `t('...')` parameters inside helpers are not scanned by i18n extract.
const { _t: _tRegisterRule } = createTranslate('auth', { scope: 'web/pages/Register' });
void [
  _tRegisterRule('Enter username'),
  _tRegisterRule('Username must be at least %s characters'),
  _tRegisterRule('Username can only contain letters, numbers, underscores, hyphens, and dots'),
  _tRegisterRule('Enter email address'),
  _tRegisterRule('Enter a valid email address'),
  _tRegisterRule('Enter password'),
  _tRegisterRule('Password must be at least %s characters'),
  _tRegisterRule('Re-enter password'),
  _tRegisterRule('Passwords do not match'),
  _tRegisterRule('You must agree to the Terms of Service and Privacy Policy'),
];

export type RegisterClientRule = {
  required?: boolean;
  message?: string;
  validator?: (rule: unknown, value: unknown, cb: (error?: Error) => void) => void;
};

export type RegisterFormFields = {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  agreeTerms: boolean;
};

function ruleFromError(check: (value: unknown) => string): RegisterClientRule {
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

export type RegisterRuleTranslate = (msg: string, ...args: unknown[]) => string;

export function registerUsernameError(
  value: unknown,
  t: RegisterRuleTranslate,
  minLength = 3
): string {
  const raw = String(value ?? '');
  if (!raw) return t('Enter username');
  const min = Number.isInteger(minLength) && minLength > 0 ? minLength : 3;
  if (raw.length < min) return t('Username must be at least %s characters', min);
  if (!/^[a-zA-Z0-9_\-\.]+$/.test(raw)) {
    return t('Username can only contain letters, numbers, underscores, hyphens, and dots');
  }
  return '';
}

export function registerEmailError(value: unknown, t: RegisterRuleTranslate): string {
  const raw = String(value ?? '');
  if (!raw) return t('Enter email address');
  if (!/^[\w-]+(\.[\w-]+)*@[\w-]+(\.[\w-]+)+$/.test(raw)) {
    return t('Enter a valid email address');
  }
  return '';
}

export function registerPasswordError(
  value: unknown,
  t: RegisterRuleTranslate,
  minLength = 6
): string {
  const raw = String(value ?? '');
  if (!raw) return t('Enter password');
  const min = Number.isInteger(minLength) && minLength > 0 ? minLength : 6;
  if (raw.length < min) return t('Password must be at least %s characters', min);
  return '';
}

export function registerConfirmPasswordError(
  value: unknown,
  password: unknown,
  t: RegisterRuleTranslate,
): string {
  const raw = String(value ?? '');
  if (!raw) return t('Re-enter password');
  if (raw !== String(password ?? '')) return t('Passwords do not match');
  return '';
}

export function registerAgreeTermsError(value: unknown, t: RegisterRuleTranslate): string {
  if (value !== true) {
    return t('You must agree to the Terms of Service and Privacy Policy');
  }
  return '';
}

export function registerUsernameRules(
  t: RegisterRuleTranslate,
  minLength = 3
): RegisterClientRule[] {
  return [ruleFromError(value => registerUsernameError(value, t, minLength))];
}

export function registerEmailRules(t: RegisterRuleTranslate): RegisterClientRule[] {
  return [ruleFromError(value => registerEmailError(value, t))];
}

export function registerPasswordRules(
  t: RegisterRuleTranslate,
  minLength = 6
): RegisterClientRule[] {
  return [ruleFromError(value => registerPasswordError(value, t, minLength))];
}

export function registerConfirmPasswordRules(
  t: RegisterRuleTranslate,
  getPassword: () => unknown,
): RegisterClientRule[] {
  return [ruleFromError(value => registerConfirmPasswordError(value, getPassword(), t))];
}

export function registerAgreeTermsRules(t: RegisterRuleTranslate): RegisterClientRule[] {
  return [ruleFromError(value => registerAgreeTermsError(value, t))];
}

export function validateRegisterForm(
  form: RegisterFormFields,
  t: RegisterRuleTranslate,
  mins?: { usernameMinLength?: number; passwordMinLength?: number }
): string[] {
  return [
    registerUsernameError(form.username, t, mins?.usernameMinLength),
    registerEmailError(form.email, t),
    registerPasswordError(form.password, t, mins?.passwordMinLength),
    registerConfirmPasswordError(form.confirmPassword, form.password, t),
    registerAgreeTermsError(form.agreeTerms, t),
  ].filter(Boolean);
}

/**
 * Create the account then log in. Field rules run in FormView before this;
 * empty credentials are a last guard if submit bypasses those rules.
 */
export async function runRegisterSubmit(opts: {
  loading: boolean;
  username: string;
  email: string;
  password: string;
  registerFailedMessage: string;
  loginFailedMessage: string;
  register: (username: string, email: string, password: string) => Promise<unknown>;
  login: (username: string, password: string) => Promise<unknown>;
  setError: (message: string) => void;
}): Promise<boolean> {
  if (opts.loading) return false;
  opts.setError('');
  const username = String(opts.username ?? '').trim();
  const email = String(opts.email ?? '').trim();
  if (!username || !email || !opts.password) {
    return false;
  }
  try {
    await opts.register(username, email, opts.password);
  } catch (err) {
    if (err instanceof ChoysumError) {
      opts.setError(err.message || opts.registerFailedMessage);
    } else {
      console.error('Registration flow failed:', err);
      opts.setError(opts.registerFailedMessage);
    }
    return false;
  }
  try {
    await opts.login(username, opts.password);
    return true;
  } catch (err) {
    opts.setError(formatLoginError(err, opts.loginFailedMessage));
    return false;
  }
}
