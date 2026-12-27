// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import RecordEvent, { assertRecordEventType, __setRecordEventCorrelationReqReaderForTest } from '../models/record_event';
import { MetadataStorage } from '@/core/service/api/metadata';
import { withUnlinkAppendAfterDelete } from '@/core/service/orm/model/field_tracking';
import { AuditErrCode, isAuditError } from '../error';
import { __setRecordEventTargetAuthForTest, __setRecordEventTargetDialForTest } from '../target_record';
import {
  TOPIC_AUDIT_RECORD_EVENT_APPENDED,
  AUDIT_RECORD_EVENT_TIP_SOURCE,
  __setAuditPublishTipForTest,
} from '../tips';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const TEST_USER_ID = 'usr_audit_test';
const TEST_COMPANY_ID = 'co_main____________';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const token = typeof xid === 'string' && xid.trim() ? xid.trim() : `${Date.now()}${Math.random()}`;
  return `${prefix}_${token}`.slice(0, 20);
}

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  if (!jsCtx.identity) jsCtx.identity = {};
  (globalThis as any).$choysum = root;
  return jsCtx;
}

function resetRequestContext(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {
    activeCompanyId: TEST_COMPANY_ID,
    enabledCompanyIds: [TEST_COMPANY_ID],
  };
  jsCtx.req = {
    depth: 0,
    companyMode: 'skip',
    fieldRuleMode: 'skip',
    recordRuleMode: 'allowlist',
    recordRuleAllow: [
      'audit.RecordEvent:read',
      'audit.RecordEvent:write',
      'audit.RecordEvent:create',
      'audit.RecordEvent:delete',
      'RecordEvent:read',
      'RecordEvent:write',
      'RecordEvent:create',
      'RecordEvent:delete',
    ],
  };
  jsCtx.identity = { userId: TEST_USER_ID };
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

async function withAuditScope<T>(fn: () => Promise<T>): Promise<T> {
  resetRequestContext();
  __setRecordEventTargetAuthForTest(async () => undefined);
  __setRecordEventTargetDialForTest(undefined);
  __setAuditPublishTipForTest(undefined);
  try {
    return await fn();
  } finally {
    __setRecordEventTargetAuthForTest(undefined);
    __setRecordEventTargetDialForTest(undefined);
    __setRecordEventCorrelationReqReaderForTest(undefined);
    __setAuditPublishTipForTest(undefined);
  }
}

async function expectInvalidType(fn: () => Promise<unknown>): Promise<void> {
  let err: unknown;
  try {
    await fn();
  } catch (e) {
    err = e;
  }
  expect(isAuditError(err)).toBe(true);
  expect((err as any).code).toBe(AuditErrCode.INVALID_TYPE);
}

async function expectInvalidArgument(fn: () => Promise<unknown>, message: RegExp): Promise<void> {
  let err: unknown;
  try {
    await fn();
  } catch (e) {
    err = e;
  }
  expect(isAuditError(err)).toBe(true);
  expect((err as any).code).toBe(AuditErrCode.INVALID_ARGUMENT);
  expect(String((err as Error)?.message || '')).toMatch(message);
}

test('audit.RecordEvent: assertRecordEventType accepts closed set and pairing', () => {
  expect(assertRecordEventType({ Type: 'create' })).toBe('create');
  expect(assertRecordEventType({ Type: 'update', FieldName: 'Name' })).toBe('update');
  expect(assertRecordEventType({ Type: 'unlink' })).toBe('unlink');
  expect(assertRecordEventType({ Type: 'action', Action: 'confirm' })).toBe('action');
  expect(() => assertRecordEventType({ Type: 'field' })).toThrow(/create\|update\|unlink\|action/);
  expect(() => assertRecordEventType({ Type: '' })).toThrow(/required/);
  expect(() => assertRecordEventType({ Type: 'update' })).toThrow(/FieldName is required/);
  expect(() => assertRecordEventType({ Type: 'action' })).toThrow(/Action is required/);
  expect(() => assertRecordEventType({ Type: 'create', FieldName: 'Name' })).toThrow(/must be empty/);
  expect(() => assertRecordEventType({ Type: 'action', Action: 'x'.repeat(65) })).toThrow(/64 characters/);
});

test('audit.RecordEvent: DisplayName is a virtual compute that resolves the target label', async () => {
  const meta = MetadataStorage.instance.getModelMetadata(RecordEvent as any) as any;
  const dn = meta.fields?.get?.('DisplayName');
  expect(dn?.column).toBeUndefined();
  expect(meta.sqlComputeHandlers?.has('DisplayName')).toBe(false);
  expect(meta.computeHandlers?.get('DisplayName')).toMatchObject({
    field: 'DisplayName',
    store: false,
    deps: ['Model', 'ResId'],
  });


  await withAuditScope(async () => {
    const model = 'partner.Partner';
    // Distinct prefix from other tests: uid() truncates to 20 chars and can collide.
    const resId = uid('dn');
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [{ Id: resId, DisplayName: 'Acme Partner' }],
        }) as any
    );
    const labeled = await RecordEvent.Append(
      { Model: model, ResId: resId, Type: 'create' },
      ['Id', 'DisplayName', 'ResId'] as any
    );
    expect(String((labeled as any).DisplayName)).toBe('Acme Partner');

    // Create-after-create path: dial Search may miss; TargetDisplayName must stamp through.
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => {
            throw new Error('dial Search unavailable during create-after-create');
          },
        }) as any
    );
    const hinted = await RecordEvent.Append(
      {
        Model: model,
        ResId: resId,
        Type: 'create',
        TargetDisplayName: '示例记录 08',
      },
      ['Id', 'DisplayName', 'ResId'] as any
    );
    expect(String((hinted as any).DisplayName)).toBe('示例记录 08');

    // Sandbox-like: DisplayName SqlCompute falls back to Id; Title holds the human label.
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [
            {
              Id: resId,
              DisplayName: resId,
              Title: { zh_CN: 'O2M 虚拟化手测', en_US: 'O2M Virtualize Hand Test' },
            },
          ],
        }) as any
    );
    const fromTitle = await RecordEvent.Append(
      { Model: model, ResId: resId, Type: 'update', FieldName: 'Title' },
      ['Id', 'DisplayName', 'ResId'] as any
    );
    expect(String((fromTitle as any).DisplayName)).toBe('O2M 虚拟化手测');

    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [],
        }) as any
    );
    const missing = await RecordEvent.Append(
      { Model: model, ResId: resId, Type: 'update', FieldName: 'Name' },
      ['Id', 'DisplayName', 'ResId'] as any
    );
    expect(String((missing as any).DisplayName)).toBe(resId);
  });
});

