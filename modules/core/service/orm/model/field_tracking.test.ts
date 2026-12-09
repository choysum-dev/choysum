// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Field, Model } from '../decorator';
import { MetadataStorage } from '../metadata';
import { withContext } from '../../runtime/context';
import BaseModel from './model';
import {
  __setFieldTrackingActiveCompanyIdForTest,
  __setFieldTrackingAppendForTest,
  __setFieldTrackingDialForTest,
  isCreateAppendAfterCreate,
  isUnlinkAppendAfterDelete,
  recordFieldTrackingEvents,
  resolveTrackingCompanyField,
  serializeTrackedValue,
  withCreateAppendAfterCreate,
  withUnlinkAppendAfterDelete,
  __valuesEqualForTest,
} from './field_tracking';

function resetTrackingTestSeams(): void {
  __setFieldTrackingAppendForTest(undefined);
  __setFieldTrackingDialForTest(undefined);
  __setFieldTrackingActiveCompanyIdForTest(undefined);
}

test('recordFieldTrackingEvents appends field/create/unlink and skips untracked fields', async () => {
  resetTrackingTestSeams();
  @Model('TrackingProbe', { application: 'core', softDelete: false })
  class TrackingProbe extends BaseModel {
    @Field({ type: 'varchar', size: 64, tracking: true } as any)
    Name!: string;

    @Field({ type: 'varchar', size: 64 } as any)
    Note!: string;
  }

  const appended: any[] = [];
  __setFieldTrackingAppendForTest(async req => {
    appended.push(req);
    return req;
  });

  try {
    await recordFieldTrackingEvents({
      childCtor: TrackingProbe as any,
      operation: 'create',
      afterEntity: { Id: 'row1', Name: 'n1', Note: 'x' },
    });
    await recordFieldTrackingEvents({
      childCtor: TrackingProbe as any,
      operation: 'update',
      changedFields: ['Name', 'Note'],
      beforeEntity: { Id: 'row1', Name: 'n1', Note: 'x' },
      afterEntity: { Id: 'row1', Name: 'n2', Note: 'y' },
    });
    await recordFieldTrackingEvents({
      childCtor: TrackingProbe as any,
      operation: 'delete',
      beforeEntity: { Id: 'row1', Name: 'n2' },
    });

    expect(appended.map(r => r.Events[0].Type)).toEqual(['create', 'update', 'unlink']);
    expect(appended[0].TargetDisplayName).toBe('n1');
    // Update/delete omit write-entity hints (partial rows); dial resolves the label.
    expect(appended[1].TargetDisplayName == null || appended[1].TargetDisplayName === '').toBe(true);
    expect(appended[2].TargetDisplayName == null || appended[2].TargetDisplayName === '').toBe(true);
    expect(appended[1].Events[0].FieldName).toBe('Name');
    expect(appended[1].Events[0].OldValue).toEqual({ t: 'varchar', v: 'n1' });
    expect(appended[1].Events[0].NewValue).toEqual({ t: 'varchar', v: 'n2' });
    expect(appended.some(r => r.Events?.some((e: any) => e.FieldName === 'Note'))).toBe(false);
    expect(MetadataStorage.instance.getModelMetadata(TrackingProbe as any).fields.get('Name')?.tracking).toBe(true);
  } finally {
    resetTrackingTestSeams();
  }
});

test('recordFieldTrackingEvents no-ops when model has no tracking fields', async () => {
  resetTrackingTestSeams();
  @Model('NoTrackingProbe', { application: 'core', softDelete: false })
  class NoTrackingProbe extends BaseModel {
    @Field({ type: 'varchar', size: 32 } as any)
    Name!: string;
  }

  let dialed = false;
  __setFieldTrackingAppendForTest(async () => {
    dialed = true;
    return {};
  });
  try {
    await recordFieldTrackingEvents({
      childCtor: NoTrackingProbe as any,
      operation: 'create',
      afterEntity: { Id: 'x', Name: 'n' },
    });
    expect(dialed).toBe(false);
  } finally {
    resetTrackingTestSeams();
  }
});

test('recordFieldTrackingEvents fails closed when Append is unavailable for tracked models', async () => {
  resetTrackingTestSeams();
  @Model('TrackingMissingAudit', { application: 'core', softDelete: false })
  class TrackingMissingAudit extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  __setFieldTrackingAppendForTest(null);
  try {
    let err: unknown;
    try {
      await recordFieldTrackingEvents({
        childCtor: TrackingMissingAudit as any,
        operation: 'create',
        afterEntity: { Id: 'x', Name: 'n' },
      });
    } catch (e) {
      err = e;
    }
    expect(String((err as Error)?.message || '')).toMatch(/audit\.RecordEvent is not available/);
  } finally {
    resetTrackingTestSeams();
  }
});

