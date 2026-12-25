// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model } from '../decorator';
import { ChoysumError } from '@/core/service/error';
import { MetadataStorage } from '../metadata/storage';
import TranslationTermBaseModel, {
  __applyOverrideSourceWhenValueEditedForTest,
  __compareTermHashKeysForTest,
  __normalizeKindForTest,
  __normalizeSourceForTest,
  __resetTranslationTermUniqueIndexTablesForTest,
} from './translation_term_base_model';

@Model('TranslationTerm', { application: 'ttcov', softDelete: false })
class TtCovTerm extends TranslationTermBaseModel {}

@Model('TranslationTerm', { application: 'core', softDelete: false })
class TtCoreTerm extends TranslationTermBaseModel {}

@Model('TranslationTerm', { application: 'ttsoft' })
class TtSoftTerm extends TranslationTermBaseModel {}

async function expectRejects(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    expect(false).toBe(true);
  } catch (err) {
    expect(err instanceof ChoysumError).toBe(true);
    expect((err as ChoysumError).code).toBe(code);
  }
}

function installSearch(ctor: typeof TtCovTerm, rows: any[] | null | undefined) {
  const original = ctor.Search;
  ctor.Search = (async () => rows) as any;
  return () => {
    ctor.Search = original;
  };
}

test('GetTranslations Search runs under authz rule bypass (gateway internal identity)', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const {
    getFieldRuleBypassDepth,
    getRecordRuleBypassDepth,
  } = await import('../repository/authz');
  const key = '$choysum';
  const hadOwn = Object.prototype.hasOwnProperty.call(globalThis as object, key);
  const previous = (globalThis as Record<string, unknown>)[key];
  (globalThis as Record<string, unknown>)[key] = {
    request: { context: { req: { id: `tt-bypass-${Date.now()}` } } },
    db: { dialectName: 'sqlite', execute: async () => undefined },
  };
  let sawBypass = false;
  const original = TtCovTerm.Search;
  TtCovTerm.Search = (async () => {
    if (getRecordRuleBypassDepth() > 0 && getFieldRuleBypassDepth() > 0) {
      sawBypass = true;
    }
    return [{ Module: 'auth', Scope: 'ui', Src: 'Hi', Value: '你好', Kind: 'literal', Source: 'packaged' }];
  }) as any;
  try {
    const out = await TtCovTerm.GetTranslations({ lang: 'zh_CN', module_names: ['auth'] });
    expect(sawBypass).toBe(true);
    expect(getRecordRuleBypassDepth()).toBe(0);
    expect(getFieldRuleBypassDepth()).toBe(0);
    expect(out.terms_by_module!).toEqual({ auth: { ui: { Hi: '你好' } } });
  } finally {
    if (hadOwn) (globalThis as Record<string, unknown>)[key] = previous;
    else delete (globalThis as Record<string, unknown>)[key];
    TtCovTerm.Search = original;
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('GetTranslations rejects missing lang and softDelete models', async () => {
  await expectRejects(TtCovTerm.GetTranslations({} as any), 'TRANSLATION_TERM_LANG_REQUIRED');
  await expectRejects(TtCovTerm.GetTranslations({ lang: '   ' }), 'TRANSLATION_TERM_LANG_REQUIRED');
  await expectRejects(TtSoftTerm.GetTranslations({ lang: 'zh_CN' }), 'TRANSLATION_TERM_SOFT_DELETE');
});

test('GetTranslations core application reads catalog like host apps', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const restore = installSearch(TtCoreTerm, [
    { Module: 'core', Scope: 'ui', Src: 'Hi', Value: '你好', Kind: 'literal', Source: 'packaged' },
  ]);
  const originalChoysum = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { db: { dialectName: 'sqlite', execute: async () => undefined } };
  try {
    const out = await TtCoreTerm.GetTranslations({ lang: 'zh_CN', module_names: ['core'] });
    expect(out.terms_by_module!).toEqual({ core: { ui: { Hi: '你好' } } });
    expect(out.hash).not.toBe('e3b0c44298fc1c14');
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('GetTranslations hashes language-wide and filters module_names', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const rows = [
    { Module: 'auth', Scope: 'ui', Src: 'Hello', Value: '你好', Kind: 'literal', Source: 'packaged' },
    { Module: 'auth', Scope: 'ui', Src: 'Bye', Value: '再见', Kind: 'model', Source: 'packaged' },
    { Module: 'base', Scope: 'msg', Src: 'Ok', Value: '好', Kind: '', Source: '' },
    { Module: '  ', Scope: 'x', Src: 'skip', Value: 'n', Kind: 'literal', Source: 'packaged' },
    { Module: 'auth', Scope: 'ui', Src: '', Value: 'empty-src', Kind: 'literal', Source: 'packaged' },
    { Module: 'web', Scope: 'a', Src: 'A', Value: '1', Kind: 'literal', Source: 'override' },
    { Module: 'web', Scope: 'b', Src: 'B', Value: '2', Kind: 'literal', Source: 'packaged' },
  ];
  const restore = installSearch(TtCovTerm, rows);
  const originalChoysum = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { db: { dialectName: 'sqlite', execute: async () => undefined } };
  try {
    const emptyMods = await TtCovTerm.GetTranslations({ lang: 'zh_CN' });
    expect(emptyMods.unchanged).toBe(false);
    expect(emptyMods.terms_by_module).toEqual({});
    expect(emptyMods.hash).not.toBe('e3b0c44298fc1c14');

    const filtered = await TtCovTerm.GetTranslations({
      lang: 'zh_CN',
      module_names: ['auth', 'auth', '  ', 'missing', 'web'],
    });
    expect(filtered.hash).toBe(emptyMods.hash);
    expect(filtered.terms_by_module).toEqual({
      auth: { ui: { Hello: '你好' } },
      web: { a: { A: '1' }, b: { B: '2' } },
    });

    const camel = await TtCovTerm.GetTranslations({
      lang: 'zh_CN',
      moduleNames: ['base'],
    });
    expect(camel.terms_by_module).toEqual({
      base: { msg: { Ok: '好' } },
    });

    const unchanged = await TtCovTerm.GetTranslations({ lang: 'zh_CN', hash: emptyMods.hash });
    expect(unchanged).toEqual({ lang: 'zh_CN', hash: emptyMods.hash, unchanged: true });
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('GetTranslations tolerates non-array Search and empty catalog', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const restore = installSearch(TtCovTerm, null as any);
  const originalChoysum = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { db: { dialectName: 'sqlite' } };
  try {
    const out = await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['auth'] });
    expect(out.hash).toBe('e3b0c44298fc1c14');
    expect(out.terms_by_module!).toEqual({});
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('ensureTermUniqueIndex covers dialects, cache, and duplicate errors', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const restore = installSearch(TtCovTerm, []);
  const originalChoysum = (globalThis as any).$choysum;
  const ddls: string[] = [];

  try {
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'postgres',
        execute: async (ddl: string) => {
          ddls.push(ddl);
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
    expect(ddls.some(d => d.includes('IF NOT EXISTS') && d.includes('"'))).toBe(true);
    const afterPg = ddls.length;
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
    expect(ddls.length).toBe(afterPg);

    __resetTranslationTermUniqueIndexTablesForTest();
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'postgresql',
        execute: async (ddl: string) => {
          ddls.push(ddl);
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
    expect(ddls[ddls.length - 1]).toContain('CREATE UNIQUE INDEX IF NOT EXISTS');

    __resetTranslationTermUniqueIndexTablesForTest();
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'mysql',
        execute: async (ddl: string) => {
          ddls.push(ddl);
          throw new Error('Duplicate key name');
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
    const afterDup = ddls.length;
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
    expect(ddls.length).toBe(afterDup);

    __resetTranslationTermUniqueIndexTablesForTest();
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'mysql',
        execute: async () => {
          throw new Error('connection reset');
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });

    __resetTranslationTermUniqueIndexTablesForTest();
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'sqlite',
        execute: async (ddl: string) => {
          ddls.push(ddl);
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
    expect(ddls[ddls.length - 1]).toContain('`');

    // tableName as function + empty table early-return path via metadata tweak
    __resetTranslationTermUniqueIndexTablesForTest();
    const meta = MetadataStorage.instance.getModelMetadata(TtCovTerm as any);
    const originalTable = meta.tableName;
    try {
      meta.tableName = (() => 'tt_fn_table') as any;
      (globalThis as any).$choysum = {
        db: {
          dialectName: 'sqlite',
          execute: async (ddl: string) => {
            ddls.push(ddl);
          },
        },
      };
      await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
      expect(ddls.some(d => d.includes('tt_fn_table'))).toBe(true);

      meta.tableName = '' as any;
      __resetTranslationTermUniqueIndexTablesForTest();
      const beforeEmpty = ddls.length;
      await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
      expect(ddls.length).toBe(beforeEmpty);
    } finally {
      meta.tableName = originalTable;
    }
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('GetTranslations covers nullish/falsy branches and default req', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  // Default parameter `req = {}` (no-arg call).
  await expectRejects(TtCovTerm.GetTranslations(), 'TRANSLATION_TERM_LANG_REQUIRED');

  const rows = [
    // falsy Module/Scope/Src/Value for || and ?? in hash map + terms filter
    { Module: '', Scope: '', Src: 'keep-out', Value: null, Kind: null, Source: null },
    { Module: null, Scope: null, Src: null, Value: undefined, Kind: undefined, Source: undefined },
    // literal with null Value still emitted when module wanted
    { Module: 'auth', Scope: 'ui', Src: 'NullVal', Value: null, Kind: 'literal', Source: 'packaged' },
    { Module: 'auth', Scope: '', Src: 'EmptyScope', Value: undefined, Kind: 'literal', Source: '' },
    // force sort ternary both directions on kind/value/source
    { Module: 'sort', Scope: 's', Src: 'k', Value: 'a', Kind: 'aaa', Source: 'aaa' },
    { Module: 'sort', Scope: 's', Src: 'k', Value: 'z', Kind: 'zzz', Source: 'zzz' },
    { Module: 'sort', Scope: 's', Src: 'k', Value: 'm', Kind: 'mmm', Source: 'mmm' },
  ];
  const restore = installSearch(TtCovTerm, rows);
  const originalChoysum = (globalThis as any).$choysum;
  // dialectName missing → || 'sqlite' fallback; no execute function branch
  (globalThis as any).$choysum = { db: {} };
  try {
    const out = await TtCovTerm.GetTranslations({
      lang: 'zh_CN',
      module_names: ['auth', null, undefined, '', 'auth', 'sort'] as any,
    });
    expect(out.terms_by_module!.auth.ui.NullVal).toBe('');
    expect(out.terms_by_module!.auth[''].EmptyScope).toBe('');
    expect(out.hash).toHaveLength(16);
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('GetTranslations empty application metadata branch', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const meta = MetadataStorage.instance.getModelMetadata(TtCovTerm as any);
  const prev = meta.application;
  meta.application = '';
  try {
    const out = await TtCovTerm.GetTranslations({ lang: 'en_US' });
    expect(out.hash).toBe('e3b0c44298fc1c14');
    expect(out.terms_by_module!).toEqual({});
    const unchanged = await TtCovTerm.GetTranslations({ lang: 'en_US', hash: 'e3b0c44298fc1c14' });
    expect(unchanged.unchanged).toBe(true);
  } finally {
    meta.application = prev;
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('ensureTermUniqueIndex catch nullish message branches', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const restore = installSearch(TtCovTerm, []);
  const originalChoysum = (globalThis as any).$choysum;
  try {
    // throw string → message missing, fall through to err
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'mysql',
        execute: async () => {
          throw 'already exists';
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });

    __resetTranslationTermUniqueIndexTablesForTest();
    // throw null → message and err both nullish → ''
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'mysql',
        execute: async () => {
          throw null;
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });

    __resetTranslationTermUniqueIndexTablesForTest();
    // mysql success path (no throw)
    const ddls: string[] = [];
    (globalThis as any).$choysum = {
      db: {
        dialectName: 'mysql',
        execute: async (ddl: string) => {
          ddls.push(ddl);
        },
      },
    };
    await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['x'] });
    expect(ddls[0]).toContain('module(64)');
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('normalizeKind/Source and compareTermHashKeys cover every branch', () => {
  expect(__normalizeKindForTest(null)).toBe('literal');
  expect(__normalizeKindForTest(undefined)).toBe('literal');
  expect(__normalizeKindForTest('')).toBe('literal');
  expect(__normalizeKindForTest('  ')).toBe('literal');
  expect(__normalizeKindForTest('model')).toBe('model');

  expect(__normalizeSourceForTest(null)).toBe('packaged');
  expect(__normalizeSourceForTest(undefined)).toBe('packaged');
  expect(__normalizeSourceForTest('')).toBe('packaged');
  expect(__normalizeSourceForTest('  ')).toBe('packaged');
  expect(__normalizeSourceForTest('override')).toBe('override');

  const noopPatch: Record<string, unknown> = { Value: 'same' };
  __applyOverrideSourceWhenValueEditedForTest(noopPatch, [{ Value: 'same', Source: 'packaged' }]);
  expect(noopPatch.Source).toBeUndefined();

  const changePatch: Record<string, unknown> = { Value: 'new' };
  __applyOverrideSourceWhenValueEditedForTest(changePatch, [{ Value: 'old', Source: 'packaged' }]);
  expect(changePatch.Source).toBe('override');

  const alreadyOverride: Record<string, unknown> = { Value: 'new' };
  __applyOverrideSourceWhenValueEditedForTest(alreadyOverride, [{ Value: 'old', Source: 'override' }]);
  expect(alreadyOverride.Source).toBeUndefined();

  const noExisting: Record<string, unknown> = { Value: 'x', Source: 'packaged' };
  __applyOverrideSourceWhenValueEditedForTest(noExisting, []);
  expect(noExisting.Source).toBe('packaged');

  const multiRowPartial: Record<string, unknown> = { Value: 'A' };
  __applyOverrideSourceWhenValueEditedForTest(multiRowPartial, [
    { Value: 'A', Source: 'packaged' },
    { Value: 'B', Source: 'packaged' },
  ]);
  expect(multiRowPartial.Source).toBeUndefined();

  const multiRowAllChange: Record<string, unknown> = { Value: 'Z' };
  __applyOverrideSourceWhenValueEditedForTest(multiRowAllChange, [
    { Value: 'A', Source: 'packaged' },
    { Value: 'B', Source: 'packaged' },
  ]);
  expect(multiRowAllChange.Source).toBe('override');

  const multiRowMixed: Record<string, unknown> = { Value: 'Z' };
  __applyOverrideSourceWhenValueEditedForTest(multiRowMixed, [
    { Value: 'A', Source: 'packaged' },
    { Value: 'B', Source: 'override' },
  ]);
  expect(multiRowMixed.Source).toBeUndefined();

  const explicitSource: Record<string, unknown> = { Value: 'new', Source: 'packaged' };
  __applyOverrideSourceWhenValueEditedForTest(explicitSource, [{ Value: 'old', Source: 'packaged' }]);
  expect(explicitSource.Source).toBe('packaged');

  const base = { module: 'm', scope: 's', src: 'r', kind: 'k', value: 'v', source: 'o' };
  for (const dim of ['module', 'scope', 'src', 'kind', 'value', 'source'] as const) {
    const low = { ...base, [dim]: 'a' };
    const high = { ...base, [dim]: 'z' };
    expect(__compareTermHashKeysForTest(low, high)).toBe(-1);
    expect(__compareTermHashKeysForTest(high, low)).toBe(1);
  }
  expect(__compareTermHashKeysForTest(base, { ...base })).toBe(0);
});

test('computeTermHash sort comparator covers all key dimensions', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  // Pairs differ only on one sort key so every branch of the comparator runs.
  const rows = [
    { Module: 'b', Scope: 's', Src: 's', Value: 'v', Kind: 'literal', Source: 'packaged' },
    { Module: 'a', Scope: 's', Src: 's', Value: 'v', Kind: 'literal', Source: 'packaged' },
    { Module: 'a', Scope: 't', Src: 's', Value: 'v', Kind: 'literal', Source: 'packaged' },
    { Module: 'a', Scope: 's', Src: 't', Value: 'v', Kind: 'literal', Source: 'packaged' },
    { Module: 'a', Scope: 's', Src: 's', Value: 'v', Kind: 'model', Source: 'packaged' },
    { Module: 'a', Scope: 's', Src: 's', Value: 'w', Kind: 'literal', Source: 'packaged' },
    { Module: 'a', Scope: 's', Src: 's', Value: 'v', Kind: 'literal', Source: 'override' },
    // Identical keys → return 0 branch
    { Module: 'z', Scope: 'z', Src: 'z', Value: 'z', Kind: 'literal', Source: 'packaged' },
    { Module: 'z', Scope: 'z', Src: 'z', Value: 'z', Kind: 'literal', Source: 'packaged' },
  ];
  const restore = installSearch(TtCovTerm, rows);
  const originalChoysum = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { db: { dialectName: 'sqlite', execute: async () => undefined } };
  try {
    const out = await TtCovTerm.GetTranslations({ lang: 'en_US', module_names: ['a', 'b', 'z'] });
    expect(out.hash).toHaveLength(16);
    expect(out.terms_by_module!.a.s.s).toBeDefined();
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('parseModuleNames ignores non-array module_names', async () => {
  __resetTranslationTermUniqueIndexTablesForTest();
  const restore = installSearch(TtCovTerm, [
    { Module: 'auth', Scope: 'ui', Src: 'Hi', Value: '你好', Kind: 'literal', Source: 'packaged' },
  ]);
  const originalChoysum = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { db: { dialectName: 'sqlite', execute: async () => undefined } };
  try {
    const out = await TtCovTerm.GetTranslations({ lang: 'zh_CN', module_names: 'auth' as any });
    expect(out.terms_by_module!).toEqual({});
  } finally {
    (globalThis as any).$choysum = originalChoysum;
    restore();
    __resetTranslationTermUniqueIndexTablesForTest();
  }
});

test('TranslationTerm FieldsGet returns help for editable and identity fields', async () => {
  const meta = await (TtCovTerm as any).FieldsGet(
    ['Lang', 'Scope', 'Value', 'Kind', 'Source', 'Module', 'Src', 'Comments'],
    ['help', 'helpText', 'string'],
  );
  expect(String(meta.Lang?.help || '')).toMatch(/zh_CN/);
  expect(String(meta.Scope?.help || '')).toMatch(/two terms/i);
  expect(String(meta.Value?.help || '')).toMatch(/PO import will not replace/i);
  expect(String(meta.Kind?.help || '')).toMatch(/literal/i);
  expect(String(meta.Source?.help || '')).toMatch(/override/i);
  expect(meta.Module?.help).toBeFalsy();
  expect(meta.Src?.help).toBeFalsy();
  expect(meta.Comments?.help).toBeFalsy();
  expect(meta.Value?.helpText?.src).toBeTruthy();
});

test('TranslationTerm DisplayName SqlCompute uses Src', () => {
  const meta = MetadataStorage.instance.getModelMetadata(TtCovTerm as any);
  expect(meta.sqlComputeHandlers?.get('DisplayName')?.method).toBe('sqlDisplayName');
  const row = Object.create(TtCovTerm.prototype) as any;
  Object.defineProperty(row, '$sql', { value: { field: (name: string) => name } });
  expect(row.sqlDisplayName()).toBe('Src');
});
