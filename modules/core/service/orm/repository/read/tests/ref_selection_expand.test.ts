// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  expandManyToOneRefSelection,
  peelManyToOneRefNestedSelection,
  REF_SELECTION_EXPAND_IN_CHUNK,
} from '../ref_selection_expand';

function hostMeta() {
  return {
    fields: new Map<string, any>([
      ['Id', { type: 'char', column: { name: 'Id' } }],
      ['Username', { type: 'varchar', column: { name: 'Username' } }],
      [
        'CompanyId',
        {
          type: 'ManyToOneRef',
          column: { name: 'CompanyId' },
          relation: { targetModel: 'base.Company' },
        },
      ],
      [
        'CompanyIds',
        {
          type: 'ManyToManyRef',
          column: { name: 'CompanyIds' },
          relation: { targetModel: 'base.Company' },
        },
      ],
      [
        'PartnerId',
        {
          type: 'ManyToOne',
          column: { name: 'PartnerId' },
          relation: { targetModel: () => class Partner {} },
        },
      ],
      [
        'BrokenRefId',
        {
          type: 'ManyToOneRef',
          column: { name: 'BrokenRefId' },
          relation: { targetModel: 'NoDot' },
        },
      ],
    ]),
  } as any;
}

test('peelManyToOneRefNestedSelection peels Ref nested maps into scalar roots and a dial plan', () => {
  const { fields, plan } = peelManyToOneRefNestedSelection(hostMeta(), [
    'Username',
    { CompanyId: ['DisplayName'] },
    'CompanyId',
  ]);

  expect(fields).toEqual(['Username', 'CompanyId']);
  expect(plan).toEqual([
    {
      root: 'CompanyId',
      targetModel: 'base.Company',
      leaves: ['Id', 'DisplayName'],
      cardinality: 'one',
    },
  ]);
});

test('peelManyToOneRefNestedSelection merges duplicate Ref roots and leaves ManyToOne nested intact', () => {
  const { fields, plan } = peelManyToOneRefNestedSelection(hostMeta(), [
    { CompanyId: ['DisplayName'] },
    { CompanyId: ['Code', 'DisplayName'] },
    { CompanyIds: ['DisplayName', 'Code'] },
    { PartnerId: ['Id', 'Name'] },
    { BrokenRefId: ['DisplayName'] },
  ]);

  expect(fields).toEqual(['CompanyId', 'CompanyIds', { PartnerId: ['Id', 'Name'] }, { BrokenRefId: ['DisplayName'] }]);
  expect(plan).toEqual([
    {
      root: 'CompanyId',
      targetModel: 'base.Company',
      leaves: ['Id', 'DisplayName', 'Code'],
      cardinality: 'one',
    },
    {
      root: 'CompanyIds',
      targetModel: 'base.Company',
      leaves: ['Id', 'DisplayName', 'Code'],
      cardinality: 'many',
    },
  ]);
});

test('expandManyToOneRefSelection rewrites scalar Ref ids via dial Search', async () => {
  const records = [
    { Id: 'u1', CompanyId: 'cmp-1' },
    { Id: 'u2', CompanyId: 'cmp-2' },
  ];
  const calls: any[] = [];
  await expandManyToOneRefSelection(
    records,
    [{ root: 'CompanyId', targetModel: 'base.Company', leaves: ['Id', 'DisplayName'], cardinality: 'one' }],
    model => {
      expect(model).toBe('base.Company');
      return {
        async Search(condition: any, options: any) {
          calls.push({ condition, options });
          return [
            { Id: 'cmp-1', DisplayName: 'Main' },
            { Id: 'cmp-2', DisplayName: 'Other' },
          ];
        },
      };
    }
  );

  expect(calls).toHaveLength(1);
  expect(calls[0].condition).toEqual(['Id', 'in', ['cmp-1', 'cmp-2']]);
  expect(calls[0].options).toEqual({ fields: ['Id', 'DisplayName'] });
  expect(records[0].CompanyId).toEqual({ Id: 'cmp-1', DisplayName: 'Main' });
  expect(records[1].CompanyId).toEqual({ Id: 'cmp-2', DisplayName: 'Other' });
});