test('recordFieldTrackingEvents uses local Append under install_mode when available', async () => {
  resetTrackingTestSeams();
  @Model('TrackingInstallHit', { application: 'core', softDelete: false })
  class TrackingInstallHit extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  const appended: any[] = [];
  __setFieldTrackingAppendForTest(async req => {
    appended.push(req);
    return req;
  });
  // Dial/gRPC must not be consulted under install_mode even if dialOverride is set.
  let dialed = false;
  __setFieldTrackingDialForTest(() => {
    dialed = true;
    return {
      AppendMany: async () => {
        throw new Error('dial AppendMany must not run under install_mode');
      },
    };
  });
  try {
    await withContext({ install_mode: true } as any, async () => {
      await recordFieldTrackingEvents({
        childCtor: TrackingInstallHit as any,
        operation: 'create',
        afterEntity: { Id: 'seed1', Name: 'n' },
      });
    });
    expect(appended).toHaveLength(1);
    expect(appended[0].Events[0].Type).toBe('create');
    expect(dialed).toBe(false);
  } finally {
    resetTrackingTestSeams();
  }
});

test('recordFieldTrackingEvents soft-skips under install_mode when local Append is unavailable', async () => {
  resetTrackingTestSeams();
  @Model('TrackingInstallMiss', { application: 'core', softDelete: false })
  class TrackingInstallMiss extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  __setFieldTrackingAppendForTest(null);
  try {
    await withContext({ install_mode: true } as any, async () => {
      await recordFieldTrackingEvents({
        childCtor: TrackingInstallMiss as any,
        operation: 'create',
        afterEntity: { Id: 'seed1', Name: 'n' },
      });
    });
  } finally {
    resetTrackingTestSeams();
  }
});

