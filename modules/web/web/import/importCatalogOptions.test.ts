// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  IMPORT_EXTERNAL_ID_PATH,
  buildImportCatalogFieldOptions,
} from './importCatalogOptions';

test('buildImportCatalogFieldOptions groups scalars, M2O lookups, and External ID slot', () => {
  const opts = buildImportCatalogFieldOptions([
    { path: 'Name', label: 'Name', expandable: false, children: [] },
    { path: 'Code', label: 'Code', expandable: false, children: [] },
    {
      path: 'CompanyId',
      label: 'Company',
      expandable: true,
      children: [
        { path: 'CompanyId/Id', label: 'Company / Id', expandable: false, children: [] },
        { path: 'CompanyId/Code', label: 'Company / Code', expandable: false, children: [] },
      ],
    },
  ]);

  expect(opts[0]).toEqual({
    value: IMPORT_EXTERNAL_ID_PATH,
    label: 'External ID',
    group: 'External ID',
  });

  const byValue = Object.fromEntries(opts.map(o => [o.value, o]));
  expect(byValue.Name?.group).toBe('Scalars');
  expect(byValue.Code?.group).toBe('Scalars');
  expect(byValue['CompanyId/Code']?.group).toBe('Company');
  expect(byValue['CompanyId/Id']?.group).toBe('Company');
  expect(byValue.CompanyId?.label).toContain('advanced');
  expect(byValue.CompanyId?.group).toBe('Company');
  expect(byValue.id).toBeUndefined();
});
