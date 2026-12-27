// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Compute, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { getCurrentReq, getUserId } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { getActiveCompanyId } from '@/core/service/runtime/context';
import { normalizeOptionalString } from '@/core/service/utils/normalization';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, RowOrProjected } from '@/core/service/api/selection';
import { projectToSelection } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { AuditErrCode, newAuditError } from '../error';
import { _lt, _t } from '../i18n';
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
        message: _t('Append must not supply %s', { scope: 'service/models/record_event' }, key),
      });
    }
  }
}

/** Trim optional text to a stored string, or null when empty. */
function optionalTextOrNull(value: unknown): string | null {
  return normalizeOptionalString(value) ?? null;
}

function asJsonObject(value: unknown): Record<string, unknown> | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw newAuditError({
      code: AuditErrCode.INVALID_ARGUMENT,
      message: _t('RecordEvent OldValue/NewValue must be a JSON object envelope or null', {
        scope: 'service/models/record_event',
      }),
    });
  }
  return value as Record<string, unknown>;
}

function appendOnly(verb: string): never {
  throw newAuditError({
    code: AuditErrCode.APPEND_ONLY,
    message: _t('RecordEvent does not support %s', { scope: 'service/models/record_event' }, verb),
  });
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
    throw newAuditError({
      code: AuditErrCode.INVALID_TYPE,
      message: _t('RecordEvent.Type is required', { scope: 'service/models/record_event' }),
    });
  }
  if (!(RECORD_EVENT_TYPES as readonly string[]).includes(type)) {
    throw newAuditError({
      code: AuditErrCode.INVALID_TYPE,
      message: _t('RecordEvent.Type must be create|update|unlink|action, got %s', { scope: 'service/models/record_event' }, type),
    });
  }
  const fieldName = optionalTextOrNull(payload.FieldName);
  const action = optionalTextOrNull(payload.Action);
  if (action && action.length > 64) {
    throw newAuditError({
      code: AuditErrCode.INVALID_TYPE,
      message: _t('RecordEvent.Action must not exceed 64 characters', { scope: 'service/models/record_event' }),
    });
  }
  if (type === 'update') {
    if (!fieldName) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: _t('RecordEvent.FieldName is required when Type=update', { scope: 'service/models/record_event' }),
      });
    }
    if (action) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: _t('RecordEvent.Action must be empty when Type=update', { scope: 'service/models/record_event' }),
      });
    }
  } else if (type === 'action') {
    if (!action) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: _t('RecordEvent.Action is required when Type=action', { scope: 'service/models/record_event' }),
      });
    }
    if (fieldName) {
      throw newAuditError({
        code: AuditErrCode.INVALID_TYPE,
        message: _t('RecordEvent.FieldName must be empty when Type=action', { scope: 'service/models/record_event' }),
      });
    }
  } else if (fieldName || action) {
    throw newAuditError({
      code: AuditErrCode.INVALID_TYPE,
      message: _t('RecordEvent.FieldName and Action must be empty when Type=%s', { scope: 'service/models/record_event' }, type),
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
  const fromPayload = optionalTextOrNull(explicit);
  if (fromPayload) return fromPayload;
  try {
    return optionalTextOrNull(getActiveCompanyId());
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
  payload.FieldName = type === 'update' ? optionalTextOrNull(payload.FieldName) : null;
  payload.Action = type === 'action' ? optionalTextOrNull(payload.Action) : null;
  payload.ActorId = stampActorId();
  if (!optionalTextOrNull(payload.ChangeSetId)) {
    payload.ChangeSetId = newChangeSetId();
  } else {
    payload.ChangeSetId = optionalTextOrNull(payload.ChangeSetId);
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
    return _t('RecordEvent is not allowed for this record', { scope: 'service/models/record_event' });
  }

  protected static override raisePolymorphicInvalidArgument(message: string): never {
    throw newAuditError({ code: AuditErrCode.INVALID_ARGUMENT, message });
  }

  protected static override async assertPolymorphicTargetReadable(model: string, resId: string): Promise<void> {
    await assertTargetRecordReadable(model, resId, this.polymorphicDeniedMessage());
  }

  /** Full name of the audited model (`app.Model`). */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: 'idx_audit_record_event_model_resid_created',
    string: _lt('Model', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Full name of the audited model.', { scope: 'audit.model.RecordEvent.fields' }),
  })
  Model: string;

  /** Target record id on Model. */
  @Field({
    type: 'Reference',
    modelField: 'Model',
    size: 20,
    notNull: true,
    index: 'idx_audit_record_event_model_resid_created',
    string: _lt('Record', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Id of the audited record on Model.', { scope: 'audit.model.RecordEvent.fields' }),
  })
  ResId: string;

  /** Closed event kind. Update needs Field Name; action needs Action. */
  @Field({
    type: 'selection',
    selection: [
      { value: 'create', label: _lt('Create', { scope: 'audit.model.RecordEvent.fields' }) },
      { value: 'update', label: _lt('Update', { scope: 'audit.model.RecordEvent.fields' }) },
      { value: 'unlink', label: _lt('Delete', { scope: 'audit.model.RecordEvent.fields' }) },
      { value: 'action', label: _lt('Action', { scope: 'audit.model.RecordEvent.fields' }) },
    ],
    size: 16,
    notNull: true,
    index: true,
    string: _lt('Type', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Update requires Field Name. Action requires Action. Create and Delete leave both empty.', {
      scope: 'audit.model.RecordEvent.fields',
    }),
  })
  Type: string;

  /** Tracked field name; set only when Type is update. */
  @Field({
    type: 'varchar',
    size: 120,
    string: _lt('Field Name', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Required when Type is Update. Empty for Create, Delete, and Action.', { scope: 'audit.model.RecordEvent.fields' }),
  })
  FieldName: string | null;

  /** Named business action; set only when Type is action. */
  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Action', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Required when Type is Action. Empty for Create, Update, and Delete.', { scope: 'audit.model.RecordEvent.fields' }),
  })
  Action: string | null;

  /** JSON envelope of the previous field or action payload; null when unused. */
  @Field({
    type: 'jsonobject',
    string: _lt('Old Value', { scope: 'audit.model.RecordEvent.fields' }),
  })
  OldValue: Record<string, unknown> | null;

  /** JSON envelope of the next field or action payload; null when unused. */
  @Field({
    type: 'jsonobject',
    string: _lt('New Value', { scope: 'audit.model.RecordEvent.fields' }),
  })
  NewValue: Record<string, unknown> | null;

  /** Shared by every field change written in the same ORM mutation. */
  @Field({
    type: 'char',
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Change Set', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Field changes from the same write share this id.', { scope: 'audit.model.RecordEvent.fields' }),
  })
  ChangeSetId: string;

  /** Session user that caused the event; empty when the write had no signed-in identity. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    string: _lt('Actor', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Empty when the write had no signed-in user.', { scope: 'audit.model.RecordEvent.fields' }),
  })
  ActorId: string | null;

  /** Company of the audited record; empty when the write had no company context. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    string: _lt('Company', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Company of the audited record. Empty when the write had no company context.', {
      scope: 'audit.model.RecordEvent.fields',
    }),
  })
  CompanyId: string | null;

  /** Request correlation id recorded by the server. */
  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Request Id', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Request correlation id recorded by the server.', { scope: 'audit.model.RecordEvent.fields' }),
  })
  RequestId: string | null;

  /** Trace correlation id recorded by the server. */
  @Field({
    type: 'varchar',
    size: 64,
    string: _lt('Trace Id', { scope: 'audit.model.RecordEvent.fields' }),
    help: _lt('Trace correlation id recorded by the server.', { scope: 'audit.model.RecordEvent.fields' }),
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
    help: _lt('Live label of the audited record in the current language.', { scope: 'audit.model.RecordEvent.fields' }),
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

  /** Type must pair with Field Name or Action. */
  @Constraint<RecordEvent>(['Type', 'FieldName', 'Action'])
  validateTypePairingConstraint(): void {
    assertRecordEventType({
      Type: this.Type,
      FieldName: this.FieldName,
      Action: this.Action,
    });
  }

  /**
   * Appends one RecordEvent row (Unary). Delegates to AppendMany.
   */
  public static async Append<F extends FieldSelection<RecordEvent> = typeof DEFAULT_APPEND_FIELDS>(
    req: AppendRecordEventReq,
    fields?: F
  ): Promise<RowOrProjected<RecordEvent, F>> {
    if (!req || typeof req !== 'object') {
      throw newAuditError({
        code: AuditErrCode.INVALID_ARGUMENT,
        message: _t('Append requires a payload', { scope: 'service/models/record_event' }),
      });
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
      throw newAuditError({
        code: AuditErrCode.INVALID_ARGUMENT,
        message: _t('Append created no row', { scope: 'service/models/record_event' }),
      });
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
      throw newAuditError({
        code: AuditErrCode.INVALID_ARGUMENT,
        message: _t('AppendMany requires a payload', { scope: 'service/models/record_event' }),
      });
    }
    assertNoTrustedIdentityKeys(req);
    const model = String(req.Model || '').trim();
    const resId = String(req.ResId || '').trim();
    if (!model || !resId) {
      throw newAuditError({
        code: AuditErrCode.INVALID_ARGUMENT,
        message: _t('Append requires Model and ResId', { scope: 'service/models/record_event' }),
      });
    }
    const events = Array.isArray(req.Events) ? req.Events : [];
    if (!events.length) {
      throw newAuditError({
        code: AuditErrCode.INVALID_ARGUMENT,
        message: _t('AppendMany requires Events', { scope: 'service/models/record_event' }),
      });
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
          message: _t('unlink AppendMany is reserved for delete tracking', { scope: 'service/models/record_event' }),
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
    const changeSetId = optionalTextOrNull(req.ChangeSetId) || newChangeSetId();
    const requestId = correlation.requestId ?? null;
    const traceId = correlation.traceId ?? null;
    const targetDisplayName = optionalTextOrNull(req.TargetDisplayName);

    try {
      // Resolve the label outside sudo so deny-read strip sees the caller's field rules.
      // Create-after-create / install may only have TargetDisplayName (dial cannot see the row yet).
      let hint = targetDisplayName;
      if (!hint) {
        hint = optionalTextOrNull(await resolveTargetDisplayName(model, resId));
      }
      if (hint) {
        stashTargetDisplayNameHint(model, resId, hint);
      }

      const createValues = events.map(item => {
        const type = String(item.Type).trim();
        const payload: Record<string, unknown> = {
          Model: model,
          ResId: resId,
          Type: type,
          FieldName: type === 'update' ? optionalTextOrNull(item.FieldName) : null,
          Action: type === 'action' ? optionalTextOrNull(item.Action) : null,
          OldValue: asJsonObject(item.OldValue),
          NewValue: asJsonObject(item.NewValue),
          ActorId: actor,
          CompanyId: companyId,
          ChangeSetId: changeSetId,
          RequestId: requestId,
          TraceId: traceId,
        };
        prepareCreatePayload(payload);
        return payload;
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
      // Public CreateMany is rejected; AppendMany writes through the parent CreateMany.
      const created = await this.sudo(
        () => withPermissionGraphBypass(() => super.CreateMany(createValues, createFields)),
        {
          hint: 'audit.RecordEvent.AppendMany',
        }
      );
      const first = created[0] as { Id?: unknown; CreatedAt?: Date | string | number | null } | undefined;
      const firstId = String(first?.Id || '').trim();
      if (!firstId) {
        throw newAuditError({
          code: AuditErrCode.INVALID_ARGUMENT,
          message: _t('Append created row without Id', { scope: 'service/models/record_event' }),
        });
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

  /** Interactive Create is closed; writes go through Append. */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    _value: Partial<Insertable<RowOf<C>>>,
    _returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    appendOnly('Create');
  }

  /** Interactive CreateMany is closed; writes go through AppendMany. */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    _values: Partial<Insertable<RowOf<C>>>[],
    _returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    appendOnly('CreateMany');
  }

  /**
   * Copy walks Create internally and would bypass the public Create reject.
   */
  static override async Copy<C extends ModelCtor>(
    this: C,
    _id: string,
    _defaults?: Partial<Record<string, unknown>>,
    _options?: unknown
  ): Promise<RowOf<C>> {
    appendOnly('Copy');
  }

  /** Instance copy uses the same Copy pipeline. */
  override async copy(
    _defaults?: Partial<Record<string, unknown>>,
    _options?: unknown
  ): Promise<this> {
    appendOnly('Copy');
  }

  /** RecordEvent is append-only. */
  static override async Update<C extends ModelCtor>(
    this: C,
    _condition: QueryCondition<RowOf<C>>,
    _values: Partial<Updateable<RowOf<C>>>,
    _returnFields?: FieldSelection<RowOf<C>>,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    appendOnly('Update');
  }

  /** RecordEvent is append-only. */
  static override async UpdateById<C extends ModelCtor>(
    this: C,
    _id: string,
    _values: Partial<Updateable<RowOf<C>>>,
    _returnFields?: FieldSelection<RowOf<C>>,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    appendOnly('UpdateById');
  }

  /** RecordEvent is append-only. */
  static override async Delete<C extends ModelCtor>(
    this: C,
    _condition: QueryCondition<RowOf<C>>,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    appendOnly('Delete');
  }

  /** RecordEvent is append-only. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    _id: string,
    _options?: SoftDeleteOptions
  ): Promise<never> {
    appendOnly('DeleteById');
  }
}
