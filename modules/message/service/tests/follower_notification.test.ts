// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Message, {
  TOPIC_MESSAGE_NOTIFICATION_USER,
  TOPIC_MESSAGE_THREAD_CHANGED,
  __setMessagePublishTipForTest,
} from '../models/message';
import Follower, { __setMessageFollowTargetAuthForTest, __setMessageFollowDialForTest } from '../models/follower';
import Notification, {
  NOTIFICATION_BODY_PREVIEW_MAX,
  NOTIFICATION_CHANNEL_MODEL,
  buildNotificationBodyPreview,
  normalizeNotificationSource,
  __setDiscussionsSubtypeIdForTest,
  __setNotificationMarkAllReadBatchSizeForTest,
  __setNotificationMarkAllReadMaxIterationsForTest,
} from '../models/notification';
import MessageSubtype, { MESSAGE_SUBTYPE_DISCUSSIONS } from '../models/message_subtype';
import { MessageErrCode, isMessageError } from '../error';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const AUTHOR_USER_ID = 'usr_msg_author______';
const FOLLOWER_USER_ID = 'usr_msg_follower____';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  if (typeof xid === 'string' && xid.trim()) {
    return xid.trim().slice(0, 20);
  }
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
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

const MESSAGE_RECORD_RULES = [
  'message.Message:read',
  'message.Message:write',
  'message.Message:create',
  'message.Message:delete',
  'Message:read',
  'Message:write',
  'Message:create',
  'Message:delete',
  'message.Follower:read',
  'message.Follower:write',
  'message.Follower:create',
  'message.Follower:delete',
  'Follower:read',
  'Follower:write',
  'Follower:create',
  'Follower:delete',
  'message.Notification:read',
  'message.Notification:write',
  'message.Notification:create',
  'message.Notification:delete',
  'Notification:read',
  'Notification:write',
  'Notification:create',
  'Notification:delete',
  'message.MessageSubtype:read',
  'message.MessageSubtype:write',
  'message.MessageSubtype:create',
  'message.MessageSubtype:delete',
  'MessageSubtype:read',
  'MessageSubtype:write',
  'MessageSubtype:create',
  'MessageSubtype:delete',
];

function resetRequestContext(userId: string): void {
  const jsCtx = ensureRequestContext();
  jsCtx.ctx = {};
  jsCtx.req = {
    depth: 0,
    companyMode: 'skip',
    fieldRuleMode: 'skip',
    recordRuleMode: 'allowlist',
    recordRuleAllow: MESSAGE_RECORD_RULES,
  };
  jsCtx.identity = { userId };
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

async function withMessageScope<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  resetRequestContext(userId);
  __setMessageFollowTargetAuthForTest(async () => undefined);
  try {
    return await fn();
  } finally {
    __setMessageFollowTargetAuthForTest(undefined);
    __setMessageFollowDialForTest(undefined);
    __setNotificationMarkAllReadBatchSizeForTest(undefined);
    __setNotificationMarkAllReadMaxIterationsForTest(undefined);
    __setDiscussionsSubtypeIdForTest(undefined);
  }
}

test('message.Follower: Follow is idempotent and Unfollow removes the row', async () => {
  await withMessageScope(AUTHOR_USER_ID, async () => {
    const model = 'partner.Partner';
    const resId = uid('res');

    const first = await Follower.Follow({ Model: model, ResId: resId });
    const second = await Follower.Follow({ Model: model, ResId: resId });
    expect(String((first as any).Id)).toBe(String((second as any).Id));
    const userOnly = await Follower.Follow({ Model: model, ResId: resId }, ['UserId']);
    expect(String((userOnly as any).UserId)).toBe(AUTHOR_USER_ID);
    expect((userOnly as any).Id).toBeUndefined();
    expect((userOnly as any).SubtypeId).toBeUndefined();
    expect((userOnly as any).CompanyId).toBeUndefined();

    const rows = await Follower.SearchByRecord(model, resId, ['UserId']);
    expect(rows).toHaveLength(1);
    expect(String(rows[0].UserId)).toBe(AUTHOR_USER_ID);

    const deleted = await Follower.Unfollow({ Model: model, ResId: resId });
    expect(deleted).toBe(1);
    expect(await Follower.SearchByRecord(model, resId, ['Id'])).toHaveLength(0);

    const restored = await Follower.Follow({ Model: model, ResId: resId });
    expect(String((restored as any).Id)).toBe(String((first as any).Id));
    expect(await Follower.SearchByRecord(model, resId, ['Id'])).toHaveLength(1);

    const other = await MessageSubtype.Create(
      {
        InternalName: `follow_${uid('st')}`,
        Name: 'Follow subtype',
        Description: null,
      } as any,
      ['Id'] as any
    );
    const subtypeId = String((other as any).Id);
    const retargeted = await Follower.Follow({ Model: model, ResId: resId, SubtypeId: subtypeId }, [
      'Id',
      'SubtypeId',
    ]);
    expect(String((retargeted as any).Id)).toBe(String((first as any).Id));
    expect(String((retargeted as any).SubtypeId)).toBe(subtypeId);
    const again = await Follower.Follow({ Model: model, ResId: resId, SubtypeId: subtypeId }, ['Id', 'SubtypeId']);
    expect(String((again as any).Id)).toBe(String((first as any).Id));
    expect(String((again as any).SubtypeId)).toBe(subtypeId);
    const star = await Follower.Follow({ Model: model, ResId: resId, SubtypeId: subtypeId }, ['*']);
    expect(String((star as any).Id)).toBe(String((first as any).Id));
  });
});

