// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  buildImportReviewPropByHeader,
  createImportReviewMappingStore,
  sanitizeImportReviewHeaderFieldName,
} from './importReviewMappingStore';

describe('importReviewMappingStore', () => {
test('sanitizeImportReviewHeaderFieldName suffixes colliding names and rewrites unsafe headers', () => {
  const used = new Set<string>();
  expect(sanitizeImportReviewHeaderFieldName('Full Name', used)).toBe('Full_Name');
  expect(sanitizeImportReviewHeaderFieldName('Full-Name', used)).toBe('Full_Name_2');
  expect(sanitizeImportReviewHeaderFieldName('Full_Name', used)).toBe('Full_Name_3');
  expect(sanitizeImportReviewHeaderFieldName('123', used)).toBe('c_123');
  expect(sanitizeImportReviewHeaderFieldName('!!!', used)).toBe('column');
  expect(sanitizeImportReviewHeaderFieldName('', used)).toBe('column_2');
});

test('createImportReviewMappingStore assigns unique props for colliding headers', () => {
  const built = createImportReviewMappingStore({
    headers: ['Full Name', 'Full-Name', 'Full_Name'],
    storeId: 'import-review-collide',
  });
  expect(built.propByHeader).toEqual({
    'Full Name': 'Full_Name',
    'Full-Name': 'Full_Name_2',
    'Full_Name': 'Full_Name_3',
  });
  expect(buildImportReviewPropByHeader(['A', 'A!'])).toEqual({ A: 'A', 'A!': 'A_2' });
});

test('createImportReviewMappingStore keeps catalog group captions on selection meta', () => {
  const built = createImportReviewMappingStore({
    headers: ['Name', 'Extra'],
    fieldOptions: [
      { value: 'Name', label: 'Name', group: 'Scalars' },
      { value: 'ExternalId', label: 'External ID', group: 'External ID' },
    ],
    storeId: 'import-review-groups',
  });
  const selection = built.store.getFieldMeta(built.propByHeader.Name!)?.selection || [];
  const byValue = Object.fromEntries(selection.map(o => [o.value, o]));
  expect(byValue.Name?.group).toBe('Scalars');
  expect(byValue.ExternalId?.group).toBe('External ID');
  expect(byValue.Extra?.label).toBe('Extra');
});
});
