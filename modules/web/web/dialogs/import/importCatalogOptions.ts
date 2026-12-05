// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ImportFieldNode } from '@/core/web/import';
import type { ImportReviewFieldOption } from '@/web/web/dialogs/import/importReviewMappingStore';
import {
  formatCatalogFieldLabel,
  translateCatalogFieldLabel,
  type CatalogFieldLabelTranslate,
} from '@/web/web/composables/catalogFieldLabel';

/** Reserved CSV / mapping path for MetaModelData external identity (not ORM Id). */
export const IMPORT_EXTERNAL_ID_PATH = 'ExternalId';

const EXTERNAL_ID_GROUP = 'External ID';
const SCALARS_GROUP = 'Scalars';

export type BuildImportCatalogFieldOptionsOpts = {
  translate?: CatalogFieldLabelTranslate | null;
  /** Localized Scalars group title. */
  scalarsGroup?: string;
  /** Localized External ID group title. */
  externalIdGroup?: string;
  /** Localized advanced bare-FK suffix (default "advanced"). */
  advancedLabel?: string;
};

/**
 * Build grouped mapping options from a DescribeImportFields tree.
 * External ID is a reserved slot (never mixed into Scalars or M2O Id lookups).
 * ManyToOne groups list lookup children first, then the bare FK as advanced.
 * Option labels prefer translated field titles with `(path)` for CSV reconciliation.
 */
export function buildImportCatalogFieldOptions(
  nodes: ImportFieldNode[] | null | undefined,
  opts?: BuildImportCatalogFieldOptionsOpts | null,
): ImportReviewFieldOption[] {
  const translate = opts?.translate ?? null;
  const scalarsGroup = String(opts?.scalarsGroup || SCALARS_GROUP).trim() || SCALARS_GROUP;
  const externalIdGroup = String(opts?.externalIdGroup || EXTERNAL_ID_GROUP).trim() || EXTERNAL_ID_GROUP;
  const advancedLabel = String(opts?.advancedLabel || 'advanced').trim() || 'advanced';

  const display = (label: string, path: string) => translateCatalogFieldLabel(label, path, translate);

  const out: ImportReviewFieldOption[] = [
    {
      value: IMPORT_EXTERNAL_ID_PATH,
      label: display('External ID', IMPORT_EXTERNAL_ID_PATH),
      group: externalIdGroup,
    },
  ];
  const seen = new Set<string>([IMPORT_EXTERNAL_ID_PATH]);

  const push = (value: string, label: string, group: string) => {
    const path = String(value || '').trim();
    if (!path || seen.has(path) || path === IMPORT_EXTERNAL_ID_PATH || path === 'id') return;
    seen.add(path);
    out.push({
      value: path,
      label: String(label || path).trim() || path,
      group,
    });
  };

  for (const node of nodes ?? []) {
    const path = String(node.path ?? '').trim();
    if (!path) continue;
    const rawLabel = String(node.label || path).trim() || path;
    const children = node.children ?? [];
    const isRelation = node.expandable === true || children.length > 0;

    if (!isRelation) {
      push(path, display(rawLabel, path), scalarsGroup);
      continue;
    }

    const groupTitle =
      translate?.fieldString?.(path)?.trim() || rawLabel.split(' / ')[0]?.trim() || rawLabel;
    for (const child of children) {
      const childPath = String(child.path ?? '').trim();
      if (!childPath) continue;
      const leaf = childPath.includes('/') ? childPath.slice(childPath.lastIndexOf('/') + 1) : childPath;
      // Keep ExternalId relation lookups for S6; never treat as the row reserved slot.
      const childLabel = String(child.label || leaf).trim() || leaf;
      push(childPath, display(childLabel, childPath), groupTitle);
    }
    // Bare FK is advanced: write the relation id directly.
    const advancedBase = translate?.fieldString?.(path)?.trim() || rawLabel;
    push(path, formatCatalogFieldLabel(`${advancedBase} (${advancedLabel})`, path), groupTitle);
  }

  return out;
}
