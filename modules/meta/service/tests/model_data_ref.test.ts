// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import { createServiceByModel, registerServiceFactory } from '@/core/service/rpc';
import { MetadataStorage } from '@/core/service/orm/metadata/storage';
import MetaModelData, { parseMetaModelDataKey } from '../models/model_data';

async function expectRejects(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    expect(false).toBe(true);
  } catch (err) {
    expect(err instanceof ChoysumError).toBe(true);
    expect((err as ChoysumError).code).toBe(code);
  }
}

test('parseMetaModelDataKey accepts module.name and rejects invalid keys', () => {
  expect(parseMetaModelDataKey(' base.company_main ')).toEqual({ module: 'base', name: 'company_main' });
  // Align with host splitRef (SplitN('.', 2)): dots after the first belong to name.
  expect(parseMetaModelDataKey('foo.bar.baz')).toEqual({ module: 'foo', name: 'bar.baz' });

  for (const bad of ['', '   ', 'a', '.', 'a.', '.b', ' . ', 'mod. ', null, undefined] as any[]) {
    try {
      parseMetaModelDataKey(bad);
      expect(false).toBe(true);
    } catch (err) {
      expect(err instanceof ChoysumError).toBe(true);
      expect((err as ChoysumError).code).toBe('EXTERNAL_ID_INVALID_KEY');
    }
  }
});

test('MetaModelData.Ref returns ResId; RefOrNull returns null; missing Ref raises', async () => {
  const store: Array<{ Module: string; Name: string; Application: string; ModelName: string; ResId?: string | null }> = [
    { Module: 'base', Name: 'company_main', Application: 'base', ModelName: 'Company', ResId: 'res-company-1' },
    { Module: 'foo', Name: 'bar.baz', Application: 'foo', ModelName: 'Thing', ResId: 'res-foo-1' },
    { Module: 'empty', Name: 'res', Application: 'empty', ModelName: 'Thing', ResId: '   ' },
    { Module: 'blank', Name: 'res', Application: 'blank', ModelName: 'Thing' },
  ];
  const originalSearch = MetaModelData.Search;
  MetaModelData.Search = (async (condition: any) => {
    const and = condition?.And || [];
    const module = and.find((x: any) => x[0] === 'Module')?.[2];
    const name = and.find((x: any) => x[0] === 'Name')?.[2];
    return store.filter(row => row.Module === module && row.Name === name);
  }) as any;

  try {
    expect(await MetaModelData.Ref('base.company_main')).toBe('res-company-1');
    expect(await MetaModelData.Ref('foo.bar.baz')).toBe('res-foo-1');
    expect(await MetaModelData.RefOrNull('base.company_main')).toBe('res-company-1');
    expect(await MetaModelData.RefOrNull('base.missing')).toBeNull();
    // Row present but blank/missing ResId still counts as missing.
    expect(await MetaModelData.RefOrNull('empty.res')).toBeNull();
    expect(await MetaModelData.RefOrNull('blank.res')).toBeNull();
    await expectRejects(MetaModelData.Ref('empty.res'), 'EXTERNAL_ID_NOT_FOUND');
    await expectRejects(MetaModelData.Ref('blank.res'), 'EXTERNAL_ID_NOT_FOUND');
    await expectRejects(MetaModelData.Ref('base.missing'), 'EXTERNAL_ID_NOT_FOUND');
    await expectRejects(MetaModelData.Ref(''), 'EXTERNAL_ID_INVALID_KEY');
    await expectRejects(MetaModelData.Ref('solo'), 'EXTERNAL_ID_INVALID_KEY');
    await expectRejects(MetaModelData.RefOrNull('solo'), 'EXTERNAL_ID_INVALID_KEY');
    expect(await MetaModelData.RefOrNull('base.missing.extra')).toBeNull();
  } finally {
    MetaModelData.Search = originalSearch;
  }
});

test('MetaModelData.ModelId is a physical effective FK column, not tip SqlCompute', () => {
  const modelMeta = MetadataStorage.instance.getModelMetadata(MetaModelData as any);
  expect(modelMeta.sqlComputeHandlers?.get('ModelId')).toBeUndefined();

  const modelIdField = modelMeta.fields.get('ModelId') as any;
  expect(modelIdField?.column).toBeDefined();
  expect(modelIdField?.type).toBe('ManyToOne');

  const proto = MetaModelData.prototype as any;
  expect(proto.sqlModelId).toBeUndefined();
});