test('recordFieldTrackingEvents uses model companyField for CompanyId attribution', async () => {
  resetTrackingTestSeams();
  @Model('TrackingCompanyProbe', {
    application: 'core',
    softDelete: false,
    companyField: 'OwningCompanyId',
  })
  class TrackingCompanyProbe extends BaseModel {
    @Field({ type: 'char', size: 20 } as any)
    OwningCompanyId!: string;

    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  expect(resolveTrackingCompanyField(MetadataStorage.instance.getModelMetadata(TrackingCompanyProbe as any))).toBe(
    'OwningCompanyId'
  );
  expect(resolveTrackingCompanyField(undefined)).toBe('CompanyId');
  expect(resolveTrackingCompanyField({ companyField: '  ' })).toBe('CompanyId');

  const appended: any[] = [];
  __setFieldTrackingAppendForTest(async req => {
    appended.push(req);
    return req;
  });
  try {
    await recordFieldTrackingEvents({
      childCtor: TrackingCompanyProbe as any,
      operation: 'create',
      afterEntity: { Id: 'row1', Name: 'n1', OwningCompanyId: 'co_custom' },
    });
    expect(appended[0].CompanyId).toBe('co_custom');
  } finally {
    resetTrackingTestSeams();
  }
});

test('serializeTrackedValue covers primitives, dates, JSON undefined, and stringify failures', () => {
  expect(serializeTrackedValue(undefined)).toEqual({ t: 'unknown', v: null });
  expect(serializeTrackedValue(null)).toEqual({ t: 'unknown', v: null });
  expect(serializeTrackedValue(new Date('2024-01-02T03:04:05.000Z'))).toEqual({
    t: 'unknown',
    v: '2024-01-02T03:04:05.000Z',
  });
  expect(serializeTrackedValue('s')).toEqual({ t: 'unknown', v: 's' });
  expect(serializeTrackedValue(12)).toEqual({ t: 'unknown', v: 12 });
  expect(serializeTrackedValue(true)).toEqual({ t: 'unknown', v: true });
  expect(serializeTrackedValue(1n)).toEqual({ t: 'unknown', v: '1' });
  expect(serializeTrackedValue({ toJSON: () => undefined })).toEqual({ t: 'unknown', v: null });
  expect(serializeTrackedValue('co1', 'ManyToOneId')).toEqual({ t: 'ManyToOneId', v: { id: 'co1' } });
  const circular: any = {};
  circular.self = circular;
  expect(() => serializeTrackedValue(circular)).toThrow(/failed to serialize/);

  expect(__valuesEqualForTest('x', 'x')).toBe(true);
  expect(__valuesEqualForTest(null, undefined)).toBe(true);
  expect(__valuesEqualForTest(undefined, null)).toBe(true);
  expect(__valuesEqualForTest(new Date('2024-01-01T00:00:00.000Z'), new Date('2024-01-01T00:00:00.000Z'))).toBe(true);
  expect(__valuesEqualForTest(new Date('2024-01-01T00:00:00.000Z'), new Date('2024-01-02T00:00:00.000Z'))).toBe(false);
  expect(__valuesEqualForTest({ a: 1 }, { a: 1 })).toBe(true);
  expect(__valuesEqualForTest('a', 'b')).toBe(false);
  expect(__valuesEqualForTest(new Date('2024-01-01T00:00:00.000Z'), 'nope')).toBe(false);
});

test('recordFieldTrackingEvents covers early exits, equal updates, relation skip, and company fallback', async () => {
  resetTrackingTestSeams();
  @Model('TrackingCoverageProbe', { application: 'core', softDelete: false })
  class TrackingCoverageProbe extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;

    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Stamp!: string;
  }

  const meta = MetadataStorage.instance.getModelMetadata(TrackingCoverageProbe as any);
  // Force a relation-like tracked field so isTrackableScalar rejects it at runtime.
  meta.fields.set('Children', { name: 'Children', type: 'OneToMany', tracking: true } as any);
  meta.fields.set('Tags', { name: 'Tags', type: 'ManyToMany', tracking: true } as any);
  meta.fields.set('Props', { name: 'Props', type: 'properties', tracking: true } as any);

  const appended: any[] = [];
  __setFieldTrackingAppendForTest(async req => {
    appended.push(req);
    return req;
  });

  try {
    await recordFieldTrackingEvents({ childCtor: null as any, operation: 'create', afterEntity: { Id: 'x' } });
    await recordFieldTrackingEvents({
      childCtor: TrackingCoverageProbe as any,
      operation: 'create',
      afterEntity: { Name: 'n' },
    });
    await recordFieldTrackingEvents({
      childCtor: TrackingCoverageProbe as any,
      operation: 'update',
      beforeEntity: { Id: 'row1', Name: 'same' },
      afterEntity: { Id: 'row1', Name: 'same' },
    });
    const t0 = new Date('2024-01-01T00:00:00.000Z');
    const t1 = new Date('2024-01-01T00:00:00.000Z');
    await recordFieldTrackingEvents({
      childCtor: TrackingCoverageProbe as any,
      operation: 'update',
      changedFields: ['Stamp', 'Children', 'Tags', 'Props', 'Missing', 'Name'],
      beforeEntity: { Id: 'row1', Stamp: t0, Children: 'a', Tags: 'a', Props: 'a', Name: null },
      afterEntity: { Id: 'row1', Stamp: t1, Children: 'b', Tags: 'b', Props: 'b', Name: undefined },
    });
    expect(appended.length).toBe(0);

    // tracking:true with empty type still goes through isTrackableScalar type fallback.
    meta.fields.set('NoType', { name: 'NoType', type: '', tracking: true } as any);
    await recordFieldTrackingEvents({
      childCtor: TrackingCoverageProbe as any,
      operation: 'update',
      changedFields: ['NoType'],
      beforeEntity: { Id: 'row1', NoType: 'a' },
      afterEntity: { Id: 'row1', NoType: 'b' },
    });
    expect(appended.length).toBe(1);
    appended.length = 0;

    __setFieldTrackingActiveCompanyIdForTest(() => 'co_active');
    await recordFieldTrackingEvents({
      childCtor: TrackingCoverageProbe as any,
      operation: 'create',
      afterEntity: { Id: 'row2', Name: 'n', CompanyId: '   ' },
    });
    expect(appended[0].CompanyId).toBe('co_active');

    appended.length = 0;
    __setFieldTrackingActiveCompanyIdForTest(() => '');
    await recordFieldTrackingEvents({
      childCtor: TrackingCoverageProbe as any,
      operation: 'create',
      afterEntity: { Id: 'row2b', Name: 'n' },
    });
    expect(appended[0].CompanyId).toBeNull();

    appended.length = 0;
    __setFieldTrackingActiveCompanyIdForTest(() => {
      throw new Error('no company context');
    });
    await recordFieldTrackingEvents({
      childCtor: TrackingCoverageProbe as any,
      operation: 'delete',
      beforeEntity: { Id: 'row3', Name: 'n' },
    });
    expect(appended[0].CompanyId).toBeNull();
  } finally {
    resetTrackingTestSeams();
  }
});

