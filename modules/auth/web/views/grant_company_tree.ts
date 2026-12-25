// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Company grant tree: one All-companies root, then Company.ParentId hierarchy.
 */

export const GRANT_ALL_COMPANIES_KEY = '__all__';

export type GrantCompanyRow = {
  Id: string;
  Name?: string;
  DisplayName?: string;
  ParentId?: unknown;
};

export type GrantCompanyTreeNode = {
  __id: string;
  __label: string;
  count?: number;
  /** False for folders whose children load on expand; true for leaves. */
  __leafKnown?: boolean;
  children?: GrantCompanyTreeNode[];
};

export const GRANT_COMPANY_SEARCH_LIMIT = 500;

export const GRANT_COMPANY_FIELDS = ['Id', 'Name', 'DisplayName', 'ParentId'] as const;

export const GRANT_COMPANY_CHILD_FLAG_FIELDS = ['Id', 'ParentId'] as const;

/** Relation / scalar id used by grant tree keys and grant filters. */
export function grantRefId(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') return String((value as { Id?: string }).Id ?? '').trim();
  return String(value).trim();
}

/** Display label for a company row. */
export function grantCompanyLabel(row: GrantCompanyRow): string {
  return String(row.DisplayName || row.Name || row.Id || '').trim() || row.Id;
}

function companyLabel(row: GrantCompanyRow): string {
  return grantCompanyLabel(row);
}

function parentIdOf(row: GrantCompanyRow): string {
  return grantRefId(row.ParentId);
}

function sortGrantCompanyRows(list: GrantCompanyRow[]): GrantCompanyRow[] {
  return list
    .slice()
    .sort((a, b) => companyLabel(a).localeCompare(companyLabel(b), undefined, { sensitivity: 'base' }));
}