test('audit.RecordEvent: Append create/update and SearchByRecord ordered by CreatedAt', async () => {
  await withAuditScope(async () => {
    const model = 'partner.Partner';
    const resId = uid('res');

    await RecordEvent.Append({
      Model: model,
      ResId: resId,
      Type: 'create',
    });
    await RecordEvent.Append({
      Model: model,
      ResId: resId,
      FieldName: 'Name',
      Type: 'update',
      OldValue: { t: 'varchar', v: 'a' },
      NewValue: { t: 'varchar', v: 'b' },
    });

    await expectInvalidType(() =>
      RecordEvent.Append({
        Model: model,
        ResId: resId,
        Type: 'login',
      })
    );

    const rows = await RecordEvent.SearchByRecord(model, resId, [
      'Id',
      'Type',
      'FieldName',
      'OldValue',
      'NewValue',
      'CreatedAt',
      'ActorId',
      'ChangeSetId',
    ] as any);

    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(String(rows[0].Type)).toBe('create');
    expect(String(rows[1].Type)).toBe('update');
    expect(String(rows[1].FieldName)).toBe('Name');
    expect((rows[1] as any).OldValue).toEqual({ t: 'varchar', v: 'a' });
    expect((rows[1] as any).NewValue).toEqual({ t: 'varchar', v: 'b' });
    expect(String(rows[0].ActorId)).toBe(TEST_USER_ID);
    expect(String((rows[0] as any).ChangeSetId || '')).toBeTruthy();
  });
});

