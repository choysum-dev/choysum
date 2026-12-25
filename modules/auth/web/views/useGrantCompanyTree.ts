// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Lazy company tree for grant fields: All companies with root stubs, then
 * children loaded on expand. Grant rows stay on the form draft.
 */

import { computed, ref, type Ref } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import type { ChoyTreeLoadFn, ChoyTreeNodeProxy } from '@/web';
import {
  GRANT_ALL_COMPANIES_KEY,
  GRANT_COMPANY_CHILD_FLAG_FIELDS,
  GRANT_COMPANY_FIELDS,
  GRANT_COMPANY_SEARCH_LIMIT,
  assertGrantCompanySearchComplete,
  buildLazyGrantCompanyCatalog,
  buildLazyGrantCompanyChildren,
  grantCompanyChildFlagCondition,
  grantCompanyChildrenCondition,
  grantCompanyLabel,
  grantCompanyParentsWithChildren,
  grantCompanyRootCondition,
  type GrantCompanyRow,
  type GrantCompanyTreeNode,
} from './grant_company_tree';

function asRows(value: unknown): GrantCompanyRow[] {
  return Array.isArray(value) ? (value as GrantCompanyRow[]) : [];
}

/** Search Company rows and reject a truncated page. */
async function searchCompanies(condition: unknown, fields: readonly string[], limit: number): Promise<GrantCompanyRow[]> {
  const companyStore = createModelStore('base.Company');
  const rows = asRows(await companyStore.Search(condition as any, { fields: [...fields], limit } as any));
  assertGrantCompanySearchComplete(rows, limit, 'Company');
  return rows;
}

/** Parent ids that still have at least one active child company. */
async function parentsWithActiveChildren(parentIds: string[]): Promise<Set<string>> {
  if (!parentIds.length) return new Set();
  const flags = await searchCompanies(
    grantCompanyChildFlagCondition(parentIds),
    GRANT_COMPANY_CHILD_FLAG_FIELDS,
    GRANT_COMPANY_SEARCH_LIMIT,
  );
  return grantCompanyParentsWithChildren(flags);
}

/**
 * Load All-companies catalog and lazy company children for grant tree widgets.
 */
export function useGrantCompanyTree(opts: {
  selectedKey: Ref<string>;
  allLabel: () => string;
  countFor: (nodeId: string) => number;
  onError: (err: unknown) => void;
}) {
  const catalog = ref<GrantCompanyTreeNode[]>(buildLazyGrantCompanyCatalog(opts.allLabel(), [], new Set()));
  const catalogLoading = ref(false);
  const labelsById = ref<Record<string, string>>({});

  /** Cache company labels as roots and expanded children load. */
  function rememberLabels(rows: GrantCompanyRow[]): void {
    if (!rows.length) return;
    const next = { ...labelsById.value };
    for (const row of rows) {
      const id = String(row?.Id || '').trim();
      if (id) next[id] = grantCompanyLabel(row);
    }
    labelsById.value = next;
  }

  /** All-companies root with no company children. */
  function emptyCatalog(): GrantCompanyTreeNode[] {
    return buildLazyGrantCompanyCatalog(opts.allLabel(), [], new Set());
  }

  /** Load active root companies under All companies. */
  async function loadCatalog(): Promise<void> {
    catalogLoading.value = true;
    try {
      const roots = await searchCompanies(
        grantCompanyRootCondition(),
        GRANT_COMPANY_FIELDS,
        GRANT_COMPANY_SEARCH_LIMIT,
      );
      rememberLabels(roots);
      const parentsWithChildren = await parentsWithActiveChildren(roots.map((row) => String(row.Id)));
      catalog.value = buildLazyGrantCompanyCatalog(opts.allLabel(), roots, parentsWithChildren);
    } catch (err) {
      opts.onError(err);
      catalog.value = emptyCatalog();
    } finally {
      catalogLoading.value = false;
    }
  }

  /** Expand a company folder by loading its active children. */
  const loadTreeChildren: ChoyTreeLoadFn = async (node: ChoyTreeNodeProxy, resolve) => {
    const data = node?.data as GrantCompanyTreeNode | undefined;
    const nodeId = String(data?.__id || '').trim();
    try {
      if (!nodeId || nodeId === GRANT_ALL_COMPANIES_KEY) {
        resolve(Array.isArray(data?.children) ? data.children : []);
        return;
      }
      if (data?.__leafKnown === true) {
        resolve([]);
        return;
      }
      const rows = await searchCompanies(
        grantCompanyChildrenCondition(nodeId),
        GRANT_COMPANY_FIELDS,
        GRANT_COMPANY_SEARCH_LIMIT,
      );
      rememberLabels(rows);
      const parentsWithChildren = await parentsWithActiveChildren(rows.map((row) => String(row.Id)));
      const children = buildLazyGrantCompanyChildren(rows, parentsWithChildren);
      if (data && typeof data === 'object') data.children = children;
      resolve(children);
    } catch (err) {
      opts.onError(err);
      resolve([]);
    }
  };

  const treeWidthNodes = computed(() => {
    type WidthNode = { label: string; count?: number; children?: WidthNode[] };
    const walk = (nodes: GrantCompanyTreeNode[] | undefined): WidthNode[] =>
      (nodes || []).map((node) => {
        const count = opts.countFor(node.__id);
        const out: WidthNode = {
          label: String(node.__label || ''),
        };
        if (count > 0) out.count = count;
        if (node.children?.length) out.children = walk(node.children);
        return out;
      });
    return walk(catalog.value);
  });

  const selectedLabel = computed(() => {
    const key = String(opts.selectedKey.value || '').trim();
    if (!key) return '';
    if (key === GRANT_ALL_COMPANIES_KEY) return opts.allLabel();
    return String(labelsById.value[key] || '').trim();
  });

  return {
    catalog,
    catalogLoading,
    loadCatalog,
    loadTreeChildren,
    treeWidthNodes,
    selectedLabel,
  };
}
