// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Message from './models/message';
import Notification from './models/notification';

export type ThreadMessageSnap = {
  Id: string;
  CreatedAt?: unknown;
  AuthorUid?: string | null;
  Body?: string | null;
};

function asId(value: unknown): string {
  return String(value ?? '').trim();
}

/** Milliseconds for a stored CreatedAt value; 0 when the value cannot be ordered. */
export function messageTimeMs(value: unknown): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  const parsed = Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** True when `next` is the same message or later than `current` by CreatedAt, then Id. */
export function messageIsSameOrAfter(next: ThreadMessageSnap, current: ThreadMessageSnap): boolean {
  const delta = messageTimeMs(next.CreatedAt) - messageTimeMs(current.CreatedAt);
  if (delta !== 0) return delta > 0;
  return asId(next.Id) >= asId(current.Id);
}

/** Latest message on one polymorphic thread, or null when the thread is empty. */
export async function latestMessageOnRecord(model: string, resId: string): Promise<ThreadMessageSnap | null> {
  const rows = await Message.sudo(
    () =>
      Message.Search(
        { And: [['Model', '=', model], ['ResId', '=', resId]] },
        {
          fields: ['Id', 'CreatedAt', 'AuthorUid', 'Body'],
          limit: 1,
          orderBy: [
            { field: 'CreatedAt', order: 'desc' },
            { field: 'Id', order: 'desc' },
          ],
        }
      ),
    { hint: 'message.threadSeen.latest' }
  );
  const row = rows[0] as ThreadMessageSnap | undefined;
  const id = asId(row?.Id);
  if (!row || !id) return null;
  return { Id: id, CreatedAt: row.CreatedAt, AuthorUid: row.AuthorUid ?? null, Body: row.Body ?? null };
}

/** One message on a thread, or null when it does not belong to that Model/ResId. */
export async function messageOnRecord(
  model: string,
  resId: string,
  messageId: string
): Promise<ThreadMessageSnap | null> {
  let rows = await Message.Search(
    { And: [['Id', '=', messageId], ['Model', '=', model], ['ResId', '=', resId]] },
    { fields: ['Id', 'CreatedAt', 'AuthorUid', 'Body'], limit: 1 }
  );
  if (rows.length === 0) {
    rows = await Message.sudo(
      () =>
        Message.Search(
          { And: [['Id', '=', messageId], ['Model', '=', model], ['ResId', '=', resId]] },
          { fields: ['Id', 'CreatedAt', 'AuthorUid', 'Body'], limit: 1 }
        ),
      { hint: 'message.threadSeen.one' }
    );
  }
  const row = rows[0] as ThreadMessageSnap | undefined;
  const id = asId(row?.Id);
  if (!row || !id) return null;
  return { Id: id, CreatedAt: row.CreatedAt, AuthorUid: row.AuthorUid ?? null, Body: row.Body ?? null };
}

/** Messages on a thread, oldest first, capped for unread checks. */
export async function messagesOnRecord(model: string, resId: string): Promise<ThreadMessageSnap[]> {
  const rows = await Message.sudo(
    () =>
      Message.Search(
        { And: [['Model', '=', model], ['ResId', '=', resId]] },
        { fields: ['Id', 'CreatedAt', 'AuthorUid', 'Body'], limit: 200, orderBy: { field: 'CreatedAt', order: 'asc' } }
      ),
    { hint: 'message.threadSeen.list' }
  );
  return (rows as ThreadMessageSnap[]).map(row => ({
    Id: asId(row.Id),
    CreatedAt: row.CreatedAt,
    AuthorUid: row.AuthorUid ?? null,
    Body: row.Body ?? null,
  }));
}

/** Newest message on a thread that the given user did not author, or null when none exists. */
export async function latestOtherMessageOnRecord(
  model: string,
  resId: string,
  userId: string
): Promise<ThreadMessageSnap | null> {
  const rows = await Message.sudo(
    () =>
      Message.Search(
        {
          Or: [
            { And: [['Model', '=', model], ['ResId', '=', resId], ['AuthorUid', '!=', userId]] },
            { And: [['Model', '=', model], ['ResId', '=', resId], ['AuthorUid', '=', null]] },
          ],
        },
        {
          fields: ['Id', 'CreatedAt', 'AuthorUid', 'Body'],
          limit: 1,
          orderBy: [
            { field: 'CreatedAt', order: 'desc' },
            { field: 'Id', order: 'desc' },
          ],
        }
      ),
    { hint: 'message.threadSeen.latestOther' }
  );
  const row = rows[0] as ThreadMessageSnap | undefined;
  const id = asId(row?.Id);
  if (!row || !id) return null;
  return { Id: id, CreatedAt: row.CreatedAt, AuthorUid: row.AuthorUid ?? null, Body: row.Body ?? null };
}

/** Marks the user's unread notifications for one thread host as read. */
export async function markThreadNotificationsRead(userId: string, model: string, resId: string): Promise<void> {
  const uid = asId(userId);
  if (!uid || !model || !resId) return;
  await Notification.sudo(
    () =>
      Notification.Update(
        {
          And: [
            ['UserId', '=', uid],
            ['Model', '=', model],
            ['ResId', '=', resId],
            ['IsRead', '=', false],
          ],
        },
        { IsRead: true },
        ['Id']
      ),
    { hint: 'message.threadSeen.markNotifications' }
  );
}

/** True when the user still has an unread notification for this thread host. */
export async function hasUnreadThreadNotification(userId: string, model: string, resId: string): Promise<boolean> {
  const rows = await Notification.sudo(
    () =>
      Notification.Search(
        {
          And: [
            ['UserId', '=', userId],
            ['Model', '=', model],
            ['ResId', '=', resId],
            ['IsRead', '=', false],
          ],
        },
        { fields: ['Id'], limit: 1 }
      ),
    { hint: 'message.threadSeen.unreadNotification' }
  );
  return rows.length > 0;
}
