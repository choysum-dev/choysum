// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveFieldLabel } from '@/web/web/composables/resolveFieldLabel';
import { resolveSelectionOptionLabel } from '@/web/web/composables/resolveSelectionOptionLabel';
import type { TermReference } from '@/core/service/i18n';
import { getGlobalComposer } from '@/web/web/i18n';
import { createModelStore } from '@/web/web/stores/registry';
import type { CommentsRecordEventRow } from './commentsTypes';
import type { FormatTrackedDisplayOpts } from './commentsHelpers';

const RELATION_ENVELOPE_TYPES = new Set(['ManyToOne', 'ManyToOneId']);
const RELATION_ID_LIST_TYPES = new Set(['ManyToManyIds']);

type ModelStoreLike = {
  ensureFieldsGet?: (names: string[]) => Promise<unknown>;
  getFieldMeta?: (name: string) => { selection?: unknown; relationModel?: string; stringText?: TermReference } | undefined;
  metadata?: { fields?: Record<string, { selection?: unknown; relationModel?: string; stringText?: TermReference }> };
  BrowseMany?: (ids: string[], fields: string[]) => Promise<unknown[]>;
  getFieldsGetTranslatedString?: (name: string) => string | undefined;
};

export type TrackedDisplayOptsDeps = {
  createModelStore?: (model: string) => ModelStoreLike;
  getGlobalComposer?: () => unknown;
};

function envelopeParts(
  value: unknown,
): { type: string; inner: unknown } | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value) || !('v' in value)) {
    return null;
  }
  const { t, v } = value as { t?: unknown; v: unknown };
  return { type: String(t || '').trim(), inner: v };
}

/** Collect relation ids from a tracked value envelope (M2O or ManyToManyIds). */
export function relationIdsFromEnvelope(value: unknown): string[] {
  const parts = envelopeParts(value);
  if (!parts) return [];
  if (RELATION_ENVELOPE_TYPES.has(parts.type)) {
    if (parts.inner == null || typeof parts.inner !== 'object' || Array.isArray(parts.inner)) return [];
    const id = String((parts.inner as { id?: unknown }).id ?? '').trim();
    return id ? [id] : [];
  }
  if (RELATION_ID_LIST_TYPES.has(parts.type) && Array.isArray(parts.inner)) {
    const out: string[] = [];
    for (const item of parts.inner) {
      const id = String(item ?? '').trim();
      if (id) out.push(id);
    }
    return out;
  }
  return [];
}

/** Exported for unit coverage of relation envelope parsing (single M2O id). */
export function relationIdFromEnvelope(value: unknown): string | null {
  const ids = relationIdsFromEnvelope(value);
  return ids[0] ?? null;
}

function collectTrackedFieldNames(recordEvents: CommentsRecordEventRow[]): string[] {
  const names = new Set<string>();
  for (const row of recordEvents) {
    const fieldName = String(row?.FieldName || '').trim();
    if (fieldName) names.add(fieldName);
  }
  return [...names];
}

/**
 * Builds display opts for tracked envelopes: active lang, selection labels, relation names.
 * Ensures FieldsGet overlays so selection options are present (static ClientModel meta
 * often only carries selectionKind until FieldsGet runs).
 */
