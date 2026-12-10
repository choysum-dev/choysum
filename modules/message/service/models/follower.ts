// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Compute, Field, Model } from '@/core/service';
import { getActiveCompanyId, getUserId } from '@/core/service/api/context';
import type { FieldSelection } from '@/core/service/api/selection';
import type { Updateable } from '@/core/service/api/input';
import { normalizeLooseOptionalText, normalizeRefId } from '@/core/service/utils/normalization';
import { pickRecordDisplayLabel } from '@/core/service/orm/model';
import { MessageErrCode, newMessageError } from '../error';
import { asPlainLabel, buildFollowerDisplayName } from '../display_label';
import { _lt } from '../i18n';
import PolymorphicRecordModel from '@/core/service/mixins/polymorphic_record_model';
import { assertTargetRecordReadable, resolveTargetDisplayName } from '../target_record';
import type MessageSubtype from './message_subtype';

export {
  __setMessageFollowDialForTest,
  __setMessageFollowTargetAuthForTest,
} from '../target_record';

export type FollowRecordReq = {
  Model: string;
  ResId: string;
  SubtypeId?: string | null;
};

export type UnfollowRecordReq = {
  Model: string;
  ResId: string;
};

function resolveActorUserId(): string | null {
  return normalizeLooseOptionalText(getUserId()) ?? null;
}

function resolveActorCompanyId(): string | null {
  return normalizeLooseOptionalText(getActiveCompanyId()) ?? null;
}

function rejectLegacyIdentityFields(req: object, verb: string): void {
  if (Object.prototype.hasOwnProperty.call(req, 'UserId') || Object.prototype.hasOwnProperty.call(req, 'CompanyId')) {
    throw newMessageError({
      code: MessageErrCode.INVALID_ARGUMENT,
      message: `${verb} identity is derived from the session; UserId/CompanyId must not be supplied`,
    });
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err);
  return /unique constraint|unique index|duplicate key|duplicate entry|UNIQUE constraint failed/i.test(msg);
}

const DEFAULT_FOLLOW_FIELDS: FieldSelection<Follower> = ['Id', 'Model', 'ResId', 'UserId', 'SubtypeId', 'CompanyId'];

function followReturnFields(fields?: FieldSelection<Follower>): FieldSelection<Follower> {
  return fields ?? DEFAULT_FOLLOW_FIELDS;
}

function withFollowLookupFields(fields: FieldSelection<Follower>): FieldSelection<Follower> {
  const next = [...(fields as string[])];
  for (const extra of ['Id', 'SubtypeId', 'CompanyId', 'DeletedAt']) {
    if (!next.includes('*') && !next.includes(extra)) next.push(extra);
  }
  return next as FieldSelection<Follower>;
}

function projectFollowRow(row: Follower, fields: FieldSelection<Follower>): Follower {
  const requested = fields as string[];
  if (requested.includes('*')) {
    const { DeletedAt: _deletedAt, ...next } = row as Follower & { DeletedAt?: unknown };
    void _deletedAt;
    return next as Follower;
  }
  const source = row as unknown as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const key of requested) {
    if (key in source) next[key] = source[key];
  }
  return next as unknown as Follower;
}

function nullableId(value: unknown): string | null {
  if (value == null || value === '') return null;
  const normalized = String(value).trim();
  return normalized ? normalized : null;
}

async function findFollowRow(
  model: string,
  resId: string,
  userId: string,
  fields: FieldSelection<Follower>
): Promise<Follower | null> {
  const rows = await Follower.Search(
    {
      And: [
        ['Model', '=', model],
        ['ResId', '=', resId],
        ['UserId', '=', userId],
      ],
    },
    { fields: withFollowLookupFields(fields), limit: 1, withDeleted: true }
  );
  return rows.length > 0 ? (rows[0] as Follower) : null;
}

