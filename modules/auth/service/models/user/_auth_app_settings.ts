// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { pool, type AppSettingModelCtor } from '@/core/service';
import { withRecordRuleAndFieldRuleBypass } from '@/core/service/api/authz_bypass';

/** When `'1'`, Login/Register may persist a valid client IANA timezone onto an empty User.Timezone. */
export const PERSIST_BROWSER_TIMEZONE_KEY = 'persist_browser_timezone';
/** When `'1'`, anonymous Register is allowed. */
export const ALLOW_SELF_REGISTRATION_KEY = 'allow_self_registration';
/** Minimum plaintext password length for set-password forms and plaintext wire paths. */
export const PASSWORD_MIN_LENGTH_KEY = 'password.min_length';
/** Minimum username length for Register and CompleteInitialSetup. */
export const USERNAME_MIN_LENGTH_KEY = 'username.min_length';

export const DEFAULT_PERSIST_BROWSER_TIMEZONE = '1';
export const DEFAULT_ALLOW_SELF_REGISTRATION = '1';
export const DEFAULT_PASSWORD_MIN_LENGTH = 6;
export const DEFAULT_USERNAME_MIN_LENGTH = 3;

/** Public auth policy returned to anonymous and signed-in clients. */
export type PublicAuthPolicy = {
  AllowSelfRegistration: boolean;
  PasswordMinLength: number;
  UsernameMinLength: number;
};

async function readAuthSetting(key: string, defaultValue: string): Promise<string> {
  const value = await withRecordRuleAndFieldRuleBypass(() =>
    pool<AppSettingModelCtor>('auth', 'AppSetting').Get(key, defaultValue)
  );
  if (value == null) return defaultValue;
  return String(value);
}

/** `'1'` is on; any other stored value is off. Missing rows use `defaultValue`. */
export function parseEnabledFlag(raw: string | null | undefined, defaultValue: string): boolean {
  const text = String(raw ?? defaultValue).trim();
  return text === '1';
}

/** Positive integer strings are kept; otherwise `fallback`. */
export function parsePositiveIntSetting(raw: string | null | undefined, fallback: number): number {
  const text = String(raw ?? '').trim();
  if (!/^[0-9]+$/.test(text)) return fallback;
  const n = Number.parseInt(text, 10);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return n;
}

/** True when Login/Register should persist a valid client timezone onto an empty user timezone. */
export async function isPersistBrowserTimezoneEnabled(): Promise<boolean> {
  const raw = await readAuthSetting(PERSIST_BROWSER_TIMEZONE_KEY, DEFAULT_PERSIST_BROWSER_TIMEZONE);
  return parseEnabledFlag(raw, DEFAULT_PERSIST_BROWSER_TIMEZONE);
}

/** True when anonymous self-registration is allowed. */
export async function isSelfRegistrationAllowed(): Promise<boolean> {
  const raw = await readAuthSetting(ALLOW_SELF_REGISTRATION_KEY, DEFAULT_ALLOW_SELF_REGISTRATION);
  return parseEnabledFlag(raw, DEFAULT_ALLOW_SELF_REGISTRATION);
}

/**
 * Read the public auth policy snapshot.
 * Missing or invalid rows fall back to product defaults.
 */
export async function readPublicAuthPolicy(): Promise<PublicAuthPolicy> {
  const [allowRaw, passwordRaw, usernameRaw] = await Promise.all([
    readAuthSetting(ALLOW_SELF_REGISTRATION_KEY, DEFAULT_ALLOW_SELF_REGISTRATION),
    readAuthSetting(PASSWORD_MIN_LENGTH_KEY, String(DEFAULT_PASSWORD_MIN_LENGTH)),
    readAuthSetting(USERNAME_MIN_LENGTH_KEY, String(DEFAULT_USERNAME_MIN_LENGTH)),
  ]);
  return {
    AllowSelfRegistration: parseEnabledFlag(allowRaw, DEFAULT_ALLOW_SELF_REGISTRATION),
    PasswordMinLength: parsePositiveIntSetting(passwordRaw, DEFAULT_PASSWORD_MIN_LENGTH),
    UsernameMinLength: parsePositiveIntSetting(usernameRaw, DEFAULT_USERNAME_MIN_LENGTH),
  };
}
