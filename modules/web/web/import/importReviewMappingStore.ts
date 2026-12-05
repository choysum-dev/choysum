// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createUiModelStore, type UiModelStore } from '@/web/web/stores/uiModelStore';
import type { SelectionItem } from '@/web/web/stores/modelStore';

export type ImportReviewFieldOption = { value: string; label: string; group?: string };

function compactFieldLabel(value: string, _label: string): string {
  return String(value || '').trim();
}

/** Catalog options plus CSV headers as identity candidates. */
export function buildImportReviewFieldOptions(
  headers: string[],
  fieldOptions: ImportReviewFieldOption[] | null | undefined,
): ImportReviewFieldOption[] {
  const byValue = new Map<string, ImportReviewFieldOption>();
  for (const o of fieldOptions ?? []) {
    const value = String(o.value ?? '').trim();
    if (!value) continue;
    byValue.set(value, {
      value,
      label: compactFieldLabel(value, String(o.label || o.value || '')),
      group: o.group,
    });
  }
  for (const h of headers ?? []) {
    const value = String(h ?? '').trim();
    if (!value || byValue.has(value)) continue;
    byValue.set(value, { value, label: value });
  }
  return [...byValue.values()];
}

export function sanitizeImportReviewHeaderFieldName(header: string, used: Set<string>): string {
  let base = String(header || '')
    .trim()
    .replace(/[^\w]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  if (!base) base = 'column';
  if (/^\d/.test(base)) base = `c_${base}`;
  let name = base;
  let seq = 2;
  while (used.has(name)) {
    name = `${base}_${seq}`;
    seq += 1;
  }
  used.add(name);
  return name;
}

function selectionValueSet(items: SelectionItem[]): Set<string> {
  return new Set(items.map(item => String(item.value ?? '').trim()).filter(Boolean));
}

/**
 * Resolve the select value for a CSV header. Parent mapping wins; empty / missing path
 * is null (placeholder = ignore). Without a parent mapping, identity-map only catalog
 * paths (or every header when the catalog is empty).
 */
export function desiredImportReviewStoreValue(
  header: string,
  mapping: Record<string, string>,
  fieldOptions: ImportReviewFieldOption[],
  valid: Set<string>,
): string | null {
  if (Object.prototype.hasOwnProperty.call(mapping ?? {}, header)) {
    const raw = String(mapping?.[header] ?? '').trim();
    if (!raw) return null;
    return valid.has(raw) ? raw : null;
  }
  const catalogPaths = new Set(fieldOptions.map(o => String(o.value ?? '').trim()).filter(Boolean));
  if (catalogPaths.size === 0) {
    return valid.has(header) ? header : null;
  }
  return catalogPaths.has(header) && valid.has(header) ? header : null;
}

export type CreateImportReviewMappingStoreResult = {
  store: UiModelStore;
  propByHeader: Record<string, string>;
};

/** Stable field-name map for CSV headers (same rules as createImportReviewMappingStore). */
export function buildImportReviewPropByHeader(headers: string[]): Record<string, string> {
  const used = new Set<string>();
  const propByHeader: Record<string, string> = {};
  for (const header of headers ?? []) {
    propByHeader[header] = sanitizeImportReviewHeaderFieldName(header, used);
  }
  return propByHeader;
}

/** Build a UiModelStore of selection fields for CSV header → model path mapping. */
export function createImportReviewMappingStore(args: {
  headers: string[];
  fieldOptions?: ImportReviewFieldOption[] | null;
  mapping?: Record<string, string> | null;
  storeId: string;
}): CreateImportReviewMappingStoreResult {
  const headers = args.headers ?? [];
  const catalogOptions = args.fieldOptions ?? [];
  // Selection list unions catalog + CSV headers; identity defaults still use catalog only.
  const selectionOptions = buildImportReviewFieldOptions(headers, catalogOptions);
  const mapping = args.mapping ?? {};
  const selection: SelectionItem[] = selectionOptions.map(opt => ({
    value: opt.value,
    label: opt.label || opt.value,
    group: opt.group,
  }));
  const valid = selectionValueSet(selection);
  const propByHeader = buildImportReviewPropByHeader(headers);
  const fields = headers.map(header => ({
    name: propByHeader[header]!,
    label: header,
    type: 'selection' as const,
    selection,
  }));
  const initialValues: Record<string, unknown> = {};
  for (const header of headers) {
    const prop = propByHeader[header]!;
    initialValues[prop] = desiredImportReviewStoreValue(header, mapping, catalogOptions, valid);
  }
  return {
    store: createUiModelStore({
      storeId: args.storeId,
      fields,
      initialValues,
    }),
    propByHeader,
  };
}