function isDeletedFollower(row: Follower): boolean {
  const deletedAt = (row as Follower & { DeletedAt?: Date | string | number | null }).DeletedAt;
  if (deletedAt == null || deletedAt === '') return false;
  if (deletedAt instanceof Date) return !Number.isNaN(deletedAt.getTime());
  return true;
}

async function syncFollowRow(
  row: Follower,
  subtypeId: string | null,
  companyId: string | null,
  fields: FieldSelection<Follower>,
  restoreDeleted: boolean
): Promise<Follower> {
  const id = String(row.Id || '').trim();
  if (!id) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Follow requires a follower id' });
  }
  const currentSubtype = nullableId((row as Follower).SubtypeId);
  const currentCompany = nullableId((row as Follower).CompanyId);
  if (!restoreDeleted && currentSubtype === subtypeId && currentCompany === companyId) {
    return projectFollowRow(row, fields);
  }
  const values: Partial<Updateable<Follower>> = { SubtypeId: subtypeId, CompanyId: companyId };
  if (restoreDeleted) (values as { DeletedAt?: Date | null }).DeletedAt = null;
  const updated = await Follower.UpdateById(
    id,
    values as Partial<Updateable<Follower>>,
    fields,
    restoreDeleted ? { withDeleted: true } : undefined
  );
  return projectFollowRow(updated as Follower, fields);
}

/**
 * Record follower subscription for Comments / notification fan-out.
 * Table: message_follower.
 */
@Model('Follower', {
  application: 'message',
  softDelete: true,
  companyField: 'CompanyId',
  orderBy: { field: 'CreatedAt', order: 'asc' },
})
export default class Follower extends PolymorphicRecordModel {
  protected static override polymorphicOrderByField(): string {
    return 'CreatedAt';
  }

  protected static override polymorphicDeniedMessage(): string {
    return 'Follower listing is not allowed for this record';
  }

