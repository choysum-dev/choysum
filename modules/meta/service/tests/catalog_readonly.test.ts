// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '@/core/service/api/metadata';
import MetaApplication from '../models/application';
import MetaModel from '../models/model';
import MetaModelData from '../models/model_data';
import MetaModule from '../models/module';
import MetaModuleCatalog from '../models/module_catalog';
import MetaModuleCatalogDepend from '../models/module_catalog_depend';
import MetaModuleOperation from '../models/module_operation';
import MetaModuleSourceSnapshot from '../models/module_source_snapshot';
import MetaUiResource from '../models/ui_resource';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const CTX_OVERRIDE_KEY = Symbol.for('choysum.ctx.override');
const CTX_FROZEN_KEY = Symbol.for('choysum.ctx.frozen');

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum;
  if (!root) {
    throw new Error('missing global $choysum; meta catalog readonly tests must run under the QuickJS-first harness');
  }
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};
  return jsCtx;
}

function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = {
    depth: 0,
    companyMode: 'skip',
    recordRuleMode: 'skip',
    fieldRuleMode: 'skip',
  };
  jsCtx.identity = { userId: 'admin' };
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
  delete (jsCtx as any)[CTX_OVERRIDE_KEY];
  delete (jsCtx as any)[CTX_FROZEN_KEY];
}

function readonlyFlag(Model: any): boolean {
  return MetadataStorage.instance.getModelMetadata(Model)?.readonly === true;
}

test('catalog mappings mark readonly except operation, model data, and depend edges', () => {
  expect(readonlyFlag(MetaApplication)).toBe(true);
  expect(readonlyFlag(MetaModule)).toBe(true);
  expect(readonlyFlag(MetaModel)).toBe(true);
  expect(readonlyFlag(MetaModuleCatalog)).toBe(true);
  expect(readonlyFlag(MetaModuleSourceSnapshot)).toBe(true);
  expect(readonlyFlag(MetaUiResource)).toBe(true);

  expect(readonlyFlag(MetaModuleOperation)).toBe(false);
  expect(readonlyFlag(MetaModelData)).toBe(false);
  expect(readonlyFlag(MetaModuleCatalogDepend)).toBe(false);
});

async function expectReadonlyReject(promise: Promise<unknown>): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  expect(String((caught as Error)?.message || caught)).toMatch(/readonly/i);
}

test('MetaModule.Create is rejected because the catalog mapping is readonly', async () => {
  resetRequestContext();
  await expectReadonlyReject(MetaModule.Create({ Name: 'readonly-fixture-mod' } as any, ['Id'] as any));
});

test('MetaModuleSourceSnapshot DisplayName SqlCompute uses ModuleName / SourceType', () => {
  const meta = MetadataStorage.instance.getModelMetadata(MetaModuleSourceSnapshot as any);
  expect(meta.sqlComputeHandlers?.get('DisplayName')?.method).toBe('sqlDisplayName');
  const row = Object.create(MetaModuleSourceSnapshot.prototype) as any;
  Object.defineProperty(row, '$sql', {
    value: {
      field: (name: string) => name,
      str: { concatWs: (sep: string, ...parts: string[]) => parts.join(sep) },
    },
  });
  expect(row.sqlDisplayName()).toBe('ModuleName / SourceType');
});

test('MetaModuleSourceSnapshot.Create is rejected because the catalog mapping is readonly', async () => {
  resetRequestContext();
  await expectReadonlyReject(
    MetaModuleSourceSnapshot.Create(
      {
        ModuleName: 'readonly-fixture-mod',
        SourceType: 'local',
        SourceRef: 'modules',
        Available: true,
      } as any,
      ['Id'] as any
    )
  );
});

test('MetaModuleSourceSnapshot.DeleteById is rejected because the catalog mapping is readonly', async () => {
  resetRequestContext();
  await expectReadonlyReject(MetaModuleSourceSnapshot.DeleteById('readonly-fixture-id'));
});
