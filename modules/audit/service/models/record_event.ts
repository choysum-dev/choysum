// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Compute, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import { getCurrentReq, getUserId } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { getActiveCompanyId } from '@/core/service/runtime/context';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, RowOrProjected } from '@/core/service/api/selection';
import { projectToSelection } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { AuditErrCode, newAuditError } from '../error';
import { _lt } from '../i18n';
import PolymorphicRecordModel from '@/core/service/mixins/polymorphic_record_model';
import {
  assertTargetRecordReadable,
  clearTargetDisplayNameHint,
  resolveTargetDisplayName,
  stashTargetDisplayNameHint,
} from '../target_record';
import { publishRecordEventAppendedTip } from '../tips';
import {
  isCreateAppendAfterCreate,
  isUnlinkAppendAfterDelete,
} from '@/core/service/orm/model/field_tracking';
import { isInstallModeContext } from '@/core/service/api/authz';

/** RecordEvent.Type closed set. */
export const RECORD_EVENT_TYPES = ['create', 'update', 'unlink', 'action'] as const;
export type RecordEventTypeLiteral = (typeof RECORD_EVENT_TYPES)[number];

/** One event inside Append / AppendMany. */
export type AppendRecordEventItem = {
  Type: string;
  FieldName?: string | null;
  Action?: string | null;
  OldValue?: Record<string, unknown> | null;
  NewValue?: Record<string, unknown> | null;
};

/**
 * Unary Append payload. ActorId / RequestId / TraceId are server-stamped.
 * CompanyId is the audited record's company (from tracking), else session.
 */
export type AppendRecordEventReq = {
  Model: string;
  ResId: string;
  CompanyId?: string | null;
  ChangeSetId?: string | null;
  /** Optional label hint when dial Search cannot see the target yet. */
  TargetDisplayName?: string | null;
} & AppendRecordEventItem;

/** Batch append for one ORM write (shared ChangeSetId). */
export type AppendManyRecordEventReq = {
  Model: string;
  ResId: string;
  CompanyId?: string | null;
  ChangeSetId?: string | null;
  /** Optional label hint when dial Search cannot see the target yet. */
  TargetDisplayName?: string | null;
  Events: AppendRecordEventItem[];
};

const FORBIDDEN_APPEND_KEYS = ['ActorId', 'RequestId', 'TraceId'] as const;

function assertNoTrustedIdentityKeys(req: object): void {
  for (const key of FORBIDDEN_APPEND_KEYS) {
    if (Object.prototype.hasOwnProperty.call(req, key)) {
      throw newAuditError({
        code: AuditErrCode.INVALID_ARGUMENT,
        message: `Append must not supply ${key}`,
      });
    }
  }
}

function normalizeOptionalText(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function asJsonObject(value: unknown): Record<string, unknown> | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw newAuditError({
      code: AuditErrCode.INVALID_ARGUMENT,
      message: 'RecordEvent OldValue/NewValue must be a JSON object envelope or null',
    });
  }
  return value as Record<string, unknown>;
}

/**
 * Canonicalizes Type and FieldName/Action pairing.
 * Returns trimmed Type.
 */
export function assertRecordEventType(payload: {
  Type?: unknown;
  FieldName?: unknown;
  Action?: unknown;
}): RecordEventTypeLiteral {
  const type = String(payload.Type ?? '').trim();
  if (!type) {
    throw newAuditError({ code: AuditErrCode.INVALID_TYPE, message: 'RecordEvent.Type is required' });
  }
  if (!(RECORD_EVENT_TYPES as readonly string[]).includes(type)) {
    throw newAuditError({
      code: AuditErrCode.INVALID_TYPE,
      message: `RecordEvent.Type must be create|update|unlink|action, got ${type}`,
    });
  }
  const fieldName = normalizeOptionalText(payload.FieldName);
  const action = normalizeOptionalText(payload.Action);
  if (action && action.length > 64) {
    throw newAuditError({
      code: AuditErrCode.INVALID_TYPE,
      message: 'RecordEvent.Action must not exceed 64 characters',
    });
  }
  if (type === 'update') {
    if (!fieldName) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: 'RecordEvent.FieldName is required when Type=update',
      });
    }
    if (action) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: 'RecordEvent.Action must be empty when Type=update',
      });
    }
  } else if (type === 'action') {
    if (!action) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: 'RecordEvent.Action is required when Type=action',
      });
    }
    if (fieldName) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: 'RecordEvent.FieldName must be empty when Type=action',
      });
    }
  } else if (fieldName || action) {
    throw newAuditError({
      code: AuditErrCode.INVALID_TYPE,
      message: `RecordEvent.FieldName and Action must be empty when Type=${type}`,
    });
  }
  return type as RecordEventTypeLiteral;
}

