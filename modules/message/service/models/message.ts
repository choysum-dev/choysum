// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Compute, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import { getActiveCompanyId, getUserId } from '@/core/service/api/context';
import type { Insertable } from '@/core/service/api/input';
import type { FieldSelection, RowOrProjected } from '@/core/service/api/selection';
import { projectToSelection } from '@/core/service/api/selection';
import { dial } from '@/core/service/orm/model/model_pool';
import type { ModelConstructor } from '@/core/rpc/types';
import { normalizeLooseOptionalText } from '@/core/service/utils/normalization';
import { MessageErrCode, newMessageError, wrapMessageError } from '../error';
import { buildMessageDisplayName } from '../display_label';
import { _lt } from '../i18n';
import PolymorphicRecordModel from '@/core/service/mixins/polymorphic_record_model';
import { publishThreadChangedTip } from '../tips';
import { assertTargetRecordReadable } from '../target_record';
import Notification from './notification';

export {
  TOPIC_MESSAGE_THREAD_CHANGED,
  TOPIC_MESSAGE_NOTIFICATION_USER,
  MESSAGE_POST_TIP_SOURCE,
  __setMessagePublishTipForTest,
} from '../tips';

/**
 * Post payload for Message (Unary Post API).
 *
 * AuthorUid is always taken from trusted request identity (`getUserId`), not from
 * the caller payload. After a successful write, Post best-effort Publishes a
 * `message.thread.changed` tip via the host EventBus.
 */
export type PostMessageReq = {
  Model: string;
  ResId: string;
  Body: string;
  Type?: string | null;
  /**
   * Must not be supplied: CompanyId is taken from the session active company
   * (`getActiveCompanyId`), same as Follower.Follow.
   */
  CompanyId?: string | null;
  /** Optional document.AttachmentContent id to bind after create. */
  AttachmentContentId?: string | null;
  /** Idempotent bind mutation id; generated when AttachmentContentId is set and omitted. */
  AttachmentMutationId?: string | null;
};

type BindAttachmentReq = {
  AttachmentContentId: string;
  OwnerModel: string;
  OwnerRecordId: string;
  FieldName: string;
  MutationId: string;
};

type BindAttachmentFn = (req: BindAttachmentReq) => Promise<unknown>;

type AttachmentBindingServiceLike = { Bind?: BindAttachmentFn };

/** Typing stub: message must not import document.AttachmentBinding. */
type AttachmentBindingStub = ModelConstructor & {
  Bind: BindAttachmentFn;
};

type DialFn = (fullModelName: string) => AttachmentBindingServiceLike;
type XidNewFn = () => string | null | undefined;

let bindAttachmentOverride: BindAttachmentFn | null | undefined;
let dialOverride: DialFn | undefined;
let xidNewOverride: XidNewFn | undefined;

/** V1 Message.Type values. `email` / `note` are placeholders. */
export const MESSAGE_TYPES = ['comment', 'email', 'note'] as const;
export type MessageTypeLiteral = (typeof MESSAGE_TYPES)[number];

/** Owner field name used when Post binds an attachment via document.AttachmentBinding. */
export const MESSAGE_ATTACHMENT_FIELD = 'Attachment';

/**
 * Test-only override for document AttachmentBinding.Bind.
 * undefined = live dial; null = force missing Bind; function = stub.
 */
export function __setMessageAttachmentBindForTest(fn: BindAttachmentFn | null | undefined): void {
  bindAttachmentOverride = fn;
}

/**
 * Test-only override for cross-app dial used when Bind override is unset.
 */
export function __setMessageDialForTest(fn: DialFn | undefined): void {
  dialOverride = fn;
}

/**
 * Test-only override for mutation-id xid source (does not affect ORM Id generation).
 */
export function __setMessageXidNewForTest(fn: XidNewFn | undefined): void {
  xidNewOverride = fn;
}

/**
 * Asserts Type is a known V1 message type. Returns the trimmed canonical Type.
 */
export function assertMessageType(type: string): MessageTypeLiteral {
  const normalized = String(type || '').trim();
  if (!normalized) {
    throw newMessageError({ code: MessageErrCode.INVALID_TYPE, message: 'Message.Type is required' });
  }
  if ((MESSAGE_TYPES as readonly string[]).includes(normalized)) {
    return normalized as MessageTypeLiteral;
  }
  throw newMessageError({
    code: MessageErrCode.INVALID_TYPE,
    message: `Message.Type must be comment|email|note, got ${normalized}`,
  });
}

