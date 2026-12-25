// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Per-application platform model short names injected by the host builder.
 * Keep in lockstep with injectappmodel DefaultSpecs().
 * core itself injects TranslationTerm only; FieldDefault / AppSetting /
 * PropertyDefinition skip application core.
 */
export const PLATFORM_APP_MODEL_NAMES = [
  'TranslationTerm',
  'FieldDefault',
  'AppSetting',
  'PropertyDefinition',
] as const;

export type PlatformAppModelName = (typeof PLATFORM_APP_MODEL_NAMES)[number];

const PLATFORM_APP_MODEL_NAME_SET = new Set<string>(PLATFORM_APP_MODEL_NAMES);

/** Whether `name` is a catalogued per-app platform model short name. */
export function isPlatformAppModelName(name: string): name is PlatformAppModelName {
  return PLATFORM_APP_MODEL_NAME_SET.has(String(name ?? '').trim());
}
