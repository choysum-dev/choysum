// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Compute, Field, Model } from '@/core/service';
import { getUserId } from '@/core/service/api/context';
import type { Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import type { QueryCondition, SearchOptions } from '@/core/service/api/query';
import { MessageErrCode, newMessageError } from '../error';
import { buildNotificationDisplayName } from '../display_label';
import { publishNotificationUserTips } from '../tips';
import { _lt } from '../i18n';
import Follower from './follower';
import MessageSubtype, { MESSAGE_SUBTYPE_DISCUSSIONS } from './message_subtype';
import type Message from './message';

/** Polymorphic host for channel / chat threads (Message.Model). */
export const NOTIFICATION_CHANNEL_MODEL = 'message.Channel';

export type NotificationSource = 'comment' | 'chat';

/** Keyset cursor for SearchInbox: rows strictly older than this (CreatedAt, Id) pair. */
export type SearchInboxBefore = {
  CreatedAt: string | number | Date;
  Id: string;
};

export type SearchInboxOptions = {
  unreadOnly?: boolean;
  /** Omit = unbounded. Positive values are clamped to {@link SEARCH_INBOX_MAX_LIMIT}. */
  limit?: number;
  fields?: FieldSelection<Notification>;
  /** When set, only `comment` or `chat` inbox rows. */
  source?: NotificationSource;
  before?: SearchInboxBefore;
};

export const SEARCH_INBOX_MAX_LIMIT = 200;

let markAllReadBatchSize = 500;
let markAllReadMaxIterations = 1000;
let discussionsSubtypeIdOverride: string | null | undefined;

/**
 * Test-only override for MarkAllRead Search batch size.
 */
export function __setNotificationMarkAllReadBatchSizeForTest(size: number | undefined): void {
  markAllReadBatchSize = size && size > 0 ? size : 500;
}

/**
 * Test-only override for MarkAllRead loop cap. 0 runs no batches (hits the cap return).
 */
export function __setNotificationMarkAllReadMaxIterationsForTest(size: number | undefined): void {
  markAllReadMaxIterations = size == null || size < 0 ? 1000 : size;
}

/**
 * Test-only override for the resolved discussions subtype id used by fan-out.
 * `undefined` = live Search; `null` = pretend the seed is missing.
 */
export function __setDiscussionsSubtypeIdForTest(id: string | null | undefined): void {
  discussionsSubtypeIdOverride = id;
}

async function resolveDiscussionsSubtypeId(): Promise<string | null> {
  if (discussionsSubtypeIdOverride !== undefined) {
    return discussionsSubtypeIdOverride;
  }
  const rows = await MessageSubtype.sudo(
    () =>
      MessageSubtype.Search(['InternalName', '=', MESSAGE_SUBTYPE_DISCUSSIONS], {
        fields: ['Id'],
        limit: 1,
      }),
    { hint: 'message.Notification.fanOut.discussionsSubtype' }
  );
  const id = String((rows[0] as MessageSubtype | undefined)?.Id || '').trim();
  return id || null;
}

/**
 * V1 discussion fan-out: empty SubtypeId means "all posts"; otherwise the
 * follower must be subscribed to the seeded discussions subtype. If that
 * subtype cannot be resolved, typed followers are not notified.
 */
function followerMatchesDiscussions(row: Follower, discussionsId: string | null): boolean {
  const subtypeId = String(row.SubtypeId || '').trim();
  if (!subtypeId) return true;
  if (!discussionsId) return false;
  return subtypeId === discussionsId;
}

export function normalizeNotificationSource(value: unknown): NotificationSource {
  const source = String(value ?? '').trim();
  if (source === 'chat' || source === 'comment') return source;
  if (!source) return 'comment';
  throw newMessageError({
    code: MessageErrCode.INVALID_ARGUMENT,
    message: 'Notification.Source must be comment|chat',
  });
}

export function resolveNotificationSourceForModel(model: string): NotificationSource {
  return String(model || '').trim() === NOTIFICATION_CHANNEL_MODEL ? 'chat' : 'comment';
}

/**
 * Normalize a before cursor timestamp toward the stored datetime form (ISO).
 * Epoch-ms numbers from FE would otherwise mismatch ISO text columns (SQLite).
 * Date instances are converted to ISO so the query value matches string columns.
 */
function normalizeSearchInboxBeforeAt(value: string | number | Date): string | number | Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const asDate = new Date(value);
    return Number.isNaN(asDate.getTime()) ? null : asDate.toISOString();
  }
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (/^-?\d+$/.test(text)) {
    const asDate = new Date(Number(text));
    return Number.isNaN(asDate.getTime()) ? null : asDate.toISOString();
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function resolveInboxUserId(): string {
  const uid = getUserId();
  const normalized = uid == null ? '' : String(uid).trim();
  if (!normalized) {
    throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'SearchInbox requires a user identity' });
  }
  return normalized;
}

