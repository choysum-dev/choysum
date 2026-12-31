// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { buildKeywordCondition, deriveKeywordFieldsFromMeta, resolveKeywordFieldsByMeta } from './builder';

describe('deriveKeywordFieldsFromMeta', () => {
  test('prefers explicit searchable flags over legacy type fallback', () => {
    const fieldsMeta = {
      Name: { type: 'Char', searchable: false },
      Description: { type: 'Char' },
      Code: { type: 'Integer', searchable: true },
    };

    const fields = deriveKeywordFieldsFromMeta(fieldsMeta, { textTypes: ['char', 'varchar'] });

    expect(fields).toContain('Description');
    expect(fields).toContain('Code');
    expect(fields).not.toContain('Name');
  });

  test('skips virtualSql fields such as DisplayName from type fallback', () => {
    const fieldsMeta = {
      Name: { type: 'varchar' },
      DisplayName: { type: 'varchar', storageKind: 'virtualSql' },
      Code: { type: 'varchar' },
    };

    const fields = deriveKeywordFieldsFromMeta(fieldsMeta, { textTypes: ['char', 'varchar'] });

    expect(fields).toContain('Name');
    expect(fields).toContain('Code');
    expect(fields).not.toContain('DisplayName');
  });

  test('skips virtualRuntime compute fields such as NumberPreview from type fallback', () => {
    const fieldsMeta = {
      Name: { type: 'varchar' },
      NumberPreview: { type: 'varchar', storageKind: 'virtualRuntime' },
      Code: { type: 'varchar' },
    };

    const fields = deriveKeywordFieldsFromMeta(fieldsMeta, { textTypes: ['char', 'varchar'] });

    expect(fields).toContain('Name');
    expect(fields).toContain('Code');
    expect(fields).not.toContain('NumberPreview');
  });

  test('keeps non-stored related text fields in type fallback', () => {
    const fieldsMeta = {
      Name: { type: 'varchar' },
      CompanyName: {
        type: 'varchar',
        storageKind: 'virtualRuntime',
        computedKind: 'related',
        relatedPath: 'CompanyId.Name',
      },
      NumberPreview: { type: 'varchar', storageKind: 'virtualRuntime', computedKind: 'runtime' },
    };

    const fields = deriveKeywordFieldsFromMeta(fieldsMeta, { textTypes: ['char', 'varchar'] });

    expect(fields).toContain('Name');
    expect(fields).toContain('CompanyName');
    expect(fields).not.toContain('NumberPreview');
  });

  test('falls back to derived searchable fields when preferred fields are filtered out', () => {
    const fieldsMeta = {
      Name: { type: 'Char' },
      Title: { type: 'Varchar', searchable: true },
      Amount: { type: 'Decimal', searchable: false },
    };

    const resolved = resolveKeywordFieldsByMeta(['UnknownField'], {
      fieldsMeta,
      fallbackWhenFilteredEmpty: true,
      fallbackTextTypes: ['char', 'varchar'],
    });

    expect(resolved).toContain('Name');
    expect(resolved).toContain('Title');
    expect(resolved).not.toContain('Amount');
  });
});

describe('buildKeywordCondition', () => {
  test('returns null when metadata marks all fields as non-searchable', () => {
    const fieldsMeta = {
      Name: { type: 'Char', searchable: false },
      Notes: { type: 'Varchar', searchable: false },
    };

    const condition = buildKeywordCondition('abc', undefined, {
      fieldsMeta,
      fallbackWhenFilteredEmpty: true,
      fallbackTextTypes: ['char', 'varchar'],
    });

    expect(condition).toBeNull();
  });
});