function prepareCreatePayload(payload: Record<string, unknown>): void {
  const uid = getUserId();
  payload.AuthorUid = uid == null || String(uid).trim() === '' ? null : String(uid).trim();
  if (payload.Type == null || String(payload.Type).trim() === '') {
    // Omit Type so the field default (`comment`) applies.
    delete payload.Type;
  } else {
    payload.Type = assertMessageType(String(payload.Type));
  }
}

/**
 * Idempotency key for document.AttachmentBinding.Bind.
 * Prefer host xid as-is (already ≤20 chars); do not prefix+truncate, which drops sequence entropy.
 */
function newMutationId(): string {
  const xid =
    xidNewOverride !== undefined
      ? xidNewOverride()
      : (globalThis as { $choysum?: { xid?: { New?: () => string } } }).$choysum?.xid?.New?.();
  if (typeof xid === 'string' && xid.trim()) {
    return xid.trim().slice(0, 20);
  }
  // Non-crypto fallback uniqueness only (not a secret).
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `m${token}`.slice(0, 20);
}

/**
 * Widen Create selection so tip/fan-out can read Model/ResId/Body/CreatedAt/AuthorUid/CompanyId.
 * Id is always present on Create results even when omitted from the selection.
 */
function ensureTipFields(fields: FieldSelection<Message>): FieldSelection<Message> {
  // Empty selection means full row (Projected<T, []> === Selectable<T>); tip fields are included.
  if (fields.length === 0 || fields.includes('*')) {
    return ['*'];
  }
  let next = fields;
  for (const field of ['Model', 'ResId', 'Body', 'CreatedAt', 'AuthorUid', 'CompanyId'] as const) {
    if (!next.includes(field)) {
      next = [field, ...next];
    }
  }
  return next;
}

function resolveBind(): BindAttachmentFn | null {
  if (bindAttachmentOverride !== undefined) return bindAttachmentOverride;
  try {
    const svc: AttachmentBindingServiceLike = dialOverride
      ? dialOverride('document.AttachmentBinding')
      : dial<AttachmentBindingStub>('document.AttachmentBinding');
    if (typeof svc?.Bind !== 'function') return null;
    return svc.Bind.bind(svc);
  } catch {
    return null;
  }
}

const DEFAULT_POST_FIELDS = [
  'Id',
  'Type',
  'Body',
  'Model',
  'ResId',
  'AuthorUid',
  'CompanyId',
  'CreatedAt',
] as const satisfies FieldSelection<Message>;

/**
 * Collaboration post on a business record.
 * Table: message_message.
 *
 * Successful Post Publishes a best-effort `message.thread.changed` tip.
 */
@Model('Message', {
  application: 'message',
  softDelete: true,
  companyField: 'CompanyId',
  orderBy: { field: 'CreatedAt', order: 'asc' },
})
export default class Message extends PolymorphicRecordModel {
  protected static override polymorphicOrderByField(): string {
    return 'CreatedAt';
  }

  protected static override polymorphicDeniedMessage(): string {
    return 'Message is not allowed for this record';
  }

