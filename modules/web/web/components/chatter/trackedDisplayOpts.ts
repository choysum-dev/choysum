// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveFieldLabel } from '@/web/web/composables/resolveFieldLabel';
import { getGlobalComposer } from '@/web/web/i18n';
import { createModelStore } from '@/web/web/stores/registry';
import type { ChatterRecordEventRow } from './chatterTypes';
import type { FormatTrackedDisplayOpts } from './chatterHelpers';

const RELATION_ENVELOPE_TYPES = new Set(['ManyToOne', 'ManyToOneId']);

function envelopeParts(
  value: unknown,
): { type: string; inner: unknown } | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value) || !('v' in value)) {
    return null;
  }
  const { t, v } = value as { t?: unknown; v: unknown };
  return { type: String(t || '').trim(), inner: v };
}

function relationIdFromEnvelope(value: unknown): string | null {
  const parts = envelopeParts(value);
  if (!parts || !RELATION_ENVELOPE_TYPES.has(parts.type)) return null;
  if (parts.inner == null || typeof parts.inner !== 'object' || Array.isArray(parts.inner)) return null;
  const id = String((parts.inner as { id?: unknown }).id ?? '').trim();
  return id || null;
}

/**
 * Builds display opts for tracked envelopes: active lang, selection labels, relation names.
 */
export async function buildTrackedDisplayOpts(
  threadModel: string,
  recordEvents: ChatterRecordEventRow[] | null | undefined,
  lang?: string | null,
): Promise<FormatTrackedDisplayOpts> {
  const opts: FormatTrackedDisplayOpts = {
    lang: String(lang || '').trim() || null,
    selectionLabels: new Map(),
    relationLabels: new Map(),
  };
  const model = String(threadModel || '').trim();
  if (!model || !recordEvents?.length) return opts;

  let store: ReturnType<typeof createModelStore> | null = null;
  try {
    store = createModelStore(model);
  } catch {
    return opts;
  }

  const selectionLabels = opts.selectionLabels as Map<string, string>;
  const relationLabels = opts.relationLabels as Map<string, string>;
  const idsByTarget = new Map<string, Set<string>>();

  for (const row of recordEvents) {
    const fieldName = String(row?.FieldName || '').trim();
    if (!fieldName) continue;
    const meta = store.getFieldMeta?.(fieldName) || store.metadata?.fields?.[fieldName];
    const selection = Array.isArray(meta?.selection) ? meta.selection : [];
    for (const item of selection) {
      const value = String((item as { value?: unknown })?.value ?? '').trim();
      const label = String((item as { label?: unknown })?.label ?? '').trim();
      if (value && label) selectionLabels.set(value, label);
    }
    const target = String(meta?.relationModel || '').trim();
    if (!target) continue;
    for (const raw of [row?.OldValue, row?.NewValue]) {
      const id = relationIdFromEnvelope(raw);
      if (!id) continue;
      const bucket = idsByTarget.get(target) || new Set<string>();
      bucket.add(id);
      idsByTarget.set(target, bucket);
    }
  }

  for (const [target, ids] of idsByTarget) {
    if (ids.size === 0) continue;
    let targetStore: ReturnType<typeof createModelStore> | null = null;
    try {
      targetStore = createModelStore(target);
    } catch {
      continue;
    }
    try {
      const rows = await targetStore.BrowseMany([...ids], ['Id', 'DisplayName', 'Name'] as any);
      for (const row of rows || []) {
        const id = String((row as { Id?: unknown })?.Id ?? '').trim();
        if (!id) continue;
        const label =
          String((row as { DisplayName?: unknown })?.DisplayName ?? '').trim() ||
          String((row as { Name?: unknown })?.Name ?? '').trim() ||
          id;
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
export function resolveTrackedFieldLabel(threadModel: string, fieldName: string): string {
  const model = String(threadModel || '').trim();
  const name = String(fieldName || '').trim();
  if (!model || !name) return name;
  try {
    const store = createModelStore(model);
    const meta = store.getFieldMeta?.(name) || store.metadata?.fields?.[name];
    return resolveFieldLabel({
      prop: name,
      meta,
      fieldsGetTranslatedString: store.getFieldsGetTranslatedString?.(name),
      composer: getGlobalComposer(),
    });
  } catch {
    return name;
  }
}