test('message.Follower: Follow denies when target record is unreadable', async () => {
  await withMessageScope(AUTHOR_USER_ID, async () => {
    __setMessageFollowTargetAuthForTest(null);
    let err: unknown;
    try {
      await Follower.Follow({ Model: 'partner.Partner', ResId: uid('res') });
    } catch (e) {
      err = e;
    }
    expect(isMessageError(err)).toBe(true);
    expect((err as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

    let searchErr: unknown;
    try {
      await Follower.SearchByRecord('partner.Partner', uid('res'), ['UserId']);
    } catch (e) {
      searchErr = e;
    }
    expect(isMessageError(searchErr)).toBe(true);
    expect((searchErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
  });
});

test('message.Message: Post fans out Notification and inbox tip to followers', async () => {
  const published: any[] = [];
  __setMessagePublishTipForTest(event => {
    published.push(event);
  });
  try {
    const model = 'partner.Partner';
    const resId = uid('res');

    await withMessageScope(FOLLOWER_USER_ID, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });

    let createdId = '';
    await withMessageScope(AUTHOR_USER_ID, async () => {
      const created = await Message.Post({ Model: model, ResId: resId, Body: 'hello followers' });
      createdId = String((created as any).Id);
      expect(createdId).not.toBe('');
      expect(await Notification.SearchInbox()).toHaveLength(0);
    });

    await withMessageScope(FOLLOWER_USER_ID, async () => {
      const inbox = await Notification.SearchInbox({ unreadOnly: true });
      expect(inbox).toHaveLength(1);
      expect(String(inbox[0].MessageId)).toBe(createdId);
      expect(String(inbox[0].Model)).toBe(model);
      expect(String(inbox[0].ResId)).toBe(resId);
      expect(inbox[0].IsRead).toBe(false);
      expect(String(inbox[0].AuthorUid)).toBe(AUTHOR_USER_ID);
      expect(inbox[0].Source).toBe('comment');

      const threadTips = published.filter(item => item.topic === TOPIC_MESSAGE_THREAD_CHANGED);
      const inboxTips = published.filter(item => item.topic === TOPIC_MESSAGE_NOTIFICATION_USER);
      expect(threadTips).toHaveLength(1);
      expect(inboxTips).toHaveLength(1);
      expect(inboxTips[0].payload.userId).toBe(FOLLOWER_USER_ID);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Message: Post does not notify the author follower', async () => {
  __setMessagePublishTipForTest(() => undefined);

  const model = 'partner.Partner';
  const resId = uid('res');

  await withMessageScope(AUTHOR_USER_ID, async () => {
    await Follower.Follow({ Model: model, ResId: resId });
    await Message.Post({ Model: model, ResId: resId, Body: 'self follow' });
    expect(await Notification.SearchInbox()).toHaveLength(0);
  });
});

test('message.Notification: fan-out denorm fields match source Message', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    const companyId = 'cmp_message_denorm__';
    const body = 'denorm contract';

    await withMessageScope(FOLLOWER_USER_ID, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });

    let messageRow: Partial<Message> = {};
    await withMessageScope(AUTHOR_USER_ID, async () => {
      // CompanyId is stamped from the session active company (not the Post payload).
      const jsCtx = ensureRequestContext();
      jsCtx.ctx = { activeCompanyId: companyId, enabledCompanyIds: [companyId] };
      delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
      delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
      messageRow = await Message.Post(
        {
          Model: model,
          ResId: resId,
          Body: body,
        },
        ['Id', 'Model', 'ResId', 'AuthorUid', 'CompanyId', 'Body']
      );
      expect(String(messageRow.Id || '')).not.toBe('');
      expect(String(messageRow.CompanyId || '')).toBe(companyId);
    });

    await withMessageScope(FOLLOWER_USER_ID, async () => {
      const rows = await Notification.Search(
        {
          And: [
            ['UserId', '=', FOLLOWER_USER_ID],
            ['MessageId', '=', String(messageRow.Id)],
          ],
        },
        {
          fields: ['Id', 'MessageId', 'Model', 'ResId', 'AuthorUid', 'BodyPreview', 'CompanyId', 'IsRead', 'Source'],
          limit: 2,
        }
      );
      expect(rows).toHaveLength(1);
      const note = rows[0];
      expect(String(note.MessageId)).toBe(String(messageRow.Id));
      expect(String(note.Model)).toBe(String(messageRow.Model));
      expect(String(note.ResId)).toBe(String(messageRow.ResId));
      expect(String(note.AuthorUid)).toBe(String(messageRow.AuthorUid));
      expect(String(note.BodyPreview || '')).toBe(body);
      expect(String(note.CompanyId)).toBe(String(messageRow.CompanyId));
      expect(note.IsRead).toBe(false);
      expect(note.Source).toBe('comment');
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Notification: SearchInbox source filter, before keyset, and Source fan-out', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    const inboxUserId = 'usr_msg_inbox_src___';

    await withMessageScope(inboxUserId, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });

    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({ Model: model, ResId: resId, Body: 'page-one' });
      await Message.Post({ Model: model, ResId: resId, Body: 'page-two' });
      await Message.Post({ Model: model, ResId: resId, Body: 'page-three' });

      const origFollowSearch = Follower.SearchByRecord;
      (Follower as any).SearchByRecord = async () => [{ UserId: inboxUserId, SubtypeId: '' }];
      try {
        await Notification.fanOutForMessage({
          Id: uid('msg'),
          Model: NOTIFICATION_CHANNEL_MODEL,
          ResId: uid('chn'),
          AuthorUid: AUTHOR_USER_ID,
          Body: 'channel ping',
        } as any);
      } finally {
        (Follower as any).SearchByRecord = origFollowSearch;
      }
    });

    await withMessageScope(inboxUserId, async () => {
      const onThread = (row: Partial<Notification>) =>
        String(row.Model) === model && String(row.ResId) === resId;
      const comments = (await Notification.SearchInbox({ source: 'comment' })).filter(onThread);
      expect(comments).toHaveLength(3);
      expect(comments.every(row => row.Source === 'comment')).toBe(true);
      const chats = (await Notification.SearchInbox({ source: 'chat' })).filter(
        row => String(row.BodyPreview || '') === 'channel ping'
      );
      expect(chats).toHaveLength(1);
      expect(chats[0].Source).toBe('chat');

      // Dedicated inbox user: comment rows for this thread are the full comment inbox.
      const page1 = await Notification.SearchInbox({ source: 'comment', limit: 2 });
      expect(page1.filter(onThread)).toHaveLength(2);
      expect(page1).toHaveLength(2);
      const cursor = page1[page1.length - 1];
      const cursorAt = cursor.CreatedAt as string | Date;
      const cursorId = String(cursor.Id);
      const page2 = await Notification.SearchInbox({
        source: 'comment',
        limit: 2,
        before: { CreatedAt: cursorAt, Id: cursorId },
      });
      expect(page2.filter(onThread)).toHaveLength(1);
      expect(page2).toHaveLength(1);
      expect(page1.some(row => String(row.Id) === String(page2[0].Id))).toBe(false);
      const cursorMs = new Date(cursorAt as string | number | Date).getTime();
      for (const row of page2) {
        const rowMs = new Date(row.CreatedAt as string | number | Date).getTime();
        const beforeCursor =
          rowMs < cursorMs || (rowMs === cursorMs && String(row.Id) < cursorId);
        expect(beforeCursor).toBe(true);
      }

      let badBefore: unknown;
      try {
        await Notification.SearchInbox({ before: { CreatedAt: '', Id: '' } });
      } catch (e) {
        badBefore = e;
      }
      expect(isMessageError(badBefore)).toBe(true);
      expect((badBefore as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

      let badSource: unknown;
      try {
        await Notification.SearchInbox({ source: 'mentions' as any });
      } catch (e) {
        badSource = e;
      }
      expect(isMessageError(badSource)).toBe(true);
      expect((badSource as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
    });

    expect(normalizeNotificationSource('chat')).toBe('chat');
    expect(normalizeNotificationSource(undefined)).toBe('comment');
    let badNormalize: unknown;
    try {
      normalizeNotificationSource('mentions');
    } catch (e) {
      badNormalize = e;
    }
    expect(isMessageError(badNormalize)).toBe(true);
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Notification: buildNotificationBodyPreview truncates and collapses whitespace', () => {
  expect(buildNotificationBodyPreview(null)).toBeNull();
  expect(buildNotificationBodyPreview('   ')).toBeNull();
  expect(buildNotificationBodyPreview('hello\n\nworld')).toBe('hello world');
  const long = `${'HEAD'.padEnd(180, 'a')}${'TAIL'.padStart(70, 'z')}`;
  const preview = buildNotificationBodyPreview(long, 200);
  expect(preview).toBe(`${'HEAD'.padEnd(180, 'a')}${'z'.repeat(19)}…`);
  expect(preview!.startsWith('HEAD')).toBe(true);
  expect(preview!.includes('TAIL')).toBe(false);
  expect(preview!.endsWith('…')).toBe(true);
  // maxLen < 2 falls back to the default limit instead of returning only "…".
  expect(buildNotificationBodyPreview('abcdef', 1)).toBe('abcdef');
  // Exported helper never exceeds the BodyPreview column size.
  const huge = 'y'.repeat(NOTIFICATION_BODY_PREVIEW_MAX + 50);
  const clamped = buildNotificationBodyPreview(huge, NOTIFICATION_BODY_PREVIEW_MAX + 100);
  expect(clamped!.length).toBe(NOTIFICATION_BODY_PREVIEW_MAX);
  expect(clamped!.endsWith('…')).toBe(true);
});

test('message.Follower: SearchByRecord returns all followers for a record', async () => {
  const model = 'partner.Partner';
  const resId = uid('res');
  const otherId = 'usr_msg_other_______';

  await withMessageScope(AUTHOR_USER_ID, async () => {
    await Follower.Follow({ Model: model, ResId: resId });
  });
  await withMessageScope(FOLLOWER_USER_ID, async () => {
    await Follower.Follow({ Model: model, ResId: resId });
  });
  await withMessageScope(otherId, async () => {
    const rows = await Follower.SearchByRecord(model, resId, ['UserId']);
    expect(rows).toHaveLength(2);
    const users = new Set(rows.map(r => String(r.UserId || '')));
    expect(users.has(AUTHOR_USER_ID)).toBe(true);
    expect(users.has(FOLLOWER_USER_ID)).toBe(true);
  });
});

test('message.Notification: MarkRead and MarkAllRead update inbox rows', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    const readerId = 'usr_msg_reader______';

    await withMessageScope(readerId, async () => {
      await Notification.MarkAllRead();
      await Follower.Follow({ Model: model, ResId: resId });
    });

    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({ Model: model, ResId: resId, Body: 'notify me' });
    });

    await withMessageScope(readerId, async () => {
      const unread = await Notification.SearchInbox({ unreadOnly: true, fields: ['Id', 'IsRead'] });
      expect(unread).toHaveLength(1);
      const id = String(unread[0].Id);
      expect(await Notification.MarkRead([id])).toBe(1);
      expect(await Notification.SearchInbox({ unreadOnly: true })).toHaveLength(0);
    });

    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({ Model: model, ResId: resId, Body: 'second ping' });
    });

    await withMessageScope(readerId, async () => {
      expect(await Notification.SearchInbox({ unreadOnly: true })).toHaveLength(1);
      expect(await Notification.MarkAllRead()).toBe(1);
      expect(await Notification.SearchInbox({ unreadOnly: true })).toHaveLength(0);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Notification: SearchInbox requires identity', async () => {
  await withMessageScope(AUTHOR_USER_ID, async () => {
    ensureRequestContext().identity = {};
    let err: unknown;
    try {
      await Notification.SearchInbox();
    } catch (e) {
      err = e;
    }
    expect(isMessageError(err)).toBe(true);
    expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
  });
});

test('message.Notification: MarkAllRead continues past the first Search batch', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    const readerId = 'usr_msg_batch________';

    await withMessageScope(readerId, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });

    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({ Model: model, ResId: resId, Body: 'batch-1' });
      await Message.Post({ Model: model, ResId: resId, Body: 'batch-2' });
      await Message.Post({ Model: model, ResId: resId, Body: 'batch-3' });
    });

    await withMessageScope(readerId, async () => {
      __setNotificationMarkAllReadBatchSizeForTest(2);
      expect(await Notification.SearchInbox({ unreadOnly: true })).toHaveLength(3);
      expect(await Notification.MarkAllRead()).toBe(3);
      expect(await Notification.SearchInbox({ unreadOnly: true })).toHaveLength(0);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Notification: fan-out skips followers subscribed to a non-discussions subtype', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    const skippedId = 'usr_msg_skipped_____';
    const includedId = 'usr_msg_included____';
    const typedId = 'usr_msg_typed_______';

    let otherSubtypeId = '';
    await withMessageScope(AUTHOR_USER_ID, async () => {
      const other = await MessageSubtype.Create(
        {
          InternalName: `other_${uid('st')}`,
          Name: 'Other',
          Description: null,
        } as any,
        ['Id'] as any
      );
      otherSubtypeId = String((other as any).Id);
    });

    await withMessageScope(skippedId, async () => {
      await Follower.Follow({ Model: model, ResId: resId, SubtypeId: otherSubtypeId });
    });
    await withMessageScope(includedId, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });

    let discussionsId = '';
    await withMessageScope(AUTHOR_USER_ID, async () => {
      const discussions = await MessageSubtype.Search(['InternalName', '=', MESSAGE_SUBTYPE_DISCUSSIONS], {
        fields: ['Id'],
        limit: 1,
      });
      if (discussions.length === 0) {
        const created = await MessageSubtype.Create(
          {
            InternalName: MESSAGE_SUBTYPE_DISCUSSIONS,
            Name: 'Discussions',
            Description: null,
          } as any,
          ['Id'] as any
        );
        discussionsId = String((created as any).Id);
      } else {
        discussionsId = String((discussions[0] as any).Id);
      }
    });

    await withMessageScope(typedId, async () => {
      await Follower.Follow({ Model: model, ResId: resId, SubtypeId: discussionsId });
    });

    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({ Model: model, ResId: resId, Body: 'subtype filter' }, ['Body']);
    });

    await withMessageScope(skippedId, async () => {
      expect(await Notification.SearchInbox()).toHaveLength(0);
    });
    await withMessageScope(includedId, async () => {
      const inbox = await Notification.SearchInbox();
      expect(inbox).toHaveLength(1);
      expect(String(inbox[0].AuthorUid)).toBe(AUTHOR_USER_ID);
    });
    await withMessageScope(typedId, async () => {
      expect(await Notification.SearchInbox()).toHaveLength(1);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Notification: fan-out skips typed followers when discussions subtype is missing', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    const typedId = 'usr_msg_nosubtype____';
    const openId = 'usr_msg_open_________';

    let otherSubtypeId = '';
    await withMessageScope(AUTHOR_USER_ID, async () => {
      const other = await MessageSubtype.Create(
        {
          InternalName: `other_${uid('st')}`,
          Name: 'Other missing-discussions',
          Description: null,
        } as any,
        ['Id'] as any
      );
      otherSubtypeId = String((other as any).Id);
    });

    await withMessageScope(typedId, async () => {
      await Follower.Follow({ Model: model, ResId: resId, SubtypeId: otherSubtypeId });
    });
    await withMessageScope(openId, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });

    __setDiscussionsSubtypeIdForTest(null);
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = ((...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    }) as typeof console.warn;
    try {
      await withMessageScope(AUTHOR_USER_ID, async () => {
        await Message.Post({ Model: model, ResId: resId, Body: 'no discussions seed' }, ['Body']);
      });

      await withMessageScope(typedId, async () => {
        expect(await Notification.SearchInbox()).toHaveLength(0);
      });
      await withMessageScope(openId, async () => {
        expect(await Notification.SearchInbox()).toHaveLength(1);
      });
      expect(warnings.some(msg => msg.includes('discussions subtype missing'))).toBe(true);
    } finally {
      console.warn = origWarn;
      __setDiscussionsSubtypeIdForTest(undefined);
    }
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Follower: Follow and Unfollow validate payload and identity', async () => {
  await withMessageScope(AUTHOR_USER_ID, async () => {
    async function expectInvalid(fn: () => Promise<unknown>): Promise<void> {
      let err: unknown;
      try {
        await fn();
      } catch (e) {
        err = e;
      }
      expect(isMessageError(err)).toBe(true);
      expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
    }

    await expectInvalid(() => Follower.Follow(null as any));
    await expectInvalid(() => Follower.Follow({ Model: '', ResId: uid('res') }));
    await expectInvalid(() => Follower.Follow({ Model: 'partner.Partner', ResId: '' }));
    await expectInvalid(() =>
      Follower.Follow({ Model: 'partner.Partner', ResId: uid('res'), UserId: AUTHOR_USER_ID } as any)
    );
    await expectInvalid(() =>
      Follower.Follow({ Model: 'partner.Partner', ResId: uid('res'), CompanyId: 'cmp_x' } as any)
    );
    await expectInvalid(() => Follower.Unfollow(null as any));
    await expectInvalid(() => Follower.Unfollow({ Model: '', ResId: uid('res') }));
    await expectInvalid(() => Follower.Unfollow({ Model: 'partner.Partner', ResId: '' }));
    await expectInvalid(() =>
      Follower.Unfollow({ Model: 'partner.Partner', ResId: uid('res'), UserId: AUTHOR_USER_ID } as any)
    );
    await expectInvalid(() => Follower.SearchByRecord('', ''));
    await expectInvalid(() => Follower.SearchByRecord('partner.Partner', '   '));

    ensureRequestContext().identity = {};
    await expectInvalid(() => Follower.Follow({ Model: 'partner.Partner', ResId: uid('res') }));
    await expectInvalid(() => Follower.Unfollow({ Model: 'partner.Partner', ResId: uid('res') }));
  });
});