test('recordFieldTrackingEvents skips audit.RecordEvent recursion and empty-field models', async () => {
  resetTrackingTestSeams();
  @Model('TrackingAuditSelfProbe', { application: 'core', softDelete: false })
  class TrackingAuditSelfProbe extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  const selfMeta = MetadataStorage.instance.getModelMetadata(TrackingAuditSelfProbe as any);
  // Force the recursion guard name without depending on decorator name inference.
  (selfMeta as any).fullModelName = 'audit.RecordEvent';
  (selfMeta as any).application = 'audit';
  (selfMeta as any).modelName = 'RecordEvent';

  let dialed = false;
  __setFieldTrackingAppendForTest(async () => {
    dialed = true;
    return {};
  });
  try {
    await recordFieldTrackingEvents({
      childCtor: TrackingAuditSelfProbe as any,
      operation: 'create',
      afterEntity: { Id: 'x', Name: 'n' },
    });
    expect(dialed).toBe(false);

    @Model('EmptyFieldsProbe', { application: 'core', softDelete: false })
    class EmptyFieldsProbe extends BaseModel {}
    const emptyMeta = MetadataStorage.instance.getModelMetadata(EmptyFieldsProbe as any);
    (emptyMeta as any).fields = new Map();
    dialed = false;
    await recordFieldTrackingEvents({
      childCtor: EmptyFieldsProbe as any,
      operation: 'create',
      afterEntity: { Id: 'x' },
    });
    expect(dialed).toBe(false);

    // fullModelName empty → early return
    const Anon = class extends BaseModel {};
    const anonMeta = MetadataStorage.instance.getModelMetadata(Anon as any);
    if (anonMeta) {
      (anonMeta as any).fullModelName = '';
      (anonMeta as any).application = '';
      (anonMeta as any).modelName = '';
    }
    Object.defineProperty(Anon, 'name', { value: '' });
    dialed = false;
    await recordFieldTrackingEvents({
      childCtor: Anon as any,
      operation: 'create',
      afterEntity: { Id: 'x' },
    });
    expect(dialed).toBe(false);
  } finally {
    resetTrackingTestSeams();
  }
});

test('resolveAppend uses dial override, missing Append, and dial errors', async () => {
  resetTrackingTestSeams();
  @Model('TrackingDialProbe', { application: 'core', softDelete: false })
  class TrackingDialProbe extends BaseModel {
    @Field({ type: 'varchar', size: 32, tracking: true } as any)
    Name!: string;
  }

  const appended: any[] = [];
  try {
    __setFieldTrackingAppendForTest(undefined);
    __setFieldTrackingDialForTest((() => ({
      AppendMany: async (req: any) => {
        appended.push(req);
        return req;
      },
    })) as any);
    await recordFieldTrackingEvents({
      childCtor: TrackingDialProbe as any,
      operation: 'create',
      afterEntity: { Id: 'dial1', Name: 'n' },
    });
    expect(appended.length).toBe(1);

    __setFieldTrackingDialForTest((() => ({})) as any);
    let missingErr: unknown;
    try {
      await recordFieldTrackingEvents({
        childCtor: TrackingDialProbe as any,
        operation: 'create',
        afterEntity: { Id: 'dial2', Name: 'n' },
      });
    } catch (e) {
      missingErr = e;
    }
    expect(String((missingErr as Error)?.message || '')).toMatch(/not available/);

    __setFieldTrackingDialForTest(() => {
      throw new Error('dial boom');
    });
    let dialErr: unknown;
    try {
      await recordFieldTrackingEvents({
        childCtor: TrackingDialProbe as any,
        operation: 'create',
        afterEntity: { Id: 'dial3', Name: 'n' },
      });
    } catch (e) {
      dialErr = e;
    }
    expect(String((dialErr as Error)?.message || '')).toMatch(/not available/);

    // Dial returns undefined — fail-closed regardless of installed modules.
    __setFieldTrackingAppendForTest(undefined);
    __setFieldTrackingDialForTest(() => undefined as any);
    let missingSvcErr: unknown;
    try {
      await recordFieldTrackingEvents({
        childCtor: TrackingDialProbe as any,
        operation: 'create',
        afterEntity: { Id: 'dial4', Name: 'n' },
      });
    } catch (e) {
      missingSvcErr = e;
    }
    expect(String((missingSvcErr as Error)?.message || '')).toMatch(/not available/);

    // Clear dial override so resolveAppend uses the live `dial` fallback branch.
    __setFieldTrackingDialForTest(undefined);
    let liveDialErr: unknown;
    try {
      await recordFieldTrackingEvents({
        childCtor: TrackingDialProbe as any,
        operation: 'create',
        afterEntity: { Id: 'dial5', Name: 'n' },
      });
    } catch (e) {
      liveDialErr = e;
    }
    expect(String((liveDialErr as Error)?.message || '')).toMatch(/not available/);
  } finally {
    resetTrackingTestSeams();
  }
});

