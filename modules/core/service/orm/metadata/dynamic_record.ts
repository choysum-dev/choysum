// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { FieldMetadata, FieldType } from './field';
import type { ModelMetadata } from './model';

const MODEL_NAME_FIELD_TYPES: ReadonlySet<FieldType> = new Set([
  'char',
  'varchar',
  'text',
  'selection',
]);

function isBlank(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === 'string') return !value.trim();
  if (typeof value === 'object' && !Array.isArray(value)) {
    const id = (value as { Id?: unknown }).Id;
    if (id == null) return true;
    return !String(id).trim();
  }
  return !String(value).trim();
}

function normalizeModelName(value: unknown): string {
  if (value == null) return '';
  return String(value).trim();
}

/**
 * Ensures each DynamicRecord declares a sibling model-name field of a scalar text type.
 */
export function validateModelDynamicRecordFields(meta: ModelMetadata): void {
  const fields = meta.fields;
  if (!fields) return;

  for (const [fieldName, fm] of fields) {
    if (!fm || fm.type !== 'DynamicRecord') continue;
    const modelField = typeof fm.modelField === 'string' ? fm.modelField.trim() : '';
    if (!modelField) {
      throw new Error(`@Field(${fieldName}) DynamicRecord requires modelField`);
    }
    const sibling = fields.get(modelField);
    if (!sibling) {
      throw new Error(`@Field(${fieldName}) modelField "${modelField}" does not exist on the model`);
    }
    if (!MODEL_NAME_FIELD_TYPES.has(sibling.type as FieldType)) {
      throw new Error(
        `@Field(${fieldName}) modelField "${modelField}" must be char/varchar/text/selection (got ${sibling.type})`,
      );
    }
  }
}

export type DynamicRecordPairMode = 'update' | 'create';

/**
 * Write-time pair rule for a full or partial payload.
 * - Rejects a non-blank id when the sibling model key is also present and blank.
 * - Create mode also rejects a non-blank id when the model key is omitted (no stored row).
 * - When selectionModels is set, rejects a non-blank model outside the allowlist.
 * - Update mode: if the model key is omitted, the existing row model is assumed.
 */
export function dynamicRecordPairError(
  fieldName: string,
  fm: FieldMetadata,
  row: Record<string, unknown>,
  mode: DynamicRecordPairMode = 'update',
): string | undefined {
  if (!fm || fm.type !== 'DynamicRecord') return undefined;
  const modelField = typeof fm.modelField === 'string' ? fm.modelField.trim() : '';
  if (!modelField) return `@Field(${fieldName}) DynamicRecord requires modelField`;

  const idPresent = Object.prototype.hasOwnProperty.call(row, fieldName);
  const modelPresent = Object.prototype.hasOwnProperty.call(row, modelField);
  if (!idPresent && !modelPresent) return undefined;

  if (idPresent && !isBlank(row[fieldName])) {
    if (mode === 'create') {
      if (!modelPresent || isBlank(row[modelField])) {
        return `@Field(${fieldName}) DynamicRecord id requires ${modelField}`;
      }
    } else if (modelPresent && isBlank(row[modelField])) {
      return `@Field(${fieldName}) DynamicRecord id requires ${modelField}`;
    }
  }

  if (modelPresent && !isBlank(row[modelField])) {
    const allow = Array.isArray(fm.selectionModels)
      ? fm.selectionModels.map(x => String(x).trim()).filter(Boolean)
      : [];
    if (allow.length > 0) {
      const model = normalizeModelName(row[modelField]);
      if (model && !allow.includes(model)) {
        return `@Field(${fieldName}) DynamicRecord model must be one of: ${allow.join(', ')}`;
      }
    }
  }

  return undefined;
}

/**
 * When an update blanks the sibling model without touching the id, clear the id so the pair
 * cannot remain inconsistent against a stored non-blank id.
 * An explicit `undefined` id is treated as omitted so cleanup still runs.
 * Cleared ids use blank string (not null) so notNull DynamicRecord columns accept the write.
 */
export function normalizeDynamicRecordUpdatePairs(
  meta: ModelMetadata,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const fields = meta.fields;
  if (!fields || !values) return values;
  let next: Record<string, unknown> | null = null;
  for (const [fieldName, fm] of fields) {
    if (!fm || fm.type !== 'DynamicRecord') continue;
    const modelField = typeof fm.modelField === 'string' ? fm.modelField.trim() : '';
    if (!modelField) continue;
    if (!Object.prototype.hasOwnProperty.call(values, modelField)) continue;
    if (!isBlank(values[modelField])) continue;
    if (Object.prototype.hasOwnProperty.call(values, fieldName) && values[fieldName] !== undefined) {
      continue;
    }
    if (!next) next = { ...values };
    next[fieldName] = '';
  }
  return next ?? values;
}

/**
 * Validates DynamicRecord pairs on a write payload (Create/Update values).
 */
export function assertDynamicRecordWritePairs(
  meta: ModelMetadata,
  row: Record<string, unknown>,
  mode: DynamicRecordPairMode = 'update',
): void {
  const fields = meta.fields;
  if (!fields || !row) return;
  for (const [fieldName, fm] of fields) {
    if (!fm || fm.type !== 'DynamicRecord') continue;
    const err = dynamicRecordPairError(fieldName, fm, row, mode);
    if (err) throw new Error(err);
  }
}