test('MetaModelData.EnsureImportExternalId reuses mapping and creates import.<resId>', async () => {
  const store: Array<{
    Module: string;
    Name: string;
    Application: string;
    ModelName: string;
    ResId: string;
    ModelId?: string;
  }> = [
    {
      Module: 'base',
      Name: 'currency_cny',
      Application: 'base',
      ModelName: 'Currency',
      ResId: 'cur-existing',
    },
  ];
  const created: any[] = [];
  const originalSearch = MetaModelData.Search;
  const originalCreate = MetaModelData.Create;
  const originalSudo = MetaModelData.sudo;
  const MetaModel = (await import('../models/model')).default;
  const originalModelSearch = MetaModel.Search;

  MetaModelData.sudo = ((fn: () => any) => fn()) as any;
  MetaModelData.Search = (async (condition: any) => {
    const and = condition?.And || [];
    const resId = and.find((x: any) => x[0] === 'ResId')?.[2];
    const application = and.find((x: any) => x[0] === 'Application')?.[2];
    const modelName = and.find((x: any) => x[0] === 'ModelName')?.[2];
    return store.filter(
      row => row.ResId === resId && row.Application === application && row.ModelName === modelName
    );
  }) as any;
  MetaModel.Search = (async () => [{ Id: 'meta-model-currency' }]) as any;
  MetaModelData.Create = (async (values: any) => {
    created.push(values);
    store.push({
      Module: values.Module,
      Name: values.Name,
      Application: values.Application,
      ModelName: values.ModelName,
      ResId: values.ResId,
      ModelId: values.ModelId,
    });
    return values;
  }) as any;

  try {
    expect(
      await MetaModelData.EnsureImportExternalId({ Model: 'base.Currency', ResId: 'cur-existing' })
    ).toEqual({ ExternalId: 'base.currency_cny' });
    expect(created.length).toBe(0);

    expect(
      await MetaModelData.EnsureImportExternalId({ Model: 'base.Currency', ResId: 'cur-new' })
    ).toEqual({ ExternalId: 'import.cur-new' });
    expect(created.length).toBe(1);
    expect(created[0].Module).toBe('import');
    expect(created[0].Name).toBe('cur-new');
    expect(created[0].ModelId).toBe('meta-model-currency');

    await expectRejects(
      MetaModelData.EnsureImportExternalId({ Model: 'base.Currency', ResId: '' }),
      'EXTERNAL_ID_INVALID_KEY'
    );
    await expectRejects(
      MetaModelData.EnsureImportExternalId({ Model: 'Currency', ResId: 'x' }),
      'EXTERNAL_ID_INVALID_KEY'
    );
  } finally {
    MetaModelData.Search = originalSearch;
    MetaModelData.Create = originalCreate;
    MetaModelData.sudo = originalSudo;
    MetaModel.Search = originalModelSearch;
  }
});

test('createServiceByModel(meta.MetaModelData) dials Ref after factory registration', async () => {
  // Production registers meta.MetaModelData via generated service clients
  // (internal/module/artifact/generate/serviceclient.ts.tpl → home/generated/service/meta/service.ts).
  // Unit tests stub a thin factory so Ref can run against a mocked Search without gRPC.
  registerServiceFactory('meta.MetaModelData', () => ({
    Ref: (xmlId: string) => MetaModelData.Ref(xmlId),
    RefOrNull: (xmlId: string) => MetaModelData.RefOrNull(xmlId),
  }));
  const dialed = createServiceByModel<typeof MetaModelData>('meta.MetaModelData');
  expect(typeof dialed.Ref).toBe('function');
  expect(typeof dialed.RefOrNull).toBe('function');

  const originalSearch = MetaModelData.Search;
  MetaModelData.Search = (async (condition: any) => {
    const and = condition?.And || [];
    const module = and.find((x: any) => x[0] === 'Module')?.[2];
    const name = and.find((x: any) => x[0] === 'Name')?.[2];
    if (module === 'auth' && name === 'user_admin') {
      return [{ ResId: 'user-admin-id' }];
    }
    return [];
  }) as any;

  try {
    expect(await dialed.Ref('auth.user_admin')).toBe('user-admin-id');
    expect(await dialed.RefOrNull('auth.missing')).toBeNull();
  } finally {
    MetaModelData.Search = originalSearch;
  }
});

test('MetaModelData DisplayName SqlCompute uses Module.Name', () => {
  const meta = MetadataStorage.instance.getModelMetadata(MetaModelData as any);
  expect(meta.sqlComputeHandlers?.get('DisplayName')?.method).toBe('sqlDisplayName');
  const row = Object.create(MetaModelData.prototype) as any;
  Object.defineProperty(row, '$sql', {
    value: {
      field: (name: string) => name,
      str: { concatWs: (sep: string, ...parts: string[]) => parts.join(sep) },
    },
  });
  expect(row.sqlDisplayName()).toBe('Module.Name');
});