  protected static override raisePolymorphicInvalidArgument(message: string): never {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message });
  }

  protected static override async assertPolymorphicTargetReadable(model: string, resId: string): Promise<void> {
    await assertTargetRecordReadable(model, resId, this.polymorphicDeniedMessage());
  }

  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_message_follower_record_user',
    string: _lt('Model', { scope: 'message.model.Follower.fields' }),
  })
  Model: string;

  @Field({
    type: 'Reference',
    modelField: 'Model',
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_message_follower_record_user',
    string: _lt('Record', { scope: 'message.model.Follower.fields' }),
  })
  ResId: string;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_message_follower_record_user',
    string: _lt('User', { scope: 'message.model.Follower.fields' }),
  })
  UserId: string;

  /**
   * Optional subscription filter. V1 Post fan-out only delivers discussion
   * notifications: null SubtypeId matches all posts; a set SubtypeId must equal
   * the seeded `discussions` subtype (typed followers are skipped if that
   * subtype cannot be resolved). Other subtypes are reserved for later.
   */
  @Field<MessageSubtype>({
    type: 'ManyToOneId',
    relation: { targetModel: 'message.MessageSubtype' },
    size: 20,
    index: true,
    string: _lt('Subtype', { scope: 'message.model.Follower.fields' }),
  })
  SubtypeId: string | null;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    string: _lt('Company', { scope: 'message.model.Follower.fields' }),
  })
  CompanyId: string | null;

  /**
   * Chrome / NameSearch label: follower user · target record (best-effort dial).
   */
  @Field({
    type: 'varchar',
    size: 255,
    copy: false,
    string: _lt('Display Name', { scope: 'message.model.Follower.fields' }),
  })
  override DisplayName!: string;

  @Compute<Follower>('DisplayName', { deps: ['UserId', 'Model', 'ResId'], store: false })
  async computeDisplayName() {
    // Browse may inject ManyToOne/Reference as row objects; never String(object).
    const userId = normalizeRefId(this.UserId) || '';
    const model = asPlainLabel(this.Model);
    // ResId must stay an id; never use a display label as the dial key.
    const resId = normalizeRefId(this.ResId) || '';

    let userLabel = '';
    if (this.UserId && typeof this.UserId === 'object' && !Array.isArray(this.UserId)) {
      userLabel = pickRecordDisplayLabel(this.UserId as Record<string, unknown>, userId) || '';
    }
    if (!userLabel && userId) {
      userLabel = (await resolveTargetDisplayName('auth.User', userId)) || '';
    }
    userLabel = userLabel || userId;

    let targetLabel = '';
    if (this.ResId && typeof this.ResId === 'object' && !Array.isArray(this.ResId)) {
      targetLabel = pickRecordDisplayLabel(this.ResId as Record<string, unknown>, resId) || '';
    }
    if (!targetLabel && model && resId) {
      targetLabel = (await resolveTargetDisplayName(model, resId)) || '';
    }
    targetLabel = targetLabel || resId || model;

    return buildFollowerDisplayName(userLabel, targetLabel);
  }

  /**
   * Subscribe the session user to one business record thread.
   * Idempotent when the same (Model, ResId, UserId) row already exists, including
   * restoring a soft-deleted follower when the unique index is still occupied.
   */
  public static async Follow(req: FollowRecordReq, fields?: FieldSelection<Follower>): Promise<Follower> {
    if (!req || typeof req !== 'object') {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Follow requires a payload' });
    }
    rejectLegacyIdentityFields(req, 'Follow');
    const model = String(req.Model || '').trim();
    const resId = String(req.ResId || '').trim();
    const userId = resolveActorUserId();
    if (!model || !resId) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Follow requires Model and ResId' });
    }
    if (!userId) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Follow requires a user identity' });
    }
    await assertTargetRecordReadable(model, resId, 'Follow is not allowed for this record');

    const returnFields = followReturnFields(fields);
    const subtypeId = req.SubtypeId == null || req.SubtypeId === '' ? null : String(req.SubtypeId);
    const sessionCompanyId = resolveActorCompanyId();

    const existing = await findFollowRow(model, resId, userId, returnFields);
    if (existing) {
      // Keep the row's company on re-follow; only stamp session company on new rows.
      const companyId = nullableId(existing.CompanyId) ?? sessionCompanyId;
      return await syncFollowRow(existing, subtypeId, companyId, returnFields, isDeletedFollower(existing));
    }

    try {
      return (await this.Create(
        {
          Model: model,
          ResId: resId,
          UserId: userId,
          SubtypeId: subtypeId,
          CompanyId: sessionCompanyId,
        },
        returnFields
      )) as Follower;
    } catch (err) {
      if (!isUniqueConstraintError(err)) throw err;
      const raced = await findFollowRow(model, resId, userId, returnFields);
      if (!raced) throw err;
      const companyId = nullableId(raced.CompanyId) ?? sessionCompanyId;
      return await syncFollowRow(raced, subtypeId, companyId, returnFields, isDeletedFollower(raced));
    }
  }

  /**
   * Remove one follower row for the session user on a record.
   */
  public static async Unfollow(req: UnfollowRecordReq): Promise<number> {
    if (!req || typeof req !== 'object') {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Unfollow requires a payload' });
    }
    rejectLegacyIdentityFields(req, 'Unfollow');
    const model = String(req.Model || '').trim();
    const resId = String(req.ResId || '').trim();
    const userId = resolveActorUserId();
    if (!model || !resId) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Unfollow requires Model and ResId' });
    }
    if (!userId) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'Unfollow requires a user identity' });
    }

    const rows = await this.Search(
      {
        And: [
          ['Model', '=', model],
          ['ResId', '=', resId],
          ['UserId', '=', userId],
        ],
      },
      { fields: ['Id'], limit: 100 }
    );
    let deleted = 0;
    for (const row of rows) {
      const id = String((row as Follower).Id || '').trim();
      if (!id) continue;
      await this.DeleteById(id);
      deleted += 1;
    }
    return deleted;
  }
}
