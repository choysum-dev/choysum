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
import Message from './message';
import Notification from './notification';
import type { ThreadMessageSnap } from '../_thread_seen';
import {
  hasUnreadThreadNotification,
  latestMessageOnRecord,
  latestOtherMessageOnRecord,
  markThreadNotificationsRead,
  messageIsSameOrAfter,
  messagesOnRecord,
} from '../_thread_seen';

async function loadThreadMessage(model: string, resId: string, messageId: string): Promise<ThreadMessageSnap | null> {
  const rows = await Message.Search(['Id', '=', messageId], {
    fields: ['Id', 'Model', 'ResId', 'CreatedAt', 'AuthorUid', 'Body'],
    limit: 1,
  });
  const row = rows[0] as (ThreadMessageSnap & { Model?: string; ResId?: unknown }) | undefined;
  const id = String(row?.Id || '').trim();
  if (!row || !id) return null;
  if (String(row.Model || '').trim() !== model) return null;
  const storedResId = String((row.ResId as { Id?: unknown })?.Id ?? row.ResId ?? '').trim();
  if (storedResId === resId) {
    return { Id: id, CreatedAt: row.CreatedAt, AuthorUid: row.AuthorUid ?? null, Body: row.Body ?? null };
  }
  const hostRows = await messagesOnRecord(model, resId);
  if (hostRows.some(item => item.Id === id)) {
    return { Id: id, CreatedAt: row.CreatedAt, AuthorUid: row.AuthorUid ?? null, Body: row.Body ?? null };
  }
  const actorId = String(getUserId() || '').trim();
  const notes = await Notification.sudo(
    () =>
      Notification.Search(
        actorId
          ? { And: [['MessageId', '=', id], ['Model', '=', model], ['ResId', '=', resId], ['UserId', '=', actorId]] }
          : { And: [['MessageId', '=', id], ['Model', '=', model], ['ResId', '=', resId]] },
        {
          fields: ['Id', 'Model', 'ResId', 'MessageId', 'UserId'],
          limit: 20,
        }
      ),
    { hint: 'message.Follower.loadThreadNote' }
  );
  const linked = notes.some(item => {
    const note = item as { Model?: unknown; ResId?: unknown; UserId?: unknown };
    if (String(note.Model || '').trim() !== model) return false;
    const noteUser = String((note.UserId as { Id?: unknown })?.Id ?? note.UserId ?? '').trim();
    if (actorId && noteUser && noteUser !== actorId) return false;
    const noteResId = String(note.ResId || '').trim();
    return noteResId === resId;
  });
  if (!linked) {
    // Host search can miss rewritten ResId values; a notification on the requested record still ties the message to it.
    const hostNotes = await Notification.sudo(
      () =>
        Notification.Search(
          actorId
            ? { And: [['Model', '=', model], ['ResId', '=', resId], ['MessageId', '=', id], ['UserId', '=', actorId]] }
            : { And: [['Model', '=', model], ['ResId', '=', resId], ['MessageId', '=', id]] },
          { fields: ['Id', 'MessageId', 'UserId'], limit: 20 }
        ),
      { hint: 'message.Follower.loadThreadHostNotes' }
    );
    if (
      hostNotes.some(item => {
        const noteUser = String(
          ((item as { UserId?: unknown }).UserId as { Id?: unknown })?.Id ??
            (item as { UserId?: unknown }).UserId ??
            ''
        ).trim();
        return !actorId || !noteUser || noteUser === actorId;
      })
    ) {
      return { Id: id, CreatedAt: row.CreatedAt, AuthorUid: row.AuthorUid ?? null, Body: row.Body ?? null };
    }
  }
  if (!linked) return null;
  return { Id: id, CreatedAt: row.CreatedAt, AuthorUid: row.AuthorUid ?? null, Body: row.Body ?? null };
}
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

export type MarkSeenReq = {
  Model: string;
  ResId: string;
  MessageId: string;
};

export type DiscussionRow = {
  Id: string;
  Model: string;
  ResId: string;
  Label: string;
  LastSeenMessageId: string | null;
  LastMessageId: string;
  LastMessagePreview: string;
  LastMessageAt: string | null;
  LastMessageOwn: boolean;
  Unread: boolean;
};