test('withUnlinkAppendAfterDelete toggles isUnlinkAppendAfterDelete and clears on throw', async () => {
  expect(isUnlinkAppendAfterDelete()).toBe(false);
  let seen = false;
  await withUnlinkAppendAfterDelete(async () => {
    expect(isUnlinkAppendAfterDelete()).toBe(true);
    seen = true;
  });
  expect(seen).toBe(true);
  expect(isUnlinkAppendAfterDelete()).toBe(false);

  let throwErr: unknown;
  try {
    await withUnlinkAppendAfterDelete(async () => {
      expect(isUnlinkAppendAfterDelete()).toBe(true);
      throw new Error('unlink-depth-boom');
    });
  } catch (e) {
    throwErr = e;
  }
  expect(String((throwErr as Error)?.message || '')).toMatch(/unlink-depth-boom/);
  expect(isUnlinkAppendAfterDelete()).toBe(false);

  // Nested depth: outer remains armed while inner completes.
  await withUnlinkAppendAfterDelete(async () => {
    await withUnlinkAppendAfterDelete(async () => {
      expect(isUnlinkAppendAfterDelete()).toBe(true);
    });
    expect(isUnlinkAppendAfterDelete()).toBe(true);
  });
  expect(isUnlinkAppendAfterDelete()).toBe(false);

  // No request carrier → globalThis depth path (dual-bundle / bare isolate).
  const root: any = (globalThis as any).$choysum ?? {};
  const jsCtx = root.request?.context;
  const prevReq = jsCtx?.req;
  try {
    if (jsCtx) delete jsCtx.req;
    expect(isUnlinkAppendAfterDelete()).toBe(false);
    await withUnlinkAppendAfterDelete(async () => {
      expect(isUnlinkAppendAfterDelete()).toBe(true);
    });
    expect(isUnlinkAppendAfterDelete()).toBe(false);
  } finally {
    if (jsCtx && prevReq !== undefined) jsCtx.req = prevReq;
    else if (jsCtx && prevReq === undefined) {
      // leave deleted
    }
  }
});

test('withCreateAppendAfterCreate toggles isCreateAppendAfterCreate and clears on throw', async () => {
  expect(isCreateAppendAfterCreate()).toBe(false);
  let seen = false;
  await withCreateAppendAfterCreate(async () => {
    expect(isCreateAppendAfterCreate()).toBe(true);
    seen = true;
  });
  expect(seen).toBe(true);
  expect(isCreateAppendAfterCreate()).toBe(false);

  let throwErr: unknown;
  try {
    await withCreateAppendAfterCreate(async () => {
      expect(isCreateAppendAfterCreate()).toBe(true);
      throw new Error('create-depth-boom');
    });
  } catch (e) {
    throwErr = e;
  }
  expect(String((throwErr as Error)?.message || '')).toMatch(/create-depth-boom/);
  expect(isCreateAppendAfterCreate()).toBe(false);
});

test('recordFieldTrackingEvents uses decorator fullModelName not minified class name', async () => {
  @Model('TrackFullName', { application: 'sandbox', tableName: 'test_track_full_name' })
  class Ve extends BaseModel {
    @Field({ type: 'varchar', size: 64, tracking: true })
    Name!: string;
  }
  try {
    let model = '';
    __setFieldTrackingAppendForTest(async req => {
      model = String(req?.Model || '');
      return [];
    });
    await recordFieldTrackingEvents({
      childCtor: Ve as any,
      operation: 'create',
      afterEntity: { Id: 'r1', Name: 'n' },
    });
    expect(model).toBe('sandbox.TrackFullName');
  } finally {
    resetTrackingTestSeams();
  }
});

test('recordFieldTrackingEvents create arms isCreateAppendAfterCreate for AppendMany', async () => {
  @Model('TrackCreateFlag', { application: 'test', tableName: 'test_track_create_flag' })
  class TrackCreateFlag extends BaseModel {
    @Field({ type: 'varchar', size: 64, tracking: true })
    Name!: string;
  }
  try {
    let armed = false;
    __setFieldTrackingAppendForTest(async () => {
      armed = isCreateAppendAfterCreate();
      return [];
    });
    await recordFieldTrackingEvents({
      childCtor: TrackCreateFlag as any,
      operation: 'create',
      afterEntity: { Id: 'r1', Name: 'n' },
    });
    expect(armed).toBe(true);
    expect(isCreateAppendAfterCreate()).toBe(false);
  } finally {
    resetTrackingTestSeams();
  }
});