/** Active companies that sit at the top of the grant tree, including inactive-parent orphans. */
export function grantCompanyRootCondition(): {
  And: Array<unknown>;
} {
  return {
    And: [
      ['IsActive', '=', true],
      {
        Or: [
          ['ParentId', 'is', null],
          {
            And: [
              ['ParentId', 'is not', null],
              {
                Or: [
                  ['ParentId.IsActive', '=', false],
                  ['ParentId.Id', 'is', null],
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

/** Active children of one parent company. */
export function grantCompanyChildrenCondition(parentId: string): { And: Array<[string, string, unknown]> } {
  return {
    And: [
      ['IsActive', '=', true],
      ['ParentId', '=', parentId],
    ],
  };
}

/** Active companies whose parent is in `parentIds`, used to mark folders vs leaves. */
export function grantCompanyChildFlagCondition(parentIds: string[]): { And: Array<[string, string, unknown]> } {
  return {
    And: [
      ['IsActive', '=', true],
      ['ParentId', 'in', parentIds],
    ],
  };
}

/** Parent ids that still have at least one active child. */
export function grantCompanyParentsWithChildren(rows: GrantCompanyRow[]): Set<string> {
  const out = new Set<string>();
  for (const row of rows || []) {
    const parentId = parentIdOf(row);
    if (parentId) out.add(parentId);
  }
  return out;
}

/** Lazy company node: leaves are known; folders omit `children` until expand. */
export function toLazyGrantCompanyNode(
  row: GrantCompanyRow,
  hasChildren: boolean,
  count = 0,
): GrantCompanyTreeNode {
  const node: GrantCompanyTreeNode = {
    __id: String(row.Id),
    __label: companyLabel(row),
    __leafKnown: !hasChildren,
  };
  if (count > 0) node.count = count;
  if (!hasChildren) node.children = [];
  return node;
}

/**
 * First-level grant tree: All companies with root company stubs.
 * Root children are preloaded because default expand does not call lazy `load`.
 */
export function buildLazyGrantCompanyCatalog(
  allLabel: string,
  roots: GrantCompanyRow[],
  parentsWithChildren: ReadonlySet<string>,
  countFor?: (nodeId: string) => number,
): GrantCompanyTreeNode[] {
  const rows = sortGrantCompanyRows((roots || []).filter((row) => String(row?.Id || '').trim()));
  const children = rows.map((row) =>
    toLazyGrantCompanyNode(row, parentsWithChildren.has(String(row.Id)), countFor?.(String(row.Id)) || 0),
  );
  const root: GrantCompanyTreeNode = {
    __id: GRANT_ALL_COMPANIES_KEY,
    __label: allLabel,
    __leafKnown: children.length === 0,
    children,
  };
  const allCount = countFor?.(GRANT_ALL_COMPANIES_KEY) || 0;
  if (allCount > 0) root.count = allCount;
  return [root];
}

/** Lazy children for one expanded company. */
export function buildLazyGrantCompanyChildren(
  rows: GrantCompanyRow[],
  parentsWithChildren: ReadonlySet<string>,
  countFor?: (nodeId: string) => number,
): GrantCompanyTreeNode[] {
  return sortGrantCompanyRows((rows || []).filter((row) => String(row?.Id || '').trim())).map((row) =>
    toLazyGrantCompanyNode(row, parentsWithChildren.has(String(row.Id)), countFor?.(String(row.Id)) || 0),
  );
}

/** A Search that returns the limit may have truncated the company tree. */
export function assertGrantCompanySearchComplete(rows: unknown[], limit: number, label: string): void {
  if (rows.length >= limit) {
    throw new Error(`${label} Search reached limit ${limit}`);
  }
}

/**
 * Build a single-root grant tree. Companies whose parent is missing from `companies`
 * become roots under All companies. Optional `countFor` fills node badges.
 */
export function buildGrantCompanyTree(opts: {
  allLabel: string;
  companies: GrantCompanyRow[];
  countFor?: (nodeId: string) => number;
}): GrantCompanyTreeNode[] {
  const rows = (opts.companies || []).filter((row) => String(row?.Id || '').trim());
  const byId = new Map(rows.map((row) => [String(row.Id), row]));
  const childrenOf = new Map<string, GrantCompanyRow[]>();
  const roots: GrantCompanyRow[] = [];

  for (const row of rows) {
    const id = String(row.Id);
    const parentId = parentIdOf(row);
    if (parentId && parentId !== id && byId.has(parentId)) {
      const list = childrenOf.get(parentId) || [];
      list.push(row);
      childrenOf.set(parentId, list);
    } else {
      roots.push(row);
    }
  }

  const sortRows = sortGrantCompanyRows;

  const visiting = new Set<string>();
  const toNode = (row: GrantCompanyRow): GrantCompanyTreeNode => {
    const id = String(row.Id);
    const node: GrantCompanyTreeNode = {
      __id: id,
      __label: companyLabel(row),
    };
    const count = opts.countFor?.(id) || 0;
    if (count > 0) node.count = count;
    if (visiting.has(id)) return node;
    visiting.add(id);
    const kids = sortRows(childrenOf.get(id) || []).map(toNode);
    visiting.delete(id);
    if (kids.length) node.children = kids;
    return node;
  };

  const root: GrantCompanyTreeNode = {
    __id: GRANT_ALL_COMPANIES_KEY,
    __label: opts.allLabel,
    children: sortRows(roots).map(toNode),
  };
  const allCount = opts.countFor?.(GRANT_ALL_COMPANIES_KEY) || 0;
  if (allCount > 0) root.count = allCount;
  return [root];
}

/** Flatten grant tree labels for ChoyTreeLayout auto-width. */
export function grantCompanyTreeWidthNodes(
  nodes: GrantCompanyTreeNode[] | undefined,
): Array<{ label: string; count?: number; children?: ReturnType<typeof grantCompanyTreeWidthNodes> }> {
  return (nodes || []).map((node) => {
    const out: { label: string; count?: number; children?: ReturnType<typeof grantCompanyTreeWidthNodes> } = {
      label: String(node.__label || ''),
    };
    if (node.count && node.count > 0) out.count = node.count;
    if (node.children?.length) out.children = grantCompanyTreeWidthNodes(node.children);
    return out;
  });
}

/** Label of the node with `key`, or empty when the key is missing. */
export function grantCompanyTreeLabel(nodes: GrantCompanyTreeNode[] | undefined, key: string): string {
  const want = String(key || '').trim();
  if (!want) return '';
  const walk = (list: GrantCompanyTreeNode[] | undefined): string => {
    for (const node of list || []) {
      if (node.__id === want) return String(node.__label || '').trim();
      const nested = walk(node.children);
      if (nested) return nested;
    }
    return '';
  };
  return walk(nodes);
}

/** True when `key` is the All-companies root or a company still in the tree. */
export function grantCompanyTreeHasKey(nodes: GrantCompanyTreeNode[] | undefined, key: string): boolean {
  const want = String(key || '').trim();
  if (!want) return false;
  const walk = (list: GrantCompanyTreeNode[] | undefined): boolean => {
    for (const node of list || []) {
      if (node.__id === want) return true;
      if (walk(node.children)) return true;
    }
    return false;
  };
  return walk(nodes);
}