  protected static override raisePolymorphicInvalidArgument(message: string): never {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message });
  }

  protected static override async assertPolymorphicTargetReadable(model: string, resId: string): Promise<void> {
    await assertTargetRecordReadable(model, resId, this.polymorphicDeniedMessage());
  }

  @Field({
    type: 'selection',
    selection: [
      { value: 'comment', label: 'comment' },
      { value: 'email', label: 'email' },
      { value: 'note', label: 'note' },
    ],
    size: 16,
    notNull: true,
    index: true,
    default: () => 'comment',
    string: _lt('Type', { scope: 'message.model.Message.fields' }),
  })
  Type: string;

  @Field({
    type: 'text',
    notNull: true,
    string: _lt('Body', { scope: 'message.model.Message.fields' }),
  })
  Body: string;

  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    string: _lt('Model', { scope: 'message.model.Message.fields' }),
  })
  Model: string;

  @Field({
    type: 'Reference',
    modelField: 'Model',
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Record', { scope: 'message.model.Message.fields' }),
  })
  ResId: string;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    string: _lt('Author', { scope: 'message.model.Message.fields' }),
  })
  AuthorUid: string | null;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    string: _lt('Company', { scope: 'message.model.Message.fields' }),
  })
  CompanyId: string | null;

  /**
   * Binary placeholder so document.AttachmentBinding can own Attachment content.
   * Values are not stored on this column; Bind links AttachmentContent after Post.
   */
  @Field({
    type: 'binary',
    string: _lt('Attachment', { scope: 'message.model.Message.fields' }),
  })
  Attachment: string | null;

  /**
   * Chrome / NameSearch label: type + truncated Body (not the raw long text).
   */
  @Field({
    type: 'varchar',
    size: 255,
    copy: false,
    string: _lt('Display Name', { scope: 'message.model.Message.fields' }),
  })
  override DisplayName!: string;

  @Compute<Message>('DisplayName', { deps: ['Type', 'Body'], store: false })
  computeDisplayName() {
    return buildMessageDisplayName(this.Type, this.Body);
  }

  /**
   * Creates one collaboration Message (Unary). Stamps AuthorUid from request identity.
   * Optional AttachmentContentId dials document.AttachmentBinding.Bind after create.
   * On success, fans out follower Notifications and best-effort Publishes thread/inbox tips.
   */
  public static async Post<F extends FieldSelection<Message> = typeof DEFAULT_POST_FIELDS>(
    req: PostMessageReq,
    fields?: F
  ): Promise<RowOrProjected<Message, F>> {
    if (!req || typeof req !== 'object') {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Post requires a payload' });
    }
    const model = String(req.Model || '').trim();
    const resId = String(req.ResId || '').trim();
    const body = String(req.Body ?? '');
    if (!model || !resId) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Post requires Model and ResId' });
    }
    if (!body.trim()) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Post requires a non-empty Body' });
    }
    // Ignore null/blank CompanyId for back-compat; reject non-empty forged values before target probe.
    if (req.CompanyId != null && String(req.CompanyId).trim() !== '') {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'Post CompanyId is derived from the session; CompanyId must not be supplied',
      });
    }
    await assertTargetRecordReadable(model, resId, 'Message is not allowed for this record');

    const type = assertMessageType(req.Type == null || req.Type === '' ? 'comment' : String(req.Type));
    const companyId = normalizeLooseOptionalText(getActiveCompanyId()) ?? null;
    const returnFields: FieldSelection<Message> = fields ?? [...DEFAULT_POST_FIELDS];
    const attachmentObjectId = String(req.AttachmentContentId || '').trim();

    // Resolve Bind before Create so a missing binder does not leave an unbound Message.
    let bind: BindAttachmentFn | null = null;
    if (attachmentObjectId) {
      bind = resolveBind();
      if (!bind) {
        throw newMessageError({
          code: MessageErrCode.ATTACHMENT_BIND_FAILED,
          message: 'document.AttachmentBinding.Bind is not available',
        });
      }
    }

    // Tip/fan-out need Model/ResId/... even when the caller asks for a narrow field set.
    const createFields = ensureTipFields(returnFields);
    const created = await this.Create(
      {
        Type: type,
        Body: body,
        Model: model,
        ResId: resId,
        CompanyId: companyId,
      },
      createFields
    );

    // Create must return Id even for narrow selections; Bind, fan-out, and tip all depend on it.
    const ownerRecordId = String((created as { Id?: unknown }).Id || '').trim();
    if (!ownerRecordId) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'Post created row without Id',
      });
    }

    if (attachmentObjectId && bind) {
      const mutationId = String(req.AttachmentMutationId || '').trim() || newMutationId();
      try {
        await bind({
          AttachmentContentId: attachmentObjectId,
          OwnerModel: 'message.Message',
          OwnerRecordId: ownerRecordId,
          FieldName: MESSAGE_ATTACHMENT_FIELD,
          MutationId: mutationId,
        });
      } catch (err) {
        // Compensate unbound Message when Bind fails outside a rolled-back ambient TX.
        try {
          await this.DeleteById(ownerRecordId);
        } catch {
          // Best-effort; surface the Bind failure as the primary error.
        }
        throw wrapMessageError(err, {
          code: MessageErrCode.ATTACHMENT_BIND_FAILED,
          message: err instanceof Error ? err.message : 'Attachment bind failed',
        });
      }
    }

    await Notification.fanOutForMessage(created as Message);
    await publishThreadChangedTip(created as Message);
    // Tip/bind used an augmented Create selection; return only the caller's projection.
    return projectToSelection(created as object, returnFields) as RowOrProjected<Message, F>;
  }

  /**
   * Create stamps Type and AuthorUid from trusted identity.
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
   * CreateMany stamps Type and AuthorUid on every row.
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
}
