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

/**
 * Write-time pair rule for a full or partial payload.
 * Rejects a non-blank id when the sibling model key is also present and blank.
 * If the model key is omitted (partial update), the existing row model is assumed.
 */
export function dynamicRecordPairError(
  fieldName: string,
  fm: FieldMetadata,
  row: Record<string, unknown>,
): string | undefined {
  if (!fm || fm.type !== 'DynamicRecord') return undefined;
  const modelField = typeof fm.modelField === 'string' ? fm.modelField.trim() : '';
  if (!modelField) return `@Field(${fieldName}) DynamicRecord requires modelField`;
  if (!Object.prototype.hasOwnProperty.call(row, fieldName)) return undefined;
  if (isBlank(row[fieldName])) return undefined;
  if (!Object.prototype.hasOwnProperty.call(row, modelField)) return undefined;
  if (isBlank(row[modelField])) {
    return `@Field(${fieldName}) DynamicRecord id requires ${modelField}`;
  }
  return undefined;
}

/**
 * Validates DynamicRecord pairs on a write payload (Create/Update values).
 * Skips DynamicRecord fields absent from `row` so partial updates stay valid.
 */
export function assertDynamicRecordWritePairs(meta: ModelMetadata, row: Record<string, unknown>): void {
  const fields = meta.fields;
  if (!fields || !row) return;
  for (const [fieldName, fm] of fields) {
    if (!fm || fm.type !== 'DynamicRecord') continue;
    const err = dynamicRecordPairError(fieldName, fm, row);
    if (err) throw new Error(err);
  }
}
