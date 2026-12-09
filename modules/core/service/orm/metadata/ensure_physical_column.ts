// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { FieldMetadata } from './field';

/**
 * Ensure a field has physical column metadata for persisted @Compute.
 * Rebuilds from storageHints when SqlCompute previously cleared `column`.
 */
export function ensurePhysicalColumn(fieldMeta: FieldMetadata): FieldMetadata {
  if (fieldMeta.column != null) return fieldMeta;

  const hints = fieldMeta.storageHints;
  const column: Record<string, unknown> = {};
  if (hints?.required === true) column.notNull = true;
  if (hints?.indexed === true) column.index = true;
  // Match @Field: size is logical-only for translate / companyDependent maps.
  if (hints?.size != null && !fieldMeta.translate && !fieldMeta.companyDependent) {
    column.size = hints.size;
  }
  if (hints?.precision != null) column.precision = hints.precision;
  if (hints?.scale != null) column.scale = hints.scale;

  return {
    ...fieldMeta,
    column: column as FieldMetadata['column'],
  };
}