test('audit.RecordEvent: Append/SearchByRecord validate inputs and correlation metadata', async () => {
  await withAuditScope(async () => {
    let nullErr: unknown;
    try {
      await RecordEvent.Append(null as any);
    } catch (e) {
      nullErr = e;
    }
    expect(isAuditError(nullErr)).toBe(true);
    expect((nullErr as any).code).toBe(AuditErrCode.INVALID_ARGUMENT);

    let missingErr: unknown;
    try {
      await RecordEvent.Append({ Model: '', ResId: '', Type: 'update', FieldName: 'Name' } as any);
    } catch (e) {
      missingErr = e;
    }
    expect((missingErr as any).code).toBe(AuditErrCode.INVALID_ARGUMENT);

    let searchErr: unknown;
    try {
      await RecordEvent.SearchByRecord('', '');
    } catch (e) {
      searchErr = e;
    }
    expect((searchErr as any).code).toBe(AuditErrCode.INVALID_ARGUMENT);

    __setRecordEventTargetAuthForTest(null);
    let deniedErr: unknown;
    try {
      await RecordEvent.SearchByRecord('base.UoM', uid('uom'), ['Id']);
    } catch (e) {
      deniedErr = e;
    }
    expect((deniedErr as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
    __setRecordEventTargetAuthForTest(async () => undefined);

    let spoofErr: unknown;
    try {
      await RecordEvent.Append({
        Model: 'base.UoM',
        ResId: uid('uom'),
        Type: 'create',
        ActorId: 'usr_forged',
      } as any);
    } catch (e) {
      spoofErr = e;
    }
    expect((spoofErr as any).code).toBe(AuditErrCode.INVALID_ARGUMENT);

    const jsCtx = ensureRequestContext();
    jsCtx.req.requestId = 'req_from_camel';
    jsCtx.req.traceId = 'tr_from_camel';
    const withCamel = await RecordEvent.Append({
      Model: 'base.UoM',
      ResId: uid('uom'),
      Type: 'action',
      Action: 'ok',
      FieldName: '',
    } as any, ['Id', 'FieldName', 'Action', 'CompanyId', 'RequestId', 'TraceId', 'Type'] as any);
    expect((withCamel as any).FieldName).toBeNull();
    expect(String((withCamel as any).Action)).toBe('ok');
    expect(String((withCamel as any).CompanyId)).toBe(TEST_COMPANY_ID);
    expect(String((withCamel as any).RequestId)).toBe('req_from_camel');
    expect(String((withCamel as any).TraceId)).toBe('tr_from_camel');
    expect(String((withCamel as any).Type)).toBe('action');

    jsCtx.req = {
      ...jsCtx.req,
      requestId: undefined,
      traceId: undefined,
      RequestId: 'REQ_PASCAL',
      TraceId: 'TR_PASCAL',
    };
    const withPascal = await RecordEvent.Append({
      Model: 'base.UoM',
      ResId: uid('uom'),
      Type: 'action',
      Action: 'pascal',
    } as any, ['RequestId', 'TraceId'] as any);
    expect(String((withPascal as any).RequestId)).toBe('REQ_PASCAL');
    expect(String((withPascal as any).TraceId)).toBe('TR_PASCAL');

    let publicUnlinkErr: unknown;
    try {
      await RecordEvent.AppendMany({
        Model: 'base.UoM',
        ResId: uid('uom'),
        Events: [{ Type: 'unlink' }],
      });
    } catch (e) {
      publicUnlinkErr = e;
    }
    expect((publicUnlinkErr as any).code).toBe(AuditErrCode.INVALID_ARGUMENT);
    expect(String((publicUnlinkErr as Error)?.message || '')).toMatch(/delete tracking/);

    let mixedUnlinkErr: unknown;
    try {
      await RecordEvent.AppendMany({
        Model: 'base.UoM',
        ResId: uid('uom'),
        Events: [{ Type: 'update', FieldName: 'Name', OldValue: { t: 'varchar', v: 'a' }, NewValue: { t: 'varchar', v: 'b' } }, { Type: 'unlink' }],
      });
    } catch (e) {
      mixedUnlinkErr = e;
    }
    expect((mixedUnlinkErr as any).code).toBe(AuditErrCode.INVALID_ARGUMENT);
    expect(String((mixedUnlinkErr as Error)?.message || '')).toMatch(/delete tracking/);

    const trackedUnlink = await withUnlinkAppendAfterDelete(() =>
      RecordEvent.AppendMany(
        {
          Model: 'base.UoM',
          ResId: uid('uom'),
          Events: [{ Type: 'unlink' }],
        },
        ['Id', 'Type'] as any
      )
    );
    expect(trackedUnlink).toHaveLength(1);
    expect(String((trackedUnlink[0] as any).Type)).toBe('unlink');

    const withCompany = await RecordEvent.Append({
      Model: 'base.UoM',
      ResId: uid('uom'),
      Type: 'create',
      CompanyId: TEST_COMPANY_ID,
    } as any, ['CompanyId', 'CreatedAt'] as any);
    expect(String((withCompany as any).CompanyId)).toBe(TEST_COMPANY_ID);
    expect((withCompany as any).CreatedAt).toBeTruthy();

    resetRequestContext();
    ensureRequestContext().identity = {};
    const noActor = await RecordEvent.Append({
      Model: 'base.UoM',
      ResId: uid('uom'),
      Type: 'create',
    } as any, ['ActorId'] as any);
    expect((noActor as any).ActorId == null || (noActor as any).ActorId === '').toBe(true);

    resetRequestContext();
    let missingTypeErr: unknown;
    try {
      await RecordEvent.Append({
        Model: 'base.UoM',
        ResId: uid('uom'),
      } as any);
    } catch (e) {
      missingTypeErr = e;
    }
    expect((missingTypeErr as any).code).toBe(AuditErrCode.INVALID_TYPE);

    resetRequestContext();
    __setRecordEventCorrelationReqReaderForTest(() => null);
    try {
      const row = await RecordEvent.Append({
        Model: 'base.UoM',
        ResId: uid('uom'),
        Type: 'create',
      } as any, ['RequestId', 'TraceId'] as any);
      expect((row as any).RequestId == null || (row as any).RequestId === '').toBe(true);
      expect((row as any).TraceId == null || (row as any).TraceId === '').toBe(true);
    } finally {
      __setRecordEventCorrelationReqReaderForTest(undefined);
    }
  });
});

test('audit.RecordEvent: AppendMany shares ChangeSetId and publishes one tip', async () => {
  await withAuditScope(async () => {
    const published: any[] = [];
    __setAuditPublishTipForTest(event => {
      published.push(event);
    });
    const resId = uid('uom');
    const rows = await RecordEvent.AppendMany({
      Model: 'base.UoM',
      ResId: resId,
      Events: [
        { Type: 'update', FieldName: 'Name', OldValue: { t: 'varchar', v: 'a' }, NewValue: { t: 'varchar', v: 'b' } },
        { Type: 'update', FieldName: 'Code', OldValue: { t: 'varchar', v: '1' }, NewValue: { t: 'varchar', v: '2' } },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(String((rows[0] as any).ChangeSetId)).toBe(String((rows[1] as any).ChangeSetId));
    expect(published).toHaveLength(1);
    expect(published[0].topic).toBe(TOPIC_AUDIT_RECORD_EVENT_APPENDED);
    expect(published[0].payload.changeSetId).toBe(String((rows[0] as any).ChangeSetId));
    expect(published[0].payload.recordEventId).toBe((rows[0] as any).Id);
    const tipAt = published[0].at;
    const rowAt = new Date((rows[0] as any).CreatedAt).getTime();
    expect(typeof tipAt).toBe('number');
    expect(Number.isFinite(tipAt)).toBe(true);
    expect(tipAt).toBe(rowAt);
  });
});

test('audit.RecordEvent: Append stamps ActorId and Create/CreateMany/Copy are rejected', async () => {
  await withAuditScope(async () => {
    const created = await RecordEvent.Append({
      Model: 'base.UoM',
      ResId: uid('uom'),
      Type: '  update  ',
      FieldName: 'Name',
      OldValue: { t: 'varchar', v: 'a' },
      NewValue: { t: 'varchar', v: 'b' },
    } as any, ['Id', 'Type', 'ActorId'] as any);

    expect(String((created as any).Type)).toBe('update');
    expect(String((created as any).ActorId)).toBe(TEST_USER_ID);

    const many = await RecordEvent.AppendMany({
      Model: 'base.UoM',
      ResId: uid('uom'),
      Events: [{ Type: ' create ' }],
    } as any, ['Id', 'Type', 'ActorId'] as any);
    expect(many.length).toBe(1);
    expect(String((many[0] as any).Type)).toBe('create');
    expect(String((many[0] as any).ActorId)).toBe(TEST_USER_ID);

    async function expectAppendOnly(fn: () => Promise<unknown>): Promise<void> {
      let err: unknown;
      try {
        await fn();
      } catch (e) {
        err = e;
      }
      expect(isAuditError(err)).toBe(true);
      expect((err as any).code).toBe(AuditErrCode.APPEND_ONLY);
    }

    await expectAppendOnly(() =>
      RecordEvent.Create({
        Model: 'base.UoM',
        ResId: uid('uom'),
        Type: 'create',
      } as any)
    );
    await expectAppendOnly(() =>
      RecordEvent.CreateMany([
        {
          Model: 'base.UoM',
          ResId: uid('uom'),
          Type: 'create',
        },
      ] as any)
    );
    await expectAppendOnly(() => RecordEvent.Copy(String((created as any).Id)));
    const browsed = await RecordEvent.Browse(String((created as any).Id), ['Id'] as any);
    await expectAppendOnly(() => (browsed as any).copy());
  });
});

test('audit.RecordEvent: Update/Delete are rejected (append-only)', async () => {
  await withAuditScope(async () => {
    const created = await RecordEvent.Append({
      Model: 'base.UoM',
      ResId: uid('uom'),
      Type: 'update',
      FieldName: 'Name',
      OldValue: { t: 'varchar', v: 'x' },
      NewValue: { t: 'varchar', v: 'y' },
    });

    async function expectAppendOnly(fn: () => Promise<unknown>): Promise<void> {
      let err: unknown;
      try {
        await fn();
      } catch (e) {
        err = e;
      }
      expect(isAuditError(err)).toBe(true);
      expect((err as any).code).toBe(AuditErrCode.APPEND_ONLY);
    }

    await expectAppendOnly(() => RecordEvent.Update(['Id', '=', created.Id] as any, { FieldName: 'z' } as any));
    await expectAppendOnly(() => RecordEvent.UpdateById(created.Id, { FieldName: 'z' } as any));
    await expectAppendOnly(() => RecordEvent.Delete(['Id', '=', created.Id] as any));
    await expectAppendOnly(() => RecordEvent.DeleteById(created.Id));
  });
});

test('audit.RecordEvent: Append publishes tip even with restricted return fields', async () => {
  await withAuditScope(async () => {
    const published: any[] = [];
    __setAuditPublishTipForTest(event => {
      published.push(event);
    });

    const resId = uid('uom');
    const created = await RecordEvent.Append(
      {
        Model: 'base.UoM',
        ResId: resId,
        Type: 'update',
        FieldName: 'Name',
        OldValue: { t: 'varchar', v: 'a' },
        NewValue: { t: 'varchar', v: 'b' },
      },
      ['Type'] as any
    );
    expect(String((created as any).Type)).toBe('update');
    expect((created as any).Id).toBeUndefined();
    expect(published).toHaveLength(1);
    expect(published[0].source).toBe(AUDIT_RECORD_EVENT_TIP_SOURCE);
    expect(published[0].payload.model).toBe('base.UoM');
    expect(published[0].payload.resId).toBe(resId);
    expect(String(published[0].payload.recordEventId || '')).toBeTruthy();
    expect(typeof published[0].at).toBe('number');
    expect(Number.isFinite(published[0].at)).toBe(true);
  });
});

test('audit.RecordEvent: companyField is CompanyId', () => {
  const meta = MetadataStorage.instance.getModelMetadata(RecordEvent as any);
  expect(meta?.companyField).toBe('CompanyId');
});

test('audit.RecordEvent: Type pairing constraint deps cover Type FieldName Action', () => {
  const meta = MetadataStorage.instance.getModelMetadata(RecordEvent as any) as any;
  const handlers = meta?.constraintHandlers as Array<{ fields?: string[] }> | undefined;
  const pairing = (handlers || []).find(handler =>
    Array.isArray(handler.fields) &&
    handler.fields.includes('Type') &&
    handler.fields.includes('FieldName') &&
    handler.fields.includes('Action')
  );
  expect(pairing).toBeTruthy();
});

test('audit.RecordEvent: AppendMany rejects invalid pairing and Append covers empty create paths', async () => {
  await withAuditScope(async () => {
    await expectInvalidType(() =>
      RecordEvent.AppendMany({
        Model: 'base.UoM',
        ResId: uid('uom'),
        Events: [{ Type: 'create', FieldName: 'Name' }],
      })
    );

    await expectInvalidArgument(() => RecordEvent.AppendMany(null as any), /requires a payload/);
    await expectInvalidArgument(
      () => RecordEvent.AppendMany({ Model: 'base.UoM', ResId: uid('uom') } as any),
      /requires Events/
    );
    await expectInvalidArgument(
      () => RecordEvent.AppendMany({ Model: 'base.UoM', ResId: uid('uom'), Events: [] } as any),
      /requires Events/
    );

    const origAppendMany = RecordEvent.AppendMany;
    (RecordEvent as any).AppendMany = async () => [];
    try {
      await expectInvalidArgument(
        () => RecordEvent.Append({ Model: 'base.UoM', ResId: uid('uom'), Type: 'create' }),
        /created no row/
      );
    } finally {
      (RecordEvent as any).AppendMany = origAppendMany;
    }

    const origSudo = RecordEvent.sudo;
    (RecordEvent as any).sudo = async () => [{ Type: 'create' }];
    try {
      await expectInvalidArgument(
        () =>
          RecordEvent.AppendMany({
            Model: 'base.UoM',
            ResId: uid('uom'),
            Events: [{ Type: 'create' }],
          }),
        /without Id/
      );
    } finally {
      (RecordEvent as any).sudo = origSudo;
    }
  });
});