test('expandManyToOneRefSelection skips when any row already carries a nested object', async () => {
  const records = [
    { Id: 'u1', CompanyId: { Id: 'cmp-1', DisplayName: 'Keep' } },
    { Id: 'u2', CompanyId: 'cmp-2' },
  ];
  let dialCalls = 0;
  await expandManyToOneRefSelection(
    records,
    [{ root: 'CompanyId', targetModel: 'base.Company', leaves: ['Id', 'DisplayName'], cardinality: 'one' }],
    () => {
      dialCalls += 1;
      return {
        async Search() {
          return [{ Id: 'cmp-2', DisplayName: 'Other' }];
        },
      };
    }
  );

  expect(dialCalls).toBe(0);
  expect(records[0].CompanyId).toEqual({ Id: 'cmp-1', DisplayName: 'Keep' });
  expect(records[1].CompanyId).toBe('cmp-2');
});

test('expandManyToOneRefSelection soft-fails when dial Search throws', async () => {
  const records = [{ Id: 'u1', CompanyId: 'cmp-1' }];
  await expandManyToOneRefSelection(
    records,
    [{ root: 'CompanyId', targetModel: 'base.Company', leaves: ['Id', 'DisplayName'], cardinality: 'one' }],
    () => {
      throw new Error('dial unavailable');
    }
  );
  expect(records[0].CompanyId).toBe('cmp-1');
});

test('expandManyToOneRefSelection expands ManyToManyRef id lists and skips labeled objects', async () => {
  const records = [
    {
      Id: 'u1',
      CompanyIds: ['cmp-1', { Id: 'cmp-2', DisplayName: 'Keep' }, { Id: 'cmp-3' }],
    },
  ];
  const searched: string[][] = [];
  await expandManyToOneRefSelection(
    records,
    [{ root: 'CompanyIds', targetModel: 'base.Company', leaves: ['Id', 'DisplayName'], cardinality: 'many' }],
    () => ({
      async Search(condition: any) {
        searched.push(condition[2] as string[]);
        return (condition[2] as string[]).map(id => ({ Id: id, DisplayName: `N-${id}` }));
      },
    })
  );

  expect(searched).toEqual([['cmp-1', 'cmp-3']]);
  expect(records[0].CompanyIds).toEqual([
    { Id: 'cmp-1', DisplayName: 'N-cmp-1' },
    { Id: 'cmp-2', DisplayName: 'Keep' },
    { Id: 'cmp-3', DisplayName: 'N-cmp-3' },
  ]);
});

test('expandManyToOneRefSelection chunks large id sets', async () => {
  const ids = Array.from({ length: REF_SELECTION_EXPAND_IN_CHUNK + 3 }, (_, i) => `id-${i}`);
  const records = ids.map(id => ({ Id: `u-${id}`, CompanyId: id }));
  const chunkSizes: number[] = [];

  await expandManyToOneRefSelection(
    records,
    [{ root: 'CompanyId', targetModel: 'base.Company', leaves: ['Id', 'DisplayName'], cardinality: 'one' }],
    () => ({
      async Search(condition: any) {
        const chunk = condition[2] as string[];
        chunkSizes.push(chunk.length);
        return chunk.map(id => ({ Id: id, DisplayName: `N-${id}` }));
      },
    })
  );

  expect(chunkSizes).toEqual([REF_SELECTION_EXPAND_IN_CHUNK, 3]);
  expect(records[0].CompanyId).toEqual({ Id: 'id-0', DisplayName: 'N-id-0' });
  expect(records[records.length - 1].CompanyId).toEqual({
    Id: `id-${ids.length - 1}`,
    DisplayName: `N-id-${ids.length - 1}`,
  });
});