type ReqReader = () => unknown;
let correlationReqReader: ReqReader = getCurrentReq;

/**
 * Test-only override for correlation req resolution (does not affect ORM ACL).
 */
export function __setRecordEventCorrelationReqReaderForTest(reader: ReqReader | undefined): void {
  correlationReqReader = reader || getCurrentReq;
}

function resolveCorrelation(): { requestId?: string; traceId?: string } {
  // Read live req (not getReqMeta): getReqMeta deep-freezes a shallow snapshot and shared
  // nested objects, which can freeze request-scoped service state used by Create.
  const current = correlationReqReader();
  if (!current || typeof current !== 'object') {
    return {};
  }
  const req = current as {
    requestId?: unknown;
    RequestId?: unknown;
    traceId?: unknown;
    TraceId?: unknown;
    trace?: { requestId?: unknown; traceId?: unknown };
  };
  const requestId =
    String(req.requestId ?? req.RequestId ?? req.trace?.requestId ?? '').trim() || undefined;
  const traceId = String(req.traceId ?? req.TraceId ?? req.trace?.traceId ?? '').trim() || undefined;
  return { requestId, traceId };
}

function newChangeSetId(): string {
  const xid = (globalThis as { $choysum?: { xid?: { New?: () => string } } }).$choysum?.xid?.New?.();
  const token = typeof xid === 'string' && xid.trim() ? xid.trim() : `${Date.now()}${Math.random()}`;
  return token.slice(0, 20);
}

function stampActorId(): string | null {
  const uid = getUserId();
  return uid == null || String(uid).trim() === '' ? null : String(uid).trim();
}

function stampCompanyId(explicit: unknown): string | null {
  const fromPayload = normalizeOptionalText(explicit);
  if (fromPayload) return fromPayload;
  try {
    return normalizeOptionalText(getActiveCompanyId());
  } catch {
    return null;
  }
}

/**
 * Normalize Type pairing and stamp ActorId from trusted request identity.
 */
function prepareCreatePayload(payload: Record<string, unknown>): void {
  const type = assertRecordEventType(payload);
  payload.Type = type;
  payload.FieldName = type === 'update' ? normalizeOptionalText(payload.FieldName) : null;
  payload.Action = type === 'action' ? normalizeOptionalText(payload.Action) : null;
  payload.ActorId = stampActorId();
  if (!normalizeOptionalText(payload.ChangeSetId)) {
    payload.ChangeSetId = newChangeSetId();
  } else {
    payload.ChangeSetId = normalizeOptionalText(payload.ChangeSetId);
  }
}

const DEFAULT_APPEND_FIELDS = [
  'Id',
  'DisplayName',
  'Model',
  'ResId',
  'Type',
  'FieldName',
  'Action',
  'OldValue',
  'NewValue',
  'ActorId',
  'CreatedAt',
  'CompanyId',
  'ChangeSetId',
  'RequestId',
  'TraceId',
] as const satisfies FieldSelection<RecordEvent>;

/**
 * Append-only compliance record-event history.
 * Table: audit_record_event.
 */
@Model('RecordEvent', {
  application: 'audit',
  softDelete: false,
  companyField: 'CompanyId',
  orderBy: { field: 'CreatedAt', order: 'asc' },
})
export default class RecordEvent extends PolymorphicRecordModel {
  protected static override polymorphicDeniedMessage(): string {
    return 'RecordEvent is not allowed for this record';
  }

