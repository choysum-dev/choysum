// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref } from 'vue';
import { GRANT_ALL_COMPANIES_KEY } from './grant_company_tree';
import { useGrantCompanyTree } from './useGrantCompanyTree';

test('useGrantCompanyTree loads roots, expands children, and falls back on Search failure', async () => {
  const selectedKey = ref(GRANT_ALL_COMPANIES_KEY);
  const errors: unknown[] = [];
  let failRoots = false;
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'base.Company') return previous ? previous(model) : null;
    return {
      Search: async (condition: unknown) => {
        if (failRoots) throw new Error('company down');
        const and = (condition as { And?: unknown[] })?.And || [];
        const parentEq = and.find((leaf) => Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === '=');
        const parentIn = and.find((leaf) => Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'in');
        if (parentEq) return [{ Id: 'c-child', Name: 'Branch', ParentId: 'c-main' }];
        if (parentIn) return [{ Id: 'c-child', ParentId: 'c-main' }];
        return [{ Id: 'c-main', Name: 'Main' }];
      },
    };
  };
  const restore = () => {
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  };
  const tree = useGrantCompanyTree({
    selectedKey,
    allLabel: () => 'All companies',
    countFor: (id) => (id === 'c-main' ? 1 : 0),
    onError: (err) => errors.push(err),
  });
  try {
    await tree.loadCatalog();
    expect(tree.catalog.value[0]?.__id).toBe(GRANT_ALL_COMPANIES_KEY);
    expect((tree.catalog.value[0]?.children || []).some((node) => node.__id === 'c-main')).toBe(true);
    selectedKey.value = 'c-main';
    expect(tree.selectedLabel.value).toBe('Main');

    const rootNode = tree.catalog.value[0];
    let resolved: unknown;
    await tree.loadTreeChildren({ data: rootNode } as any, (rows) => {
      resolved = rows;
    });
    expect(Array.isArray(resolved)).toBe(true);

    const main = (rootNode?.children || []).find((node) => node.__id === 'c-main');
    await tree.loadTreeChildren({ data: main } as any, (rows) => {
      resolved = rows;
    });
    expect((resolved as any[]).map((row) => row.__id)).toEqual(['c-child']);

    await tree.loadTreeChildren({ data: { __id: 'c-child', __leafKnown: true } } as any, (rows) => {
      resolved = rows;
    });
    expect(resolved).toEqual([]);

    failRoots = true;
    await tree.loadCatalog();
    expect(errors.length).toBeGreaterThan(0);
    expect(tree.catalog.value[0]?.children).toEqual([]);

    failRoots = true;
    await tree.loadTreeChildren({ data: { __id: 'c-main', __leafKnown: false } } as any, (rows) => {
      resolved = rows;
    });
    expect(resolved).toEqual([]);
  } finally {
    restore();
  }
});
