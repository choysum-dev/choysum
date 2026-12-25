// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import Message from '../models/message';
import Notification, { NOTIFICATION_CHANNEL_MODEL } from '../models/notification';

const NOTIFICATION_SOURCE_MIGRATION_VERSION = '0.0.0-20261212230000';
const USER_ID = 'usr_msg_src_backfill';

function registeredBackfill(): () => Promise<void> {
  const g = globalThis as any;
  const root = g.__choysum_hook_module_roots__?.message?.message || g.message?.message || {};
  const fn = root?.migration?.[NOTIFICATION_SOURCE_MIGRATION_VERSION]?.post?.notification_source_backfill;
  if (typeof fn !== 'function') {
    throw new Error('notification_source_backfill is not registered');
  }
  return fn as () => Promise<void>;
}

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  if (typeof xid === 'string' && xid.trim()) return xid.trim().slice(0, 20);
  return `${prefix}_${Date.now().toString(36)}`.slice(0, 20);
}

async function setSource(id: string, source: string | null): Promise<void> {
  const db = (globalThis as any).$choysum?.db;
  if (db?.execute == null) throw new Error('db.execute is required to stage Source values');
  await db.execute('UPDATE message_notification SET source = ? WHERE id = ?', JSON.stringify([source, id]));
}

async function withSchemaSetNotNull<T>(
  fn: (setCalls: string[]) => Promise<T>,
): Promise<T> {
  const prev = (globalThis as any).$choysum;
  const setCalls: string[] = [];
  (globalThis as any).$choysum = {
    ...(prev || {}),
    schema: {
      ...((prev || {}).schema || {}),
      setNotNull: (table: string, column: string) => setCalls.push(`${table}.${column}`),
    },
  };
  try {
    return await fn(setCalls);
  } finally {
    (globalThis as any).$choysum = prev;
  }
}

test('notification_source_backfill fills Source and pages through a full Search window', async () => {
  const jsCtx = ((globalThis as any).$choysum.request.context ||= {});
  jsCtx.identity = { ...(jsCtx.identity || {}), userId: USER_ID };
  jsCtx.req = { ...(jsCtx.req || {}), fieldRuleMode: 'skip', recordRuleMode: 'allowlist' };

  await withPermissionGraphBypass(async () => {
    const message = await Message.Create(
      {
        Type: 'comment',
        Body: 'source backfill',
        Model: 'partner.Partner',
        ResId: uid('res'),
      } as any,
      ['Id'] as any,
    );
    const messageId = String((message as any)?.Id || '').trim();
    const ids: string[] = [];
    for (let i = 0; i < 201; i++) {
      const row = await Notification.Create(
        {
          UserId: USER_ID,
          MessageId: messageId,
          Model: i === 0 ? NOTIFICATION_CHANNEL_MODEL : 'partner.Partner',
          ResId: uid('res'),
          Source: 'comment',
          IsRead: false,
        } as any,
        ['Id'] as any,
      );
      ids.push(String((row as any)?.Id || ''));
    }
    await setSource(ids[0], 'comment');
    await setSource(ids[1], null);

    await withSchemaSetNotNull(async (setCalls) => {
      await registeredBackfill()();
      const first = await Notification.Browse(ids[0], ['Id', 'Source'] as any);
      const second = await Notification.Browse(ids[1], ['Id', 'Source'] as any);
      const matched = await Notification.Browse(ids[2], ['Id', 'Source'] as any);
      expect(String((first as any)?.Source || '')).toBe('chat');
      expect(String((second as any)?.Source || '')).toBe('comment');
      expect(String((matched as any)?.Source || '')).toBe('comment');
      expect(setCalls).toEqual(['message_notification.source']);
    });
  });
});

test('notification_source_backfill refuses setNotNull when a blank Source remains', async () => {
  const jsCtx = ((globalThis as any).$choysum.request.context ||= {});
  jsCtx.identity = { ...(jsCtx.identity || {}), userId: USER_ID };
  jsCtx.req = { ...(jsCtx.req || {}), fieldRuleMode: 'skip', recordRuleMode: 'allowlist' };
  await withPermissionGraphBypass(async () => {
    const row = await Notification.Create(
      {
        UserId: USER_ID,
        MessageId: uid('msg'),
        Model: 'partner.Partner',
        ResId: uid('res'),
        Source: 'comment',
        IsRead: false,
      } as any,
      ['Id'] as any,
    );
    const id = String((row as any)?.Id || '');
    await setSource(id, '');
    const db = (globalThis as any).$choysum.db;
    const originalExecute = db.execute.bind(db);
    db.execute = async (sql: string, params?: string) => {
      const result = await originalExecute(sql, params);
      const text = String(sql || '').toLowerCase();
      if (text.includes('update') && text.includes('message_notification') && text.includes('"source"')) {
        await originalExecute(
          'UPDATE message_notification SET source = ? WHERE id = ?',
          JSON.stringify(['', id]),
        );
      }
      return result;
    };
    let threw = false;
    try {
      await withSchemaSetNotNull(async () => {
        await registeredBackfill()();
      });
    } catch (err) {
      threw = String(err).includes('refusing setNotNull');
    } finally {
      db.execute = originalExecute;
      await setSource(id, 'comment');
    }
    expect(threw).toBe(true);
  });
});

test('notification_source_backfill requires schema.setNotNull', async () => {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), schema: {} };
  let threw = false;
  try {
    await registeredBackfill()();
  } catch (err) {
    threw = String(err).includes('setNotNull');
  } finally {
    (globalThis as any).$choysum = prev;
  }
  expect(threw).toBe(true);
});
