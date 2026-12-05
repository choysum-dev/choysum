// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ImportFieldNode } from '@/core/web/import';
import type { ImportReviewFieldOption } from '@/web/web/import/importReviewMappingStore';

/** Reserved CSV / mapping path for MetaModelData external identity (not ORM Id). */
export const IMPORT_EXTERNAL_ID_PATH = 'ExternalId';

const EXTERNAL_ID_GROUP = 'External ID';
const SCALARS_GROUP = 'Scalars';

/**
 * Build grouped mapping options from a DescribeImportFields tree.
 * External ID is a reserved slot (never mixed into Scalars or M2O Id lookups).
 * ManyToOne groups list lookup children first, then the bare FK as advanced.
 */
export function buildImportCatalogFieldOptions(
  nodes: ImportFieldNode[] | null | undefined,
): ImportReviewFieldOption[] {
  const out: ImportReviewFieldOption[] = [
    {
      value: IMPORT_EXTERNAL_ID_PATH,
      label: 'External ID',
      group: EXTERNAL_ID_GROUP,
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
    const label = String(node.label || path).trim() || path;
    const children = node.children ?? [];
    const isRelation = node.expandable === true || children.length > 0;

    if (!isRelation) {
      push(path, label, SCALARS_GROUP);
      continue;
    }

    const group = label;
    for (const child of children) {
      const childPath = String(child.path ?? '').trim();
      if (!childPath) continue;
      const leaf = childPath.includes('/') ? childPath.slice(childPath.lastIndexOf('/') + 1) : childPath;
      // Keep ExternalId relation lookups for S6; never treat as the row reserved slot.
      const childLabel = String(child.label || leaf).trim() || leaf;
      push(childPath, childLabel, group);
    }
    // Bare FK is advanced: write the relation id directly.
    push(path, `${label} (advanced)`, group);
  }

  return out;
}
