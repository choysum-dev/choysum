// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed } from 'vue';
import { getCurrentRequestContext as defaultGetCurrentRequestContext } from '@/core/rpc/context';
import { normalizeExportFieldPaths } from '@/core/web/export/field_paths';
import { buildUnifiedQuery as defaultBuildUnifiedQuery } from '@/web/web/query/context';
import {
  collapseExportDefaultPaths,
  exportPrimaryFieldSelection as defaultExportPrimaryFieldSelection,
  useFieldRegistryVersion,
} from '@/web/web/query/utils/registry/field';

export type RecordExportListRef = {
  selectedItems?: { value?: Array<{ Id?: string }> } | Array<{ Id?: string }> | null;
} | null;

export type UseRecordExportScopeOptions = {
  store: { storeId?: string; state?: { result?: { total?: number } } };
  getListRef: () => RecordExportListRef;
  /** Optional overrides for request context / query helpers (tests inject stubs). */
  getCurrentRequestContext?: typeof defaultGetCurrentRequestContext;
  buildUnifiedQuery?: typeof defaultBuildUnifiedQuery;
  /** Override primary list-column paths (tests inject stubs). */
  exportPrimaryFieldSelection?: typeof defaultExportPrimaryFieldSelection;
};

function collectSelectedIds(listRef: RecordExportListRef): string[] {
  const raw = listRef?.selectedItems;
  if (Array.isArray(raw)) {
    return raw.map(row => String(row?.Id ?? '').trim()).filter(Boolean);
  }
  const items = raw?.value ?? [];
  if (!Array.isArray(items)) {
    return [];
  }
  return items.map(row => String(row?.Id ?? '').trim()).filter(Boolean);
}

/**
 * Derives ExportPanel scope (ids / domain / defaultFields / filteredCount) from list + store.
 */
export function useRecordExportScope(options: UseRecordExportScopeOptions) {
  const getCtx = options.getCurrentRequestContext ?? defaultGetCurrentRequestContext;
  const buildQuery = options.buildUnifiedQuery ?? defaultBuildUnifiedQuery;
  const selectPrimaryFields =
    options.exportPrimaryFieldSelection ?? defaultExportPrimaryFieldSelection;
  // List columns register asynchronously; track registry bumps so defaults recompute.
  const registryVersion = useFieldRegistryVersion();

  const companyId = computed(() => {
    const ctx = getCtx();
    return String(ctx?.activeCompanyId ?? ctx?.companyId ?? '').trim();
  });

  const ids = computed(() => collectSelectedIds(options.getListRef()));

  const domain = computed(() => {
    const ctx = buildQuery(options.store as any, {
      execOptions: { skipPagination: true, skipCount: true },
    });
    return JSON.stringify(ctx.filters ?? { And: [] });
  });

  const defaultFields = computed(() => {
    void registryVersion.value;
    const storeId = String(options.store.storeId ?? '');
    // Primary column paths in list order; collapse ParentId + ParentId.Name → ParentId.
    const paths = collapseExportDefaultPaths(selectPrimaryFields(storeId) ?? []).filter(
      path => path !== 'Id',
    );
    return normalizeExportFieldPaths(paths);
  });

  const filteredCount = computed(() =>
    Number((options.store.state as { result?: { total?: number } } | undefined)?.result?.total ?? 0)
  );

  return { companyId, ids, domain, defaultFields, filteredCount };
}
