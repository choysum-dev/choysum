// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  GRANT_ALL_COMPANIES_KEY,
  buildGrantCompanyTree,
  buildLazyGrantCompanyCatalog,
  buildLazyGrantCompanyChildren,
  grantCompanyChildFlagCondition,
  grantCompanyChildrenCondition,
  grantCompanyParentsWithChildren,
  grantCompanyRootCondition,
  grantCompanyTreeHasKey,
  grantCompanyTreeLabel,
  grantRefId,
  assertGrantCompanySearchComplete,
} from './grant_company_tree';

test('buildGrantCompanyTree nests ParentId under one All companies root', () => {
  const tree = buildGrantCompanyTree({
    allLabel: 'All companies',
    companies: [
      { Id: 'c-child', Name: 'Branch', ParentId: { Id: 'c-main' } },
      { Id: 'c-main', Name: 'Main' },
      { Id: 'c-orphan', DisplayName: 'Verify', ParentId: 'missing' },
    ],
    countFor: (id) => (id === GRANT_ALL_COMPANIES_KEY ? 2 : id === 'c-main' ? 1 : 0),
  });
  expect(tree).toHaveLength(1);
  expect(tree[0].__id).toBe(GRANT_ALL_COMPANIES_KEY);
  expect(tree[0].count).toBe(2);
  const labels = (tree[0].children || []).map((node) => node.__label);
  expect(labels).toEqual(['Main', 'Verify']);
  const main = (tree[0].children || []).find((node) => node.__id === 'c-main');
  expect(main?.count).toBe(1);
  expect(main?.children?.map((node) => node.__id)).toEqual(['c-child']);
  expect(grantCompanyTreeHasKey(tree, 'c-child')).toBe(true);
  expect(grantCompanyTreeHasKey(tree, 'missing')).toBe(false);
  expect(grantCompanyTreeLabel(tree, GRANT_ALL_COMPANIES_KEY)).toBe('All companies');
  expect(grantCompanyTreeLabel(tree, 'c-main')).toBe('Main');
  expect(grantCompanyTreeLabel(tree, 'missing')).toBe('');
});

test('grantRefId reads relation objects and scalars', () => {
  expect(grantRefId({ Id: 'c1' })).toBe('c1');
  expect(grantRefId('c2')).toBe('c2');
  expect(grantRefId(null)).toBe('');
});

test('lazy grant catalog preloads roots and leaves nested companies unloaded', () => {
  const roots = [
    { Id: 'c-main', Name: 'Main' },
    { Id: 'c-orphan', DisplayName: 'Verify', ParentId: 'missing' },
  ];
  const tree = buildLazyGrantCompanyCatalog('All companies', roots, new Set(['c-main']));
  expect(tree[0].__id).toBe(GRANT_ALL_COMPANIES_KEY);
  expect(tree[0].children?.map((node) => node.__id)).toEqual(['c-main', 'c-orphan']);
  const main = tree[0].children?.find((node) => node.__id === 'c-main');
  const orphan = tree[0].children?.find((node) => node.__id === 'c-orphan');
  expect(main?.__leafKnown).toBe(false);
  expect(main?.children).toBeUndefined();
  expect(orphan?.__leafKnown).toBe(true);
  expect(grantCompanyTreeHasKey(tree, 'c-child')).toBe(false);
  const kids = buildLazyGrantCompanyChildren(
    [{ Id: 'c-child', Name: 'Branch', ParentId: { Id: 'c-main' } }],
    new Set(),
  );
  expect(kids).toEqual([{ __id: 'c-child', __label: 'Branch', __leafKnown: true, children: [] }]);
  expect(grantCompanyParentsWithChildren([{ Id: 'c-child', ParentId: { Id: 'c-main' } }])).toEqual(new Set(['c-main']));
  expect(grantCompanyRootCondition().And[0]).toEqual(['IsActive', '=', true]);
  expect(grantCompanyChildrenCondition('c-main').And).toEqual([
    ['IsActive', '=', true],
    ['ParentId', '=', 'c-main'],
  ]);
  expect(grantCompanyChildFlagCondition(['c-main']).And).toEqual([
    ['IsActive', '=', true],
    ['ParentId', 'in', ['c-main']],
  ]);
});

test('assertGrantCompanySearchComplete throws when Search hits the limit', () => {
  let threw = false;
  try {
    assertGrantCompanySearchComplete([{}, {}], 2, 'Company');
  } catch {
    threw = true;
  }
  expect(threw).toBe(true);
  assertGrantCompanySearchComplete([{}], 2, 'Company');
});
