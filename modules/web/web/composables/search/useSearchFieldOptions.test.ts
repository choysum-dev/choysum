// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createTermReference } from '@/core/service/i18n';
import type { ComposerLike } from '@/web/web/i18n';
import {
  isFilterableSearchField,
  isGroupableSearchField,
  listSearchFieldOptions,
  resolveSearchFieldLabel,
  sortSearchFieldOptions,
  useFilterableSearchFields,
} from './useSearchFieldOptions';

function installComposer(composer: ComposerLike) {
  (globalThis as { $i18n?: ComposerLike }).$i18n = composer;
}

function clearComposer() {
  delete (globalThis as { $i18n?: ComposerLike }).$i18n;
  const win = (globalThis as { window?: { $i18n?: ComposerLike } }).window;
  if (win) delete win.$i18n;
}

afterEach(() => {
  clearComposer();
});

describe('useSearchFieldOptions', () => {
  test('lists filterable fields with resolved labels and excludes collections', () => {
    installComposer({
      t: (_key: string, fallback: string) => (fallback === 'Status' ? '状态' : fallback),
    });
    const statusText = createTermReference('demo', 'Status', { scope: 'demo.model.Widget.fields' });
    const store = {
      metadata: { fields: {
        Status: { id: '1', type: 'selection', string: 'Status', stringText: statusText },
        Lines: { id: '2', type: 'onetomany' },
        PartnerId: { id: '3', type: 'manytoone', relationModel: 'base.Partner' },
        DeletedAt: { id: '9', type: 'datetime' },
      } },
      getFieldsGetTranslatedString: () => undefined,
    } as any;

    expect(isFilterableSearchField('Lines', store.metadata.fields.Lines)).toBe(false);
    expect(isFilterableSearchField('PartnerId', store.metadata.fields.PartnerId)).toBe(true);
    expect(isFilterableSearchField('Id', undefined)).toBe(true);
    expect(isFilterableSearchField('DeletedAt', store.metadata.fields.DeletedAt)).toBe(true);
    expect(isGroupableSearchField('Lines', store.metadata.fields.Lines)).toBe(false);
    expect(isGroupableSearchField('Status', store.metadata.fields.Status)).toBe(true);
    expect(isGroupableSearchField('DeletedAt', store.metadata.fields.DeletedAt)).toBe(true);

    const filterable = listSearchFieldOptions(store, isFilterableSearchField);
    expect(filterable.map(f => f.prop)).toEqual(['Status', 'PartnerId', 'DeletedAt']);
    expect(filterable[0]?.label).toBe('状态');
  });

  test('sorts by id then label and resolves labels via helper APIs', () => {
    const sorted = sortSearchFieldOptions([
      { prop: 'B', label: 'Beta', id: '2' },
      { prop: 'A', label: 'Alpha', id: '1' },
      { prop: 'C', label: 'Charlie' },
    ]);
    expect(sorted.map(i => i.prop)).toEqual(['C', 'A', 'B']);

    const byIdOf = sortSearchFieldOptions(
      [
        { prop: 'Z', label: 'Zed' },
        { prop: 'A', label: 'Aye' },
      ],
      prop => (prop === 'A' ? '1' : '2')
    );
    expect(byIdOf.map(i => i.prop)).toEqual(['A', 'Z']);

    const store = {
      metadata: { fields: {
        Name: { id: '1', type: 'varchar', string: 'Name' },
        Ref: { id: '2', type: 'manytooneid', relationModel: 'base.X' },
        Tags: { id: '3', type: 'manytomany' },
        Blob: { id: '4', type: 'jsonobject' },
      } },
      getFieldsGetTranslatedString: (p: string) => (p === 'Name' ? '名称' : undefined),
    } as any;
    expect(isFilterableSearchField('Ref', store.metadata.fields.Ref)).toBe(true);
    expect(isGroupableSearchField('Tags', store.metadata.fields.Tags)).toBe(false);
    expect(isGroupableSearchField('Blob', store.metadata.fields.Blob)).toBe(false);

    const fields = useFilterableSearchFields(store);
    expect(fields.value.find(f => f.prop === 'Name')?.label).toBe('名称');
    expect(resolveSearchFieldLabel(undefined, 'Name')).toBe('Name');
    expect(resolveSearchFieldLabel(store, '')).toBe('');
    expect(resolveSearchFieldLabel(store, 'Name')).toBe('名称');
  });

  test('covers sort ties, scalar filterables, and metadata-less options', () => {
    const tied = sortSearchFieldOptions([
      { prop: 'B', label: 'Beta', id: '1' },
      { prop: 'A', label: 'Alpha', id: '1' },
    ]);
    expect(tied.map(i => i.prop)).toEqual(['A', 'B']);

    expect(isFilterableSearchField('Tags', { type: 'manytomany' } as any)).toBe(false);
    expect(isFilterableSearchField('Note', { type: 'text' } as any)).toBe(true);
    expect(isGroupableSearchField('Ok', { type: 'varchar' } as any)).toBe(true);

    const store = {
      metadata: { fields: {
        Bare: {},
        Typed: { type: 'int', string: 'Typed' },
      } },
    } as any;
    const opts = listSearchFieldOptions(store, () => true);
    expect(opts.find(o => o.prop === 'Bare')?.type).toBeUndefined();
    expect(opts.find(o => o.prop === 'Typed')?.type).toBe('int');
    expect(resolveSearchFieldLabel(store, 'Missing')).toBe('Missing');
  });
});
