// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createTranslate } from '@/core/service/i18n';
import { createDomainNormalizationBridge } from '@/core/service/utils/domain_normalization_bridge';
import {
  assertCodeRequired as assertCodeRequiredCore,
  assertName as assertNameCore,
  normalizeCodeOptional as normalizeCodeOptionalCore,
  normalizeNullableString as normalizeNullableStringCore,
  requireRefId as requireRefIdCore,
} from '@/core/service/utils/normalization';

const { _t } = createTranslate('base');
const bridge = createDomainNormalizationBridge('base', _t, { invalidArgumentCode: 'INVALID_ARGUMENT' });
/** Throw a base-domain INVALID_ARGUMENT error. */
export const fail = bridge.fail;

/** Map a domain-agnostic normalization failure into base-domain INVALID_ARGUMENT. */
export const mapNormalizationToBase = bridge.mapNormalizationError;

/** Validate a required translated field: string or `{ lang: string }` map. */
export const assertRequiredTranslatedText = bridge.assertRequiredTranslatedText;

/** Normalize an optional code field: trim, optionally uppercase. */
export const normalizeCodeOptional = normalizeCodeOptionalCore;

/** Normalize an optional string field: trim, null/undefined → null, empty → null. */
export const normalizeNullableString = normalizeNullableStringCore;

/**
 * Validate a required code field: trim, optionally uppercase, fail if empty.
 */
export function assertCodeRequired(value: unknown, opts?: { uppercase?: boolean }): string {
  return mapNormalizationToBase(
    () => assertCodeRequiredCore(value, opts),
    () => _t('Code is required', { scope: 'service/models/_base_bridge' })
  );
}

/**
 * Validate a required name field: trim, fail if empty.
 */
export function assertName(value: unknown): string {
  return mapNormalizationToBase(
    () => assertNameCore(value),
    () => _t('Name is required', { scope: 'service/models/_base_bridge' })
  );
}

/**
 * Resolve and require a reference ID, failing with INVALID_ARGUMENT if empty.
 */
export function assertRefId(value: unknown, fieldName: string): string {
  return mapNormalizationToBase(
    () => requireRefIdCore(value),
    () => _t('%s is required', { scope: 'service/models/_base_bridge' }, fieldName)
  );
}