test('message.Follower: Follow uses live target Search and session user/company', async () => {
  await withMessageScope(AUTHOR_USER_ID, async () => {
    const companyId = 'cmp_message_fixture_';
    const jsCtx = ensureRequestContext();
    jsCtx.ctx = { activeCompanyId: companyId, enabledCompanyIds: [companyId] };
    delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
    delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];

    const created = await Message.Post({
      Model: 'partner.Partner',
      ResId: uid('res'),
      Body: 'own thread',
    });
    const messageId = String((created as any).Id);
    __setMessageFollowTargetAuthForTest(undefined);

    const followed = await Follower.Follow(
      {
        Model: 'message.Message',
        ResId: messageId,
        SubtypeId: '',
      },
      ['Id', 'UserId', 'CompanyId']
    );
    expect(String((followed as any).UserId)).toBe(AUTHOR_USER_ID);
    expect(String((followed as any).CompanyId)).toBe(companyId);

    let missingErr: unknown;
    try {
      await Follower.Follow({ Model: 'message.Message', ResId: uid('res') });
    } catch (e) {
      missingErr = e;
    }
    expect((missingErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

    let unknownErr: unknown;
    try {
      await Follower.Follow({ Model: 'missing.NoSuchModel', ResId: uid('res') });
    } catch (e) {
      unknownErr = e;
    }
    expect((unknownErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

    __setMessageFollowTargetAuthForTest(undefined);
    __setMessageFollowDialForTest(() => ({} as any));
    let noSearchErr: unknown;
    try {
      await Follower.Follow({ Model: 'partner.Partner', ResId: uid('res') });
    } catch (e) {
      noSearchErr = e;
    }
    expect((noSearchErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

    __setMessageFollowDialForTest(
      () =>
        ({
          Search: async () => {
            throw { code: MessageErrCode.PERMISSION_DENIED, message: 'denied' };
          },
        }) as any
    );
    let rethrowErr: unknown;
    try {
      await Follower.Follow({ Model: 'partner.Partner', ResId: uid('res') });
    } catch (e) {
      rethrowErr = e;
    }
    expect((rethrowErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

    __setMessageFollowDialForTest(
      () =>
        ({
          Search: async () => {
            throw new Error('dial boom');
          },
        }) as any
    );
    let boomErr: unknown;
    try {
      await Follower.Follow({ Model: 'partner.Partner', ResId: uid('res') });
    } catch (e) {
      boomErr = e;
    }
    expect((boomErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);

    __setMessageFollowDialForTest(() => ({ Search: async () => [{ Id: 'ok' }] }) as any);
    const viaDial = await Follower.Follow({ Model: 'partner.Partner', ResId: uid('okrow') });
    expect(String((viaDial as any).Id || '')).not.toBe('');
  });
});

test('message.Follower: Follow recovers unique conflicts and skips blank Unfollow ids', async () => {
  await withMessageScope(AUTHOR_USER_ID, async () => {
    const model = 'partner.Partner';
    const resId = uid('res');
    const created = await Follower.Follow({ Model: model, ResId: resId });

    const origCreate = Follower.Create;
    const origSearch = Follower.Search;
    let searchCalls = 0;
    (Follower as any).Search = async function (this: any, ...args: any[]) {
      searchCalls += 1;
      if (searchCalls === 1) return [];
      return (origSearch as any).apply(this, args);
    };
    (Follower as any).Create = async () => {
      throw new Error('UNIQUE constraint failed: uidx_message_follower_record_user');
    };
    try {
      const raced = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((raced as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }

    await Follower.Unfollow({ Model: model, ResId: resId });
    searchCalls = 0;
    (Follower as any).Search = async function (this: any, ...args: any[]) {
      searchCalls += 1;
      if (searchCalls === 1) return [];
      return (origSearch as any).apply(this, args);
    };
    (Follower as any).Create = async () => {
      throw { message: 'duplicate key value violates unique constraint' };
    };
    try {
      const restored = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((restored as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }

    (Follower as any).Create = async () => {
      throw new Error('not a unique failure');
    };
    (Follower as any).Search = async () => [];
    let nonUniqueErr: unknown;
    try {
      await Follower.Follow({ Model: model, ResId: uid('res2') });
    } catch (e) {
      nonUniqueErr = e;
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }
    expect(String((nonUniqueErr as any).message || '')).toMatch(/not a unique failure/);

    (Follower as any).Search = async () => [];
    (Follower as any).Create = async () => {
      throw 'UNIQUE constraint failed';
    };
    let missingRaceErr: unknown;
    try {
      await Follower.Follow({ Model: model, ResId: uid('res3') });
    } catch (e) {
      missingRaceErr = e;
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }
    expect(String(missingRaceErr || '')).toMatch(/UNIQUE constraint failed/);

    searchCalls = 0;
    (Follower as any).Search = async function (this: any, ...args: any[]) {
      searchCalls += 1;
      if (searchCalls === 1) return [];
      return (origSearch as any).apply(this, args);
    };
    (Follower as any).Create = async () => {
      throw new Error("Duplicate entry 'x' for key 'uidx_message_follower_record_user'");
    };
    try {
      const mysqlRaced = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((mysqlRaced as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }

    (Follower as any).Search = async () => [{ Id: '', DeletedAt: new Date() }];
    let blankIdErr: unknown;
    try {
      await Follower.Follow({ Model: model, ResId: uid('resBlank') }, ['UserId']);
    } catch (e) {
      blankIdErr = e;
    } finally {
      (Follower as any).Search = origSearch;
    }
    expect((blankIdErr as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

    (Follower as any).Search = async () => [
      { Id: String((created as any).Id), SubtypeId: '', CompanyId: '  ', DeletedAt: null },
    ];
    try {
      const blankSubtype = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((blankSubtype as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origSearch;
    }

    (Follower as any).Search = async () => [{ Id: String((created as any).Id), UserId: AUTHOR_USER_ID }];
    try {
      const projected = await Follower.Follow({ Model: model, ResId: resId }, ['SubtypeId']);
      expect((projected as any).SubtypeId).toBeUndefined();
      expect((projected as any).Id).toBeUndefined();
    } finally {
      (Follower as any).Search = origSearch;
    }

    const origUnfollowSearch = Follower.Search;
    (Follower as any).Search = async () => [{ Id: '  ' }, { Id: '' }];
    try {
      expect(await Follower.Unfollow({ Model: model, ResId: resId })).toBe(0);
    } finally {
      (Follower as any).Search = origUnfollowSearch;
    }

    (Follower as any).Search = async () => [
      { Id: String((created as any).Id), DeletedAt: new Date('not-a-date') },
    ];
    try {
      const invalidDate = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((invalidDate as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origUnfollowSearch;
    }

    (Follower as any).Search = async () => [{ Id: String((created as any).Id), DeletedAt: '' }];
    try {
      const emptyDeleted = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((emptyDeleted as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origUnfollowSearch;
    }

    (Follower as any).Search = async () => [{ Id: String((created as any).Id), DeletedAt: Date.now() }];
    try {
      const numericDeleted = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((numericDeleted as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origUnfollowSearch;
    }

    searchCalls = 0;
    (Follower as any).Search = async () => {
      searchCalls += 1;
      if (searchCalls === 1) return [];
      return [{ Id: String((created as any).Id), DeletedAt: new Date() }];
    };
    (Follower as any).Create = async () => {
      throw { message: 'duplicate key' };
    };
    try {
      const racedDeleted = await Follower.Follow({ Model: model, ResId: resId });
      expect(String((racedDeleted as any).Id)).toBe(String((created as any).Id));
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }

    (Follower as any).Search = async () => [];
    (Follower as any).Create = async () => {
      throw { code: 'x' };
    };
    let objectNoMessageErr: unknown;
    try {
      await Follower.Follow({ Model: model, ResId: uid('res4') });
    } catch (e) {
      objectNoMessageErr = e;
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }
    expect((objectNoMessageErr as any).code).toBe('x');

    (Follower as any).Search = async () => [];
    (Follower as any).Create = async () => {
      throw null;
    };
    let nullUniqueErr: unknown;
    try {
      await Follower.Follow({ Model: model, ResId: uid('res5') });
    } catch (e) {
      nullUniqueErr = e;
    } finally {
      (Follower as any).Search = origSearch;
      (Follower as any).Create = origCreate;
    }
    expect(nullUniqueErr).toBeNull();

    __setMessageFollowTargetAuthForTest(undefined);
    __setMessageFollowDialForTest(() => null as any);
    let nullDialErr: unknown;
    try {
      await Follower.Follow({ Model: 'partner.Partner', ResId: uid('res6') });
    } catch (e) {
      nullDialErr = e;
    } finally {
      __setMessageFollowDialForTest(undefined);
    }
    expect((nullDialErr as any).code).toBe(MessageErrCode.PERMISSION_DENIED);
  });
});

test('message.Notification: MarkRead/SearchInbox/FanOut cover remaining branches', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    await Notification.fanOutForMessage({});
    await Notification.fanOutForMessage({ Id: 'm1', Model: '', ResId: 'r1' } as any);
    await Notification.fanOutForMessage({ Id: 'm1', Model: 'partner.Partner', ResId: '' } as any);

    const model = 'partner.Partner';
    const resId = uid('res');
    const readerId = 'usr_msg_inbox_______';

    await withMessageScope(readerId, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });

    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({
        Model: model,
        ResId: resId,
        Body: 'company empty',
      });
      await Message.Post({ Model: model, ResId: resId, Body: 'second for limit' });
    });

    await withMessageScope(readerId, async () => {
      const limited = await Notification.SearchInbox({ limit: 1 });
      expect(limited).toHaveLength(1);
      const unlimitedZero = await Notification.SearchInbox({ limit: 0 });
      expect(unlimitedZero.length).toBeGreaterThanOrEqual(2);
      const unreadFalse = await Notification.SearchInbox({ unreadOnly: false });
      expect(unreadFalse.length).toBeGreaterThanOrEqual(2);
      const all = await Notification.SearchInbox();
      expect(all.length).toBeGreaterThanOrEqual(2);

      let emptyMarkErr: unknown;
      try {
        await Notification.MarkRead([]);
      } catch (e) {
        emptyMarkErr = e;
      }
      expect((emptyMarkErr as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
      let blankMarkErr: unknown;
      try {
        await Notification.MarkRead(['   ']);
      } catch (e) {
        blankMarkErr = e;
      }
      expect((blankMarkErr as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
      expect(await Notification.MarkRead(['no_such_notification_'])).toBe(0);
      let missingIdsErr: unknown;
      try {
        await Notification.MarkRead(undefined as any);
      } catch (e) {
        missingIdsErr = e;
      }
      expect((missingIdsErr as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
      let nullIdErr: unknown;
      try {
        await Notification.MarkRead([null as any, '']);
      } catch (e) {
        nullIdErr = e;
      }
      expect((nullIdErr as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);

      const origMarkSearch = Notification.Search;
      (Notification as any).Search = async () => [{ Id: '', IsRead: false }, { Id: '  ', IsRead: false }];
      try {
        expect(await Notification.MarkRead(['x'])).toBe(0);
      } finally {
        (Notification as any).Search = origMarkSearch;
      }

      const firstId = String(all[0].Id);
      expect(await Notification.MarkRead([firstId])).toBe(1);
      expect(await Notification.MarkRead([firstId])).toBe(0);

      __setNotificationMarkAllReadBatchSizeForTest(0);
      expect(await Notification.MarkAllRead()).toBeGreaterThanOrEqual(0);
      __setNotificationMarkAllReadBatchSizeForTest(-1);
      expect(await Notification.MarkAllRead()).toBeGreaterThanOrEqual(0);

      const origSearch = Notification.Search;
      (Notification as any).Search = async () => [{ Id: '' }, { Id: '   ' }];
      try {
        expect(await Notification.MarkAllRead()).toBe(0);
      } finally {
        (Notification as any).Search = origSearch;
      }

      (Notification as any).Search = async () => [{ Id: '' }];
      try {
        expect(await Notification.MarkAllRead()).toBe(0);
      } finally {
        (Notification as any).Search = origSearch;
      }

      const origUpdate = Notification.Update;
      (Notification as any).Search = async () => [{ Id: 'n_stuck_unread______' }];
      (Notification as any).Update = async () => [{ Id: 'n_stuck_unread______' }];
      try {
        expect(await Notification.MarkAllRead()).toBe(1);
      } finally {
        (Notification as any).Search = origSearch;
        (Notification as any).Update = origUpdate;
      }

      // Concurrent clear of the selected batch: Update returns [] then Search finds remaining.
      let concurrentSearch = 0;
      (Notification as any).Search = async () => {
        concurrentSearch += 1;
        if (concurrentSearch === 1) return [{ Id: 'n_race_batch_________' }];
        if (concurrentSearch === 2) return [{ Id: 'n_race_remain________' }];
        return [];
      };
      (Notification as any).Update = async () => {
        if (concurrentSearch === 1) return [];
        return [{ Id: 'n_race_remain________' }];
      };
      try {
        expect(await Notification.MarkAllRead()).toBe(1);
      } finally {
        (Notification as any).Search = origSearch;
        (Notification as any).Update = origUpdate;
      }

      // Empty Update that keeps resurfacing the same ids stops via previousKey.
      (Notification as any).Search = async () => [{ Id: 'n_empty_update_______' }];
      (Notification as any).Update = async () => [];
      try {
        expect(await Notification.MarkAllRead()).toBe(0);
      } finally {
        (Notification as any).Search = origSearch;
        (Notification as any).Update = origUpdate;
      }

      let searchSeq = 0;
      (Notification as any).Search = async () => [{ Id: `n_cap_${searchSeq++}_________`.slice(0, 20) }];
      (Notification as any).Update = async (_cond: unknown, _vals: unknown, _fields?: unknown) => [
        { Id: `n_cap_${searchSeq - 1}_________`.slice(0, 20) },
      ];
      __setNotificationMarkAllReadMaxIterationsForTest(1);
      try {
        expect(await Notification.MarkAllRead()).toBe(1);
      } finally {
        (Notification as any).Search = origSearch;
        (Notification as any).Update = origUpdate;
        __setNotificationMarkAllReadMaxIterationsForTest(undefined);
      }

      __setNotificationMarkAllReadMaxIterationsForTest(0);
      (Notification as any).Search = async () => [{ Id: 'n_never_read_________' }];
      try {
        expect(await Notification.MarkAllRead()).toBe(0);
      } finally {
        (Notification as any).Search = origSearch;
        __setNotificationMarkAllReadMaxIterationsForTest(-1);
      }
    });

    await withMessageScope(AUTHOR_USER_ID, async () => {
      ensureRequestContext().identity = { userId: '   ' };
      await Notification.fanOutForMessage({
        Id: uid('msg'),
        Model: model,
        ResId: resId,
        AuthorUid: '   ',
        CompanyId: '',
      } as any);

      const origFollowSearch = Follower.SearchByRecord;
      (Follower as any).SearchByRecord = async () => [{ UserId: '' }, { UserId: '  ', SubtypeId: 'x' }];
      try {
        await Notification.fanOutForMessage({
          Id: uid('msg'),
          Model: model,
          ResId: resId,
          AuthorUid: AUTHOR_USER_ID,
          CompanyId: 'cmp_empty_uid_____',
        } as any);
      } finally {
        (Follower as any).SearchByRecord = origFollowSearch;
      }

      (Follower as any).SearchByRecord = async () => [{ UserId: FOLLOWER_USER_ID, SubtypeId: '' }];
      const companyId = 'cmp_fanout________';
      const jsCtx = ensureRequestContext();
      jsCtx.ctx = { ...(jsCtx.ctx || {}), activeCompanyId: companyId, enabledCompanyIds: [companyId] };
      delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
      delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
      try {
        await Notification.fanOutForMessage({
          Id: uid('msg'),
          Model: model,
          ResId: resId,
          AuthorUid: AUTHOR_USER_ID,
          CompanyId: companyId,
        } as any);
      } finally {
        (Follower as any).SearchByRecord = origFollowSearch;
      }

      const origSubtypeSearch = MessageSubtype.Search;
      (MessageSubtype as any).Search = async () => [];
      (Follower as any).SearchByRecord = async () => [{ UserId: FOLLOWER_USER_ID, SubtypeId: 'st_missing_________' }];
      try {
        await Notification.fanOutForMessage({
          Id: uid('msg'),
          Model: model,
          ResId: resId,
          AuthorUid: AUTHOR_USER_ID,
          CompanyId: null,
        } as any);
      } finally {
        (Follower as any).SearchByRecord = origFollowSearch;
        (MessageSubtype as any).Search = origSubtypeSearch;
      }

      (MessageSubtype as any).Search = async () => [{ Id: '   ' }];
      (Follower as any).SearchByRecord = async () => [{ UserId: FOLLOWER_USER_ID, SubtypeId: 'st_blankid_________' }];
      try {
        await Notification.fanOutForMessage({
          Id: uid('msg'),
          Model: model,
          ResId: resId,
          AuthorUid: AUTHOR_USER_ID,
        } as any);
      } finally {
        (Follower as any).SearchByRecord = origFollowSearch;
        (MessageSubtype as any).Search = origSubtypeSearch;
      }
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Follower: SearchDiscussions marks unread and MarkSeen clears the thread', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });
    let messageId = '';
    await withMessageScope(AUTHOR_USER_ID, async () => {
      const created = await Message.Post({ Model: model, ResId: resId, Body: 'needs a reply' });
      messageId = String((created as any).Id);
    });
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      const before = await Follower.SearchDiscussions();
      const row = before.find(item => item.Model === model && item.ResId === resId);
      expect(row).toBeTruthy();
      expect(row?.Unread).toBe(true);
      expect(row?.LastMessageId).toBe(messageId);
      const marked = await Follower.MarkSeen({ Model: model, ResId: resId, MessageId: messageId });
      expect(marked).toBe(true);
      const after = await Follower.SearchDiscussions();
      const seen = after.find(item => item.Model === model && item.ResId === resId);
      expect(seen?.Unread).toBe(false);
      const unreadHere = (await Notification.SearchInbox({ unreadOnly: true })).filter(
        item => String(item.Model) === model && String(item.ResId) === resId
      );
      expect(unreadHere).toHaveLength(0);
      let missingErr: unknown;
      try {
        await Follower.MarkSeen({ Model: model, ResId: uid('missing'), MessageId: messageId });
      } catch (e) {
        missingErr = e;
      }
      expect(isMessageError(missingErr)).toBe(true);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Follower: MarkSeen rejects a message from another record', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    const otherId = uid('res');
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });
    let foreignId = '';
    await withMessageScope(AUTHOR_USER_ID, async () => {
      const created = await Message.Post({ Model: model, ResId: otherId, Body: 'other thread' });
      foreignId = String((created as any).Id);
    });
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      let err: unknown;
      try {
        await Follower.MarkSeen({ Model: model, ResId: resId, MessageId: foreignId });
      } catch (e) {
        err = e;
      }
      expect(isMessageError(err)).toBe(true);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Follower: MarkSeen of an older message keeps later notifications unread', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });
    let firstId = '';
    await withMessageScope(AUTHOR_USER_ID, async () => {
      const first = await Message.Post({ Model: model, ResId: resId, Body: 'first' });
      firstId = String((first as any).Id);
    });
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      expect(await Follower.MarkSeen({ Model: model, ResId: resId, MessageId: firstId })).toBe(true);
    });
    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({ Model: model, ResId: resId, Body: 'second' });
    });
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      expect(await Follower.MarkSeen({ Model: model, ResId: resId, MessageId: firstId })).toBe(true);
      const rows = await Follower.SearchDiscussions();
      const row = rows.find(item => item.Model === model && item.ResId === resId);
      expect(row?.Unread).toBe(true);
      const unreadHere = (await Notification.SearchInbox({ unreadOnly: true })).filter(
        item => String(item.Model) === model && String(item.ResId) === resId
      );
      expect(unreadHere.length).toBeGreaterThan(0);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Follower: SearchDiscussions and MarkAllSeen include follows past the first page', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const ids: string[] = [];
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      for (let i = 0; i < 201; i++) {
        const resId = uid('pg');
        ids.push(resId);
        await Follower.Follow({ Model: model, ResId: resId });
      }
      const rows = await Follower.SearchDiscussions();
      const found = rows.filter(item => item.Model === model && ids.includes(item.ResId));
      expect(found.length).toBe(201);
      await Follower.MarkAllSeen();
      const after = await Follower.SearchDiscussions();
      expect(after.filter(item => ids.includes(item.ResId) && item.Unread).length).toBe(0);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

test('message.Follower: MarkAllSeen advances discussion cursors', async () => {
  __setMessagePublishTipForTest(() => undefined);
  try {
    const model = 'partner.Partner';
    const resId = uid('res');
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      await Follower.Follow({ Model: model, ResId: resId });
    });
    await withMessageScope(AUTHOR_USER_ID, async () => {
      await Message.Post({ Model: model, ResId: resId, Body: 'mark all' });
    });
    await withMessageScope(FOLLOWER_USER_ID, async () => {
      const updated = await Follower.MarkAllSeen();
      expect(updated).toBeGreaterThan(0);
      const rows = await Follower.SearchDiscussions();
      const row = rows.find(item => item.Model === model && item.ResId === resId);
      expect(row?.Unread).toBe(false);
    });
  } finally {
    __setMessagePublishTipForTest(undefined);
  }
});