async function searchOwnFollows(userId: string, fields: string[]): Promise<Follower[]> {
  const out: Follower[] = [];
  const limit = 200;
  let afterId = '';
  for (;;) {
    const rows = await Follower.sudo(
      () =>
        Follower.Search(
          afterId
            ? {
                And: [
                  ['UserId', '=', userId],
                  ['Model', '!=', 'message.Channel'],
                  ['Id', '>', afterId],
                ],
              }
            : { And: [['UserId', '=', userId], ['Model', '!=', 'message.Channel']] },
          { fields, limit, orderBy: { field: 'Id', order: 'asc' } }
        ),
      { hint: 'message.Follower.searchOwnFollows' }
    );
    out.push(...(rows as Follower[]));
    if (rows.length < limit) break;
    const nextId = String((rows[rows.length - 1] as Follower).Id || '').trim();
    if (!nextId || nextId === afterId) break;
    afterId = nextId;
  }
  return out;
}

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

  /** Last message this user has seen on the followed record thread. */
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'message.Message' },
    size: 20,
    index: true,
    string: _lt('Last Seen Message', { scope: 'message.model.Follower.fields' }),
  })
  LastSeenMessageId: string | null;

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
      const restored = isDeletedFollower(existing);
      const synced = await syncFollowRow(existing, subtypeId, companyId, returnFields, restored);
      if (restored) await stampFollowSeen(model, resId, userId);
      return synced;
    }

    try {
      const created = (await this.Create(
        {
          Model: model,
          ResId: resId,
          UserId: userId,
          SubtypeId: subtypeId,
          CompanyId: sessionCompanyId,
        },
        returnFields
      )) as Follower;
      await stampFollowSeen(model, resId, userId);
      return created;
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

  /**
   * Advances the session user's seen cursor on a followed record.
   * The cursor moves only forward. Unread notifications for that record are marked read.
   */
  public static async MarkSeen(req: MarkSeenReq): Promise<boolean> {
    if (!req || typeof req !== 'object') {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'MarkSeen requires a payload' });
    }
    rejectLegacyIdentityFields(req, 'MarkSeen');
    const model = String(req.Model || '').trim();
    const resId = String(req.ResId || '').trim();
    const messageId = String(req.MessageId || '').trim();
    const userId = resolveActorUserId();
    if (!model || !resId || !messageId) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'MarkSeen requires Model, ResId, and MessageId',
      });
    }
    if (!userId) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'MarkSeen requires a user identity' });
    }
    await assertTargetRecordReadable(model, resId, 'MarkSeen is not allowed for this record');
    const next = await loadThreadMessage(model, resId, messageId);
    if (!next) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'LastSeenMessageId must reference a Message on this record',
      });
    }
    const row = await Follower.sudo(
      () => findFollowRow(model, resId, userId, ['Id', 'LastSeenMessageId']),
      { hint: 'message.Follower.markSeenLookup' }
    );
    if (!row || isDeletedFollower(row)) return false;
    const currentId = normalizeRefId(row.LastSeenMessageId) || String(row.LastSeenMessageId || '').trim();
    let advance = true;
    if (currentId) {
      const current = await loadThreadMessage(model, resId, currentId);
      if (current && !messageIsSameOrAfter(next, current)) advance = false;
    }
    if (advance) {
      const id = String(row.Id || '').trim();
      await Follower.sudo(
        () => Follower.UpdateById(id, { LastSeenMessageId: messageId }, ['Id', 'LastSeenMessageId']),
        { hint: 'message.Follower.markSeen' }
      );
    }
    const latest = await latestMessageOnRecord(model, resId);
    const cursor = advance ? next : currentId ? await loadThreadMessage(model, resId, currentId) : next;
    if (!latest || (cursor && (cursor.Id === latest.Id || messageIsSameOrAfter(cursor, latest)))) {
      await markThreadNotificationsRead(userId, model, resId);
    }
    return true;
  }

  /** Followed business-record discussions for the session user, excluding channel hosts. */
  public static async SearchDiscussions(): Promise<DiscussionRow[]> {
    const userId = resolveActorUserId();
    if (!userId) {
      throw newMessageError({
        code: MessageErrCode.INVALID_ARGUMENT,
        message: 'SearchDiscussions requires a user identity',
      });
    }
    const rows = await searchOwnFollows(userId, ['Id', 'Model', 'ResId', 'LastSeenMessageId']);
    const out: DiscussionRow[] = [];
    for (const raw of rows) {
      const model = String((raw as Follower).Model || '').trim();
      const resId = normalizeRefId((raw as Follower).ResId) || String((raw as Follower).ResId || '').trim();
      const id = String((raw as Follower).Id || '').trim();
      if (!id || !model || !resId || model === 'message.Channel') continue;
      try {
        await assertTargetRecordReadable(model, resId, 'Discussion is not allowed for this record');
      } catch {
        continue;
      }
      const latest = await latestMessageOnRecord(model, resId);
      const seenId =
        normalizeRefId((raw as Follower).LastSeenMessageId) ||
        String((raw as Follower).LastSeenMessageId || '').trim();
      let unread = false;
      if (seenId) {
        const seen = await loadThreadMessage(model, resId, seenId);
        const newestOther = await latestOtherMessageOnRecord(model, resId, userId);
        unread = !!newestOther && (!seen || (newestOther.Id !== seen.Id && messageIsSameOrAfter(newestOther, seen)));
      } else {
        unread = await hasUnreadThreadNotification(userId, model, resId);
      }
      const label = (await resolveTargetDisplayName(model, resId)) || resId;
      const preview = latest ? previewDiscussionBody(latest.Body) : '';
      const at = latest?.CreatedAt == null ? null : String(latest.CreatedAt);
      out.push({
        Id: id,
        Model: model,
        ResId: resId,
        Label: label,
        LastSeenMessageId: seenId || null,
        LastMessageId: latest?.Id || '',
        LastMessagePreview: preview,
        LastMessageAt: at,
        LastMessageOwn: !!(latest && String(latest.AuthorUid || '').trim() === userId),
        Unread: unread,
      });
    }
    out.sort((a, b) => String(b.LastMessageAt || '').localeCompare(String(a.LastMessageAt || '')));
    return out;
  }

  /** Advances every discussion cursor for the session user to the latest message on that record. */
  public static async MarkAllSeen(): Promise<number> {
    const userId = resolveActorUserId();
    if (!userId) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'MarkAllSeen requires a user identity' });
    }
    const rows = await searchOwnFollows(userId, ['Id', 'Model', 'ResId']);
    let updated = 0;
    for (const raw of rows) {
      const model = String((raw as Follower).Model || '').trim();
      const resId = normalizeRefId((raw as Follower).ResId) || String((raw as Follower).ResId || '').trim();
      if (!model || !resId || model === 'message.Channel') continue;
      try {
        const latest = await latestMessageOnRecord(model, resId);
        if (latest) {
          await Follower.MarkSeen({ Model: model, ResId: resId, MessageId: latest.Id });
          updated += 1;
        } else {
          await markThreadNotificationsRead(userId, model, resId);
        }
      } catch {
        // Skip a follow the session can no longer read or update.
      }
    }
    return updated;
  }
}

function previewDiscussionBody(body: unknown): string {
  const text = body == null ? '' : String(body).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length <= 200) return text;
  return `${text.slice(0, 199).trimEnd()}…`;
}

async function stampFollowSeen(model: string, resId: string, userId: string): Promise<void> {
  const row = await Follower.sudo(
    () => findFollowRow(model, resId, userId, ['Id']),
    { hint: 'message.Follower.stampSeenLookup' }
  );
  const id = String(row?.Id || '').trim();
  if (!id) return;
  const latest = await latestMessageOnRecord(model, resId);
  await Follower.sudo(
    () => Follower.UpdateById(id, { LastSeenMessageId: latest?.Id ?? null }, ['Id']),
    { hint: 'message.Follower.stampSeen' }
  );
}
