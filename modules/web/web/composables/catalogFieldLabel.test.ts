// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { formatCatalogFieldLabel, translateCatalogFieldLabel } from './catalogFieldLabel';

describe('catalogFieldLabel', () => {
test('formatCatalogFieldLabel appends path when label differs', () => {
  expect(formatCatalogFieldLabel('Full Name', 'FullName')).toBe('Full Name (FullName)');
  expect(formatCatalogFieldLabel('Company', 'CompanyId')).toBe('Company (CompanyId)');
});

test('formatCatalogFieldLabel keeps bare path when label equals path', () => {
  expect(formatCatalogFieldLabel('FullName', 'FullName')).toBe('FullName');
  expect(formatCatalogFieldLabel('', 'Email')).toBe('Email');
});

test('formatCatalogFieldLabel is idempotent when path already parenthesized', () => {
  expect(formatCatalogFieldLabel('Full Name (FullName)', 'FullName')).toBe('Full Name (FullName)');
});

test('translateCatalogFieldLabel uses FieldsGet string for root fields', () => {
  expect(
    translateCatalogFieldLabel('Full Name', 'FullName', {
      fieldString: name => (name === 'FullName' ? '全名' : undefined),
    }),
  ).toBe('全名 (FullName)');
});

test('translateCatalogFieldLabel refreshes nested parent segment and External ID', () => {
  expect(
    translateCatalogFieldLabel('Company / External ID', 'CompanyId/ExternalId', {
      fieldString: name => (name === 'CompanyId' ? '公司' : undefined),
      externalIdLabel: () => '外部 ID',
    }),
  ).toBe('公司 / 外部 ID (CompanyId/ExternalId)');
});

test('translateCatalogFieldLabel localizes reserved ExternalId root', () => {
  expect(
    translateCatalogFieldLabel('External ID', 'ExternalId', {
      externalIdLabel: () => '外部 ID',
    }),
  ).toBe('外部 ID (ExternalId)');
});

test('translateCatalogFieldLabel localizes nested ExternalId when the label has no parent segment', () => {
  expect(
    translateCatalogFieldLabel('ExternalId', 'CompanyId/ExternalId', {
      externalIdLabel: () => '外部 ID',
    }),
  ).toBe('外部 ID (CompanyId/ExternalId)');
  expect(translateCatalogFieldLabel('', 'CompanyId/ExternalId')).toBe(
    'External ID (CompanyId/ExternalId)',
  );
  expect(
    translateCatalogFieldLabel('CompanyId', 'CompanyId/Code', {
      fieldString: () => '公司',
    }),
  ).toBe('CompanyId (CompanyId/Code)');
});

test('translateCatalogFieldLabel keeps slash-only paths without a leaf segment', () => {
  expect(translateCatalogFieldLabel('Bare', '///')).toBe('Bare (///)');
  expect(formatCatalogFieldLabel('Bare', '///')).toBe('Bare (///)');
});
});
