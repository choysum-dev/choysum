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
    label: 'External ID (ExternalId)',
    group: 'External ID',
  });

  const byValue = Object.fromEntries(opts.map(o => [o.value, o]));
  expect(byValue.Name?.group).toBe('Scalars');
  expect(byValue.Name?.label).toBe('Name');
  expect(byValue.Code?.group).toBe('Scalars');
  expect(byValue['CompanyId/Code']?.group).toBe('Company');
  expect(byValue['CompanyId/Code']?.label).toBe('Company / Code (CompanyId/Code)');
  expect(byValue['CompanyId/Id']?.group).toBe('Company');
  expect(byValue.CompanyId?.label).toContain('advanced');
  expect(byValue.CompanyId?.label).toContain('CompanyId');
  expect(byValue.CompanyId?.group).toBe('Company');
  expect(byValue.id).toBeUndefined();
});

test('buildImportCatalogFieldOptions applies translated titles', () => {
  const opts = buildImportCatalogFieldOptions(
    [
      { path: 'FullName', label: 'Full Name', expandable: false, children: [] },
      {
        path: 'CompanyId',
        label: 'Company',
        expandable: true,
        children: [
          { path: 'CompanyId/ExternalId', label: 'Company / External ID', expandable: false, children: [] },
        ],
      },
    ],
    {
      translate: {
        fieldString: name => (name === 'FullName' ? '全名' : name === 'CompanyId' ? '公司' : undefined),
        externalIdLabel: () => '外部 ID',
      },
      advancedLabel: '高级',
    },
  );
  const byValue = Object.fromEntries(opts.map(o => [o.value, o]));
  expect(byValue.FullName?.label).toBe('全名 (FullName)');
  expect(byValue['CompanyId/ExternalId']?.label).toBe('公司 / 外部 ID (CompanyId/ExternalId)');
  expect(byValue['CompanyId/ExternalId']?.group).toBe('公司');
  expect(byValue.CompanyId?.label).toBe('公司 (高级) (CompanyId)');
});
