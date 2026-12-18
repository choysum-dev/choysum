// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  buildTrackedDisplayOpts,
  relationIdFromEnvelope,
  resolveTrackedFieldLabel,
} from './trackedDisplayOpts';

test('relationIdFromEnvelope extracts ManyToOne(Id) ids and rejects noise', () => {
  expect(relationIdFromEnvelope(null)).toBeNull();
  expect(relationIdFromEnvelope({ t: 'varchar', v: 'x' })).toBeNull();
  expect(relationIdFromEnvelope({ t: 'ManyToOneId', v: { id: ' co1 ' } })).toBe('co1');
  expect(relationIdFromEnvelope({ t: 'ManyToOne', v: { id: '' } })).toBeNull();
  expect(relationIdFromEnvelope({ t: 'ManyToOneId', v: ['nope'] })).toBeNull();
  expect(relationIdFromEnvelope({ t: 'ManyToManyIds', v: ['co1', 'co2'] })).toBe('co1');
});

test('buildTrackedDisplayOpts returns empty maps for blank model or events', async () => {
  const empty = await buildTrackedDisplayOpts('', [{ Id: '1', FieldName: 'State' } as any]);
  expect(empty.selectionLabelsByField?.size ?? 0).toBe(0);
  const none = await buildTrackedDisplayOpts('sandbox.SandboxRecord', []);
  expect(none.lang).toBeNull();
  const labeled = await buildTrackedDisplayOpts('m', [{ Id: '1' } as any], 'zh_CN', {
    trueLabel: '是',
    falseLabel: '否',
  });
  expect(labeled.lang).toBe('zh_CN');
  expect(labeled.booleanTrueLabel).toBe('是');
  expect(labeled.booleanFalseLabel).toBe('否');
});

test('buildTrackedDisplayOpts loads selection labels after ensureFieldsGet', async () => {
  let ensured: string[] | null = null;
  const store = {
    ensureFieldsGet: async (names: string[]) => {
      ensured = names;
    },
    getFieldMeta: (name: string) =>
      name === 'State'
        ? {
            selection: [
              { value: 'draft', label: 'Draft' },
              { value: '', label: 'skip' },
              { value: 'open', label: 'Open' },
            ],
          }
        : undefined,
  };
  const opts = await buildTrackedDisplayOpts(
    'sandbox.SandboxRecord',
    [
      {
        Id: 'e1',
        FieldName: 'State',
        Type: 'update',
        OldValue: { t: 'selection', v: 'draft' },
        NewValue: { t: 'selection', v: 'open' },
      } as any,
    ],
    'en_US',
    null,
    { createModelStore: () => store },
  );
  expect(ensured).toEqual(['State']);
  expect((opts.selectionLabels as Map<string, string>).get('draft')).toBe('Draft');
  expect((opts.selectionLabelsByField as Map<string, Map<string, string>>).get('State')?.get('open')).toBe(
    'Open',
  );
});

test('buildTrackedDisplayOpts keeps going when ensureFieldsGet throws', async () => {
  const store = {
    ensureFieldsGet: async () => {
      throw new Error('fieldsget down');
    },
    metadata: {
      fields: {
        State: { selection: [{ value: 'done', label: 'Done' }] },
      },
    },
  };
  const opts = await buildTrackedDisplayOpts(
    'sandbox.SandboxRecord',
    [{ Id: 'e1', FieldName: 'State' } as any],
    null,
    null,
    { createModelStore: () => store },
  );
  expect((opts.selectionLabels as Map<string, string>).get('done')).toBe('Done');
});

test('buildTrackedDisplayOpts returns early when createModelStore throws', async () => {
  const opts = await buildTrackedDisplayOpts(
    'missing.Model',
    [{ Id: 'e1', FieldName: 'State' } as any],
    null,
    null,
    {
      createModelStore: () => {
        throw new Error('unknown model');
      },
    },
  );
  expect((opts.selectionLabels as Map<string, string>).size).toBe(0);
});

