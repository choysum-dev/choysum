// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Import/export wizard catalog titles: translated field label + stable path.
 * CSV headers stay on path; UI shows `Label (Path)` so users can reconcile both.
 */

export type CatalogFieldLabelTranslate = {
  /** FieldsGet / meta title for a root field name on the active model. */
  fieldString?: (fieldName: string) => string | undefined;
  /** Localized reserved External ID caption (msgid "External ID"). */
  externalIdLabel?: () => string;
};

/** Append `(path)` when the visible label is not already the bare path. */
export function formatCatalogFieldLabel(label: string, path: string): string {
  const p = String(path ?? '').trim();
  const l = String(label ?? '').trim() || p;
  if (!p) return l;
  if (l === p) return l;
  if (l.endsWith(`(${p})`)) return l;
  return `${l} (${p})`;
}

function leafPath(path: string): string {
  const segs = String(path || '')
    .split('/')
    .map(s => s.trim())
    .filter(Boolean);
  if (segs.length > 0) return segs[segs.length - 1]!;
  return String(path || '').trim();
}

/**
 * Prefer FieldsGet-translated titles for root fields; for nested labels shaped
 * as `Parent / Child`, refresh the parent segment and External ID leaf caption.
 */
export function translateCatalogFieldLabel(
  label: string,
  path: string,
  translate?: CatalogFieldLabelTranslate | null,
): string {
  const p = String(path ?? '').trim();
  let raw = String(label ?? '').trim() || p;
  if (!p) return raw;

  const leaf = leafPath(p);
  const isExternalId = leaf === 'ExternalId';
  const externalCaption = translate?.externalIdLabel?.()?.trim() || 'External ID';

  if (!p.includes('/')) {
    if (isExternalId) {
      raw = externalCaption;
    } else {
      const t = translate?.fieldString?.(p)?.trim();
      if (t) raw = t;
    }
    return formatCatalogFieldLabel(raw, p);
  }

  const parts = raw.split(' / ').map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const rootName = p.split('/')[0]!.trim();
    const rootT = translate?.fieldString?.(rootName)?.trim();
    if (rootT) parts[0] = rootT;
    if (isExternalId) parts[parts.length - 1] = externalCaption;
    raw = parts.join(' / ');
  } else if (isExternalId) {
    raw = externalCaption;
  }

  return formatCatalogFieldLabel(raw, p);
}