  protected static override raisePolymorphicInvalidArgument(message: string): never {
    throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message });
  }

  protected static override async assertPolymorphicTargetReadable(model: string, resId: string): Promise<void> {
    await assertTargetRecordReadable(model, resId, this.polymorphicDeniedMessage());
  }

  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: 'idx_audit_record_event_model_resid_created',
    string: _lt('Model', { scope: 'audit.model.RecordEvent.fields' }),
  })
  Model: string;

  @Field({
    type: 'Reference',
    modelField: 'Model',
    size: 20,
    notNull: true,
    index: 'idx_audit_record_event_model_resid_created',
    string: _lt('Record', { scope: 'audit.model.RecordEvent.fields' }),
  })
  ResId: string;

  @Field({
    type: 'selection',
    selection: [
      { value: 'create', label: 'create' },
      { value: 'update', label: 'update' },
      { value: 'unlink', label: 'unlink' },
      { value: 'action', label: 'action' },
    ],
    size: 16,
    notNull: true,
    index: true,
    string: _lt('Type', { scope: 'audit.model.RecordEvent.fields' }),
  })
  Type: string;

  @Field({
    type: 'varchar',
    size: 120,
    string: _lt('Field Name', { scope: 'audit.model.RecordEvent.fields' }),
  })
  FieldName: string | null;

  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Action', { scope: 'audit.model.RecordEvent.fields' }),
  })
  Action: string | null;

  @Field({
    type: 'jsonobject',
    string: _lt('Old Value', { scope: 'audit.model.RecordEvent.fields' }),
  })
  OldValue: Record<string, unknown> | null;

  @Field({
    type: 'jsonobject',
    string: _lt('New Value', { scope: 'audit.model.RecordEvent.fields' }),
  })
  NewValue: Record<string, unknown> | null;

  @Field({
    type: 'char',
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Change Set', { scope: 'audit.model.RecordEvent.fields' }),
  })
  ChangeSetId: string;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    string: _lt('Actor', { scope: 'audit.model.RecordEvent.fields' }),
  })
  ActorId: string | null;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    string: _lt('Company', { scope: 'audit.model.RecordEvent.fields' }),
  })
  CompanyId: string | null;

  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Request Id', { scope: 'audit.model.RecordEvent.fields' }),
  })
  RequestId: string | null;

  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Trace Id', { scope: 'audit.model.RecordEvent.fields' }),
  })
  TraceId: string | null;

  /**
   * Live display label for the target business record (Model/ResId), resolved in
   * the current request language. Virtual compute overrides BaseModel SqlCompute;
   * AppendMany may stash TargetDisplayName for create-after-create / install_mode
   * so the Append response still has a label when dial Search cannot see the row yet.
   */
  @Field({
    type: 'varchar',
    size: 255,
    copy: false,
    string: _lt('Display Name', { scope: 'audit.model.RecordEvent.fields' }),
  })
  override DisplayName!: string;

  @Compute<RecordEvent>('DisplayName', { deps: ['Model', 'ResId'], store: false })
  async computeDisplayName() {
    const resId = String(this.ResId ?? '').trim();
    if (!resId) return '';
    const model = String(this.Model ?? '').trim();
    if (!model) return resId;
    const label = await resolveTargetDisplayName(model, resId);
    return label || resId;
  }

  /**
   * Appends one RecordEvent row (Unary). Delegates to AppendMany.
   */
  public static async Append<F extends FieldSelection<RecordEvent> = typeof DEFAULT_APPEND_FIELDS>(
    req: AppendRecordEventReq,
    fields?: F
  ): Promise<RowOrProjected<RecordEvent, F>> {
    if (!req || typeof req !== 'object') {
      throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message: 'Append requires a payload' });
    }
    assertNoTrustedIdentityKeys(req);
    const rows = await this.AppendMany(
      {
        Model: req.Model,
        ResId: req.ResId,
        CompanyId: req.CompanyId,
        ChangeSetId: req.ChangeSetId,
        TargetDisplayName: req.TargetDisplayName,
        Events: [
          {
            Type: req.Type,
            FieldName: req.FieldName,
            Action: req.Action,
            OldValue: req.OldValue,
            NewValue: req.NewValue,
          },
        ],
      },
      fields
    );
    const first = rows[0];
    if (!first) {
      throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message: 'Append created no row' });
    }
    return first;
  }

  /**
   * Appends many RecordEvent rows for one change set. One tip per ChangeSetId.
   */
  public static async AppendMany<F extends FieldSelection<RecordEvent> = typeof DEFAULT_APPEND_FIELDS>(
    req: AppendManyRecordEventReq,
    fields?: F
  ): Promise<Array<RowOrProjected<RecordEvent, F>>> {
    if (!req || typeof req !== 'object') {
      throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message: 'AppendMany requires a payload' });
    }
    assertNoTrustedIdentityKeys(req);
    const model = String(req.Model || '').trim();
    const resId = String(req.ResId || '').trim();
    if (!model || !resId) {
      throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message: 'Append requires Model and ResId' });
    }
    const events = Array.isArray(req.Events) ? req.Events : [];
    if (!events.length) {
      throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message: 'AppendMany requires Events' });
    }
    for (const item of events) {
      if (item && typeof item === 'object') assertNoTrustedIdentityKeys(item);
      assertRecordEventType(item || {});
    }
    // Any unlink event requires the delete-tracking depth flag (request-scoped).
    // Mixed public batches cannot forge unlink alongside update/create/action.
    const hasUnlink = events.some(item => String(item?.Type || '').trim() === 'unlink');
    if (hasUnlink) {
      if (!isUnlinkAppendAfterDelete()) {
        throw newAuditError({
          code: AuditErrCode.INVALID_ARGUMENT,
          message: 'unlink AppendMany is reserved for delete tracking',
        });
      }
    } else if (!isCreateAppendAfterCreate() && !isInstallModeContext()) {
      // Field-tracking create already authorized the row. Lifecycle ORM seeds set
      // install_mode and may lack a dial Search path for the target model.
      await this.assertPolymorphicTargetReadable(model, resId);
    }

    const correlation = resolveCorrelation();
    const actor = stampActorId();
    const companyId = stampCompanyId(req.CompanyId);
    const changeSetId = normalizeOptionalText(req.ChangeSetId) || newChangeSetId();
    const requestId = correlation.requestId ?? null;
    const traceId = correlation.traceId ?? null;
    const targetDisplayName = normalizeOptionalText(req.TargetDisplayName);

    try {
      // Resolve the label outside sudo so deny-read strip sees the caller's field rules.
      // Create-after-create / install may only have TargetDisplayName (dial cannot see the row yet).
      let hint = targetDisplayName;
      if (!hint) {
        hint = normalizeOptionalText(await resolveTargetDisplayName(model, resId));
      }
      if (hint) {
        stashTargetDisplayNameHint(model, resId, hint);
      }

      const createValues = events.map(item => {
        const type = String(item.Type).trim();
        return {
          Model: model,
          ResId: resId,
          Type: type,
          FieldName: type === 'update' ? normalizeOptionalText(item.FieldName) : null,
          Action: type === 'action' ? normalizeOptionalText(item.Action) : null,
          OldValue: asJsonObject(item.OldValue),
          NewValue: asJsonObject(item.NewValue),
          ActorId: actor,
          CompanyId: companyId,
          ChangeSetId: changeSetId,
          RequestId: requestId,
          TraceId: traceId,
        };
      });

      const returnFields: FieldSelection<RecordEvent> = fields ?? [...DEFAULT_APPEND_FIELDS];
      // DisplayName is virtual and depends on Model/ResId — keep deps in the Create return Search.
      const createFields: FieldSelection<RecordEvent> =
        returnFields.length === 0
          ? ['*']
          : (Array.from(
              new Set<string>([
                ...returnFields.map(String),
                'Id',
                'CreatedAt',
                'DisplayName',
                'Model',
                'ResId',
              ])
            ) as FieldSelection<RecordEvent>);
      // CompanyId is attributed from the tracked record (or session fallback), not the
      // writer's enabled company set — skip company layer so anonymous Register and
      // cross-company tracked writes can Append. sudo still bypasses record/field rules.
      const created = await this.sudo(
        () => withPermissionGraphBypass(() => this.CreateMany(createValues, createFields)),
        {
          hint: 'audit.RecordEvent.AppendMany',
        }
      );
      const first = created[0] as { Id?: unknown; CreatedAt?: Date | string | number | null } | undefined;
      const firstId = String(first?.Id || '').trim();
      if (!firstId) {
        throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message: 'Append created row without Id' });
      }
      await publishRecordEventAppendedTip({
        Id: firstId,
        Model: model,
        ResId: resId,
        ChangeSetId: changeSetId,
        CreatedAt: first?.CreatedAt,
      });
      return created.map(
        row => projectToSelection(row as object, returnFields) as RowOrProjected<RecordEvent, F>
      );
    } finally {
      clearTargetDisplayNameHint(model, resId);
    }
  }

  /**
   * Create validates Type pairing and stamps ActorId from request identity.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    const payload = { ...value };
    prepareCreatePayload(payload as Record<string, unknown>);
    return await super.Create<C, F>(payload, returnFields);
  }

  /**
   * CreateMany validates Type pairing and stamps ActorId on every row.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = (values || []).map(row => {
      const payload = { ...row };
      prepareCreatePayload(payload as Record<string, unknown>);
      return payload;
    });
    return await super.CreateMany<C, F>(rows, returnFields);
  }

  /** RecordEvent is append-only. */
  static override async Update<C extends ModelCtor>(
    this: C,
    _condition: QueryCondition<RowOf<C>>,
    _values: Partial<Updateable<RowOf<C>>>,
    _returnFields?: FieldSelection<RowOf<C>>,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    throw newAuditError({ code: AuditErrCode.APPEND_ONLY, message: 'RecordEvent does not support Update' });
  }

  /** RecordEvent is append-only. */
  static override async UpdateById<C extends ModelCtor>(
    this: C,
    _id: string,
    _values: Partial<Updateable<RowOf<C>>>,
    _returnFields?: FieldSelection<RowOf<C>>,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    throw newAuditError({ code: AuditErrCode.APPEND_ONLY, message: 'RecordEvent does not support UpdateById' });
  }

  /** RecordEvent is append-only. */
  static override async Delete<C extends ModelCtor>(
    this: C,
    _condition: QueryCondition<RowOf<C>>,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    throw newAuditError({ code: AuditErrCode.APPEND_ONLY, message: 'RecordEvent does not support Delete' });
  }

  /** RecordEvent is append-only. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    _id: string,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    throw newAuditError({ code: AuditErrCode.APPEND_ONLY, message: 'RecordEvent does not support DeleteById' });
  }
}