test('buildTrackedDisplayOpts browses relation labels and tolerates Browse failures', async () => {
  const stores: Record<string, any> = {
    'sandbox.SandboxRecord': {
      getFieldMeta: (name: string) =>
        name === 'CompanyId' ? { relationModel: 'base.Company' } : undefined,
    },
    'base.Company': {
      BrowseMany: async (ids: string[]) => {
        expect(ids).toContain('co1');
        return [{ Id: 'co1', DisplayName: 'Main Co' }, { Id: '  ', Name: 'x' }, { Name: 'no-id' }];
      },
    },
    'base.Broken': {
      BrowseMany: async () => {
        throw new Error('browse failed');
      },
    },
  };
  const opts = await buildTrackedDisplayOpts(
    'sandbox.SandboxRecord',
    [
      {
        Id: 'e1',
        FieldName: 'CompanyId',
        OldValue: { t: 'ManyToOneId', v: { id: 'co1' } },
        NewValue: { t: 'ManyToOneId', v: { id: 'co2' } },
      } as any,
    ],
    null,
    null,
    {
      createModelStore: (model: string) => {
        if (model === 'base.Company') return stores['base.Company'];
        return stores['sandbox.SandboxRecord'];
      },
    },
  );
  expect((opts.relationLabels as Map<string, string>).get('co1')).toBe('Main Co');

  // Second pass: relation target create fails → skip; Browse throws → keep raw.
  stores['sandbox.SandboxRecord'].getFieldMeta = () => ({ relationModel: 'base.Missing' });
  const skip = await buildTrackedDisplayOpts(
    'sandbox.SandboxRecord',
    [
      {
        Id: 'e2',
        FieldName: 'CompanyId',
        NewValue: { t: 'ManyToOneId', v: { id: 'co9' } },
      } as any,
    ],
    null,
    null,
    {
      createModelStore: (model: string) => {
        if (model === 'base.Missing') throw new Error('no store');
        return stores['sandbox.SandboxRecord'];
      },
    },
  );
  expect((skip.relationLabels as Map<string, string>).size).toBe(0);

  stores['sandbox.SandboxRecord'].getFieldMeta = () => ({ relationModel: 'base.Broken' });
  const failed = await buildTrackedDisplayOpts(
    'sandbox.SandboxRecord',
    [
      {
        Id: 'e3',
        FieldName: 'CompanyId',
        NewValue: { t: 'ManyToOneId', v: { id: 'co8' } },
      } as any,
    ],
    null,
    null,
    {
      createModelStore: (model: string) => {
        if (model === 'base.Broken') return stores['base.Broken'];
        return stores['sandbox.SandboxRecord'];
      },
    },
  );
  expect((failed.relationLabels as Map<string, string>).size).toBe(0);
});

test('buildTrackedDisplayOpts browses DisplayName for ManyToManyIds envelopes', async () => {
  let browsedIds: string[] | undefined;
  const opts = await buildTrackedDisplayOpts(
    'auth.User',
    [
      {
        Id: 'e1',
        FieldName: 'RoleIds',
        OldValue: { t: 'ManyToManyIds', v: ['role1'] },
        NewValue: { t: 'ManyToManyIds', v: ['role1', 'role2', '  '] },
      } as any,
    ],
    null,
    null,
    {
      createModelStore: (model: string) => {
        if (model === 'auth.Role') {
          return {
            BrowseMany: async (ids: string[], fields: string[]) => {
              browsedIds = ids;
              expect(fields).toEqual(['Id', 'DisplayName']);
              return [
                { Id: 'role1', DisplayName: 'Admin' },
                { Id: 'role2', DisplayName: 'User' },
              ];
            },
          };
        }
        return {
          getFieldMeta: (name: string) =>
            name === 'RoleIds' ? { relationModel: 'auth.Role' } : undefined,
        };
      },
    },
  );
  expect(browsedIds?.sort()).toEqual(['role1', 'role2']);
  expect((opts.relationLabels as Map<string, string>).get('role1')).toBe('Admin');
  expect((opts.relationLabels as Map<string, string>).get('role2')).toBe('User');
});

test('buildTrackedDisplayOpts falls back to id when DisplayName is blank', async () => {
  let browsedFields: string[] | undefined;
  const opts = await buildTrackedDisplayOpts(
    'sandbox.SandboxRecord',
    [
      {
        Id: 'e1',
        FieldName: 'CompanyId',
        NewValue: { t: 'ManyToOne', v: { id: 'co2' } },
      } as any,
    ],
    null,
    null,
    {
      createModelStore: (model: string) => {
        if (model === 'base.Company') {
          return {
            BrowseMany: async (_ids: string[], fields: string[]) => {
              browsedFields = fields;
              return [{ Id: 'co2', DisplayName: '  ', Name: 'Ignored' }];
            },
          };
        }
        return {
          getFieldMeta: () => ({ relationModel: 'base.Company' }),
        };
      },
    },
  );
  expect(browsedFields).toEqual(['Id', 'DisplayName']);
  expect((opts.relationLabels as Map<string, string>).get('co2')).toBe('co2');
});

test('resolveTrackedFieldLabel falls back to field name on blank or store errors', () => {
  expect(resolveTrackedFieldLabel('', 'State')).toBe('State');
  expect(resolveTrackedFieldLabel('sandbox.SandboxRecord', '')).toBe('');
  expect(
    resolveTrackedFieldLabel('sandbox.SandboxRecord', 'State', {
      createModelStore: () => {
        throw new Error('boom');
      },
    }),
  ).toBe('State');
  expect(
    resolveTrackedFieldLabel('sandbox.SandboxRecord', 'State', {
      createModelStore: () =>
        ({
          getFieldMeta: () => ({ string: '状态' }),
          getFieldsGetTranslatedString: () => '状态',
        }) as any,
      getGlobalComposer: () => null,
    }),
  ).toBeTruthy();
});