export async function buildTrackedDisplayOpts(
  threadModel: string,
  recordEvents: CommentsRecordEventRow[] | null | undefined,
  lang?: string | null,
  booleanLabels?: { trueLabel?: string; falseLabel?: string } | null,
  deps: TrackedDisplayOptsDeps = {},
): Promise<FormatTrackedDisplayOpts> {
  const createStore = deps.createModelStore || (createModelStore as unknown as TrackedDisplayOptsDeps['createModelStore'])!;
  const resolveComposer = deps.getGlobalComposer || getGlobalComposer;
  const opts: FormatTrackedDisplayOpts = {
    lang: String(lang || '').trim() || null,
    selectionLabels: new Map(),
    selectionLabelsByField: new Map(),
    relationLabels: new Map(),
    booleanTrueLabel: booleanLabels?.trueLabel || null,
    booleanFalseLabel: booleanLabels?.falseLabel || null,
  };
  const model = String(threadModel || '').trim();
  if (!model || !recordEvents?.length) return opts;

  let store: ModelStoreLike | null = null;
  try {
    store = createStore(model);
  } catch {
    return opts;
  }

  const fieldNames = collectTrackedFieldNames(recordEvents);
  if (fieldNames.length > 0) {
    try {
      await store.ensureFieldsGet?.(fieldNames);
    } catch {
      // Keep static meta when FieldsGet fails.
    }
  }

  const selectionLabels = opts.selectionLabels as Map<string, string>;
  const selectionLabelsByField = opts.selectionLabelsByField as Map<string, Map<string, string>>;
  const relationLabels = opts.relationLabels as Map<string, string>;
  const idsByTarget = new Map<string, Set<string>>();
  const composer = resolveComposer();

  for (const fieldName of fieldNames) {
    const meta = store.getFieldMeta?.(fieldName) || store.metadata?.fields?.[fieldName];
    const selection = Array.isArray(meta?.selection) ? meta.selection : [];
    if (selection.length === 0) continue;
    const stringText = (meta as { stringText?: TermReference } | undefined)?.stringText;
    const fieldMap = new Map<string, string>();
    for (const item of selection) {
      const value = String((item as { value?: unknown })?.value ?? '').trim();
      if (!value) continue;
      const rawLabel = String((item as { label?: unknown })?.label ?? value).trim() || value;
      const label = resolveSelectionOptionLabel({
        label: rawLabel,
        fieldStringText: stringText,
        composer,
      });
      if (!label) continue;
      fieldMap.set(value, label);
      // Flat map keeps last write; per-field map is preferred at format time.
      selectionLabels.set(value, label);
    }
    if (fieldMap.size > 0) selectionLabelsByField.set(fieldName, fieldMap);
  }

  for (const row of recordEvents) {
    const fieldName = String(row?.FieldName || '').trim();
    if (!fieldName) continue;
    const meta = store.getFieldMeta?.(fieldName) || store.metadata?.fields?.[fieldName];
    const target = String(meta?.relationModel || '').trim();
    if (!target) continue;
    for (const raw of [row?.OldValue, row?.NewValue]) {
      const ids = relationIdsFromEnvelope(raw);
      if (ids.length === 0) continue;
      const bucket = idsByTarget.get(target) || new Set<string>();
      for (const id of ids) bucket.add(id);
      idsByTarget.set(target, bucket);
    }
  }

  for (const [target, ids] of idsByTarget) {
    if (ids.size === 0) continue;
    let targetStore: ModelStoreLike | null = null;
    try {
      targetStore = createStore(target);
    } catch {
      continue;
    }
    try {
      // Match ManyToOne display projection: DisplayName is the standard label field.
      const rows = await targetStore.BrowseMany?.([...ids], ['Id', 'DisplayName'] as any);
      for (const row of rows || []) {
        const id = String((row as { Id?: unknown })?.Id ?? '').trim();
        if (!id) continue;
        const label = String((row as { DisplayName?: unknown })?.DisplayName ?? '').trim() || id;
        relationLabels.set(id, label);
      }
    } catch {
      // Keep raw ids when Browse fails.
    }
  }

  return opts;
}

/**
 * Resolve a human field label via the same D6 path as form widgets
 * (FieldsGet overlay → stringText translateTerm → msgid → field name).
 */
export function resolveTrackedFieldLabel(
  threadModel: string,
  fieldName: string,
  deps: TrackedDisplayOptsDeps = {},
): string {
  const createStore = deps.createModelStore || (createModelStore as unknown as TrackedDisplayOptsDeps['createModelStore'])!;
  const resolveComposer = deps.getGlobalComposer || getGlobalComposer;
  const model = String(threadModel || '').trim();
  const name = String(fieldName || '').trim();
  if (!model || !name) return name;
  try {
    const store = createStore(model);
    const meta = store.getFieldMeta?.(name) || store.metadata?.fields?.[name];
    return resolveFieldLabel({
      prop: name,
      meta,
      fieldsGetTranslatedString: store.getFieldsGetTranslatedString?.(name),
      composer: resolveComposer(),
    });
  } catch {
    return name;
  }
}