/** Column size for Notification.BodyPreview; preview helper never exceeds this. */
export const NOTIFICATION_BODY_PREVIEW_MAX = 240;

/** Truncates Message.Body for Notification.BodyPreview (fan-out denorm). */
export function buildNotificationBodyPreview(body: unknown, maxLen = 200): string | null {
  const text = body == null ? '' : String(body).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const requested = maxLen < 2 ? 200 : maxLen;
  const limit = Math.min(requested, NOTIFICATION_BODY_PREVIEW_MAX);
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

/**
 * In-app notification row for one recipient about one Message on a thread.
 * Table: message_notification.
 */
@Model('Notification', {
  application: 'message',
  softDelete: false,
  companyField: 'CompanyId',
  orderBy: { field: 'CreatedAt', order: 'desc' },
})
export default class Notification extends BaseModel {
  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    notNull: true,
    index: true,
    string: _lt('User', { scope: 'message.model.Notification.fields' }),
  })
  UserId: string;

  @Field<Message>({
    type: 'ManyToOneId',
    relation: { targetModel: 'message.Message' },
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Message', { scope: 'message.model.Notification.fields' }),
  })
  MessageId: string;

  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    index: true,
    string: _lt('Model', { scope: 'message.model.Notification.fields' }),
  })
  Model: string;

  @Field({
    type: 'Reference',
    modelField: 'Model',
    size: 20,
    notNull: true,
    index: true,
    string: _lt('Record', { scope: 'message.model.Notification.fields' }),
  })
  ResId: string;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'auth.User' },
    size: 20,
    index: true,
    string: _lt('Author', { scope: 'message.model.Notification.fields' }),
  })
  AuthorUid: string | null;

  /** Truncated Message.Body snapshot written at fan-out; Bell reads this instead of Message. */
  @Field({
    type: 'varchar',
    size: 240,
    string: _lt('Body preview', { scope: 'message.model.Notification.fields' }),
  })
  BodyPreview: string | null;

  @Field({
    type: 'boolean',
    notNull: true,
    default: false,
    index: true,
    string: _lt('Read', { scope: 'message.model.Notification.fields' }),
  })
  IsRead: boolean;

  @Field({
    type: 'selection',
    selection: [
      { value: 'comment', label: 'comment' },
      { value: 'chat', label: 'chat' },
    ],
    size: 16,
    // Nullable in IMD so non-empty DB upgrades can auto-add the column; upgrade script tightens NOT NULL.
    notNull: false,
    default: () => 'comment',
    index: true,
    string: _lt('Source', { scope: 'message.model.Notification.fields' }),
  })
  Source: string;

  @Field({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    size: 20,
    index: true,
    string: _lt('Company', { scope: 'message.model.Notification.fields' }),
  })
  CompanyId: string | null;

  /**
   * Chrome / NameSearch label from BodyPreview (fan-out denorm).
   */
  @Field({
    type: 'varchar',
    size: 255,
    copy: false,
    string: _lt('Display Name', { scope: 'message.model.Notification.fields' }),
  })
  override DisplayName!: string;

  @Compute<Notification>('DisplayName', { deps: ['BodyPreview'], store: false })
  computeDisplayName() {
    return buildNotificationDisplayName(this.BodyPreview);
  }

  /**
   * Lists inbox notifications for the authenticated user (newest first).
   */
  public static async SearchInbox(options?: SearchInboxOptions): Promise<Partial<Notification>[]> {
    const userId = resolveInboxUserId();
    const conditionParts: QueryCondition<Notification>[] = [['UserId', '=', userId]];
    if (options?.unreadOnly) {
      conditionParts.push(['IsRead', '=', false]);
    }
    if (options?.source != null) {
      conditionParts.push(['Source', '=', normalizeNotificationSource(options.source)]);
    }
    const before = options?.before;
    if (before) {
      const beforeId = String(before.Id || '').trim();
      const beforeAt = normalizeSearchInboxBeforeAt(before.CreatedAt);
      if (!beforeId || beforeAt == null) {
        throw newMessageError({
          code: MessageErrCode.INVALID_ARGUMENT,
          message: 'SearchInbox before requires CreatedAt and Id',
        });
      }
      conditionParts.push({
        Or: [
          ['CreatedAt', '<', beforeAt],
          {
            And: [
              ['CreatedAt', '=', beforeAt],
              ['Id', '<', beforeId],
            ],
          },
        ],
      } as QueryCondition<Notification>);
    }
    const condition: QueryCondition<Notification> =
      conditionParts.length === 1 ? conditionParts[0] : { And: conditionParts };
    const searchOptions: SearchOptions<Notification> = {
      fields:
        options?.fields ??
        [
          'Id',
          'MessageId',
          'Model',
          'ResId',
          'AuthorUid',
          'BodyPreview',
          'IsRead',
          'Source',
          'CreatedAt',
        ],
      orderBy: [
        { field: 'CreatedAt', order: 'desc' },
        { field: 'Id', order: 'desc' },
      ],
    };
    if (options?.limit != null && options.limit > 0) {
      searchOptions.limit = Math.min(options.limit, SEARCH_INBOX_MAX_LIMIT);
    }
    return await this.Search(condition, searchOptions);
  }

  /**
   * Marks selected inbox rows read for the authenticated user.
   */
  public static async MarkRead(notificationIds: string[]): Promise<number> {
    const userId = resolveInboxUserId();
    const ids = (notificationIds || []).map(id => String(id || '').trim()).filter(Boolean);
    if (ids.length === 0) {
      throw newMessageError({ code: MessageErrCode.INVALID_ARGUMENT, message: 'MarkRead requires notification ids' });
    }

    const rows = await this.Search(
      {
        And: [
          ['UserId', '=', userId],
          ['Id', 'in', ids],
          ['IsRead', '=', false],
        ],
      },
      { fields: ['Id'], limit: ids.length }
    );
    const unreadIds = rows.map(row => String((row as Notification).Id || '').trim()).filter(Boolean);
    if (unreadIds.length === 0) return 0;
    const updated = await this.Update(
      {
        And: [
          ['UserId', '=', userId],
          ['Id', 'in', unreadIds],
          ['IsRead', '=', false],
        ],
      },
      { IsRead: true } as Partial<Updateable<Notification>>,
      ['Id']
    );
    return updated.length;
  }

  /**
   * Marks every unread inbox row read for the authenticated user.
   */
  public static async MarkAllRead(): Promise<number> {
    const userId = resolveInboxUserId();
    let updated = 0;
    let previousKey = '';
    for (let iteration = 0; iteration < markAllReadMaxIterations; iteration += 1) {
      const rows = await this.Search(
        {
          And: [
            ['UserId', '=', userId],
            ['IsRead', '=', false],
          ],
        },
        { fields: ['Id'], limit: markAllReadBatchSize }
      );
      if (rows.length === 0) return updated;
      const ids = rows.map(row => String((row as Notification).Id || '').trim()).filter(Boolean);
      if (ids.length === 0) return updated;
      const key = ids.join('\0');
      if (key === previousKey) return updated;
      previousKey = key;
      const batch = await this.Update(
        {
          And: [
            ['UserId', '=', userId],
            ['Id', 'in', ids],
            ['IsRead', '=', false],
          ],
        },
        { IsRead: true } as Partial<Updateable<Notification>>,
        ['Id']
      );
      const batchUpdated = batch.length;
      // Concurrent MarkRead may clear this batch; keep searching for remaining unread.
      if (batchUpdated === 0) continue;
      updated += batchUpdated;
    }
    return updated;
  }

  /**
   * Creates Notification rows for record followers and best-effort inbox tips.
   * Called from Message.Post after the Message row is authoritative.
   * Denormalized Model/ResId/AuthorUid/CompanyId/BodyPreview are copied from the Message row.
   * Not a gRPC surface (lowercase; in-process only).
   */
  static async fanOutForMessage(created: Partial<Message>): Promise<void> {
    const messageId = String(created.Id || '').trim();
    const model = String(created.Model || '').trim();
    const resId = String(created.ResId || '').trim();
    const authorUid = String(created.AuthorUid || '').trim();
    if (!messageId || !model || !resId) return;
    const bodyPreview = buildNotificationBodyPreview(created.Body);

    const followers = await Follower.sudo(
      () => Follower.SearchByRecord(model, resId, ['UserId', 'SubtypeId']),
      { hint: 'message.Notification.fanOut.searchFollowers' }
    );
    const discussionsId = await resolveDiscussionsSubtypeId();
    if (
      discussionsId == null &&
      followers.some(row => String((row as Follower).SubtypeId || '').trim() !== '')
    ) {
      // Fail-closed for typed followers; surface the missing bootstrap seed.
      console.warn(
        'message.Notification.fanOut: discussions subtype missing; skipping typed followers'
      );
    }
    const recipientIds = new Set<string>();
    for (const row of followers) {
      const uid = String((row as Follower).UserId || '').trim();
      if (!uid || uid === authorUid) continue;
      if (!followerMatchesDiscussions(row as Follower, discussionsId)) continue;
      recipientIds.add(uid);
    }
    if (recipientIds.size === 0) return;

    const companyId = created.CompanyId == null || created.CompanyId === '' ? null : String(created.CompanyId);
    const source = resolveNotificationSourceForModel(model);
    await this.sudo(
      () =>
        this.CreateMany(
          [...recipientIds].map(userId => ({
            UserId: userId,
            MessageId: messageId,
            Model: model,
            ResId: resId,
            AuthorUid: authorUid || null,
            BodyPreview: bodyPreview,
            CompanyId: companyId,
            IsRead: false,
            Source: source,
          })),
          ['Id', 'UserId', 'BodyPreview', 'Source']
        ),
      { hint: 'message.Notification.fanOut.create' }
    );

    await publishNotificationUserTips(recipientIds, (created as Message).CreatedAt);
  }
}
