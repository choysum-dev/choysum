// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  GRANT_ALL_COMPANIES_KEY,
  buildGrantCompanyTree,
  grantCompanyTreeHasKey,
  grantCompanyTreeLabel,
  grantRefId,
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
