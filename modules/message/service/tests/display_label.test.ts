// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  MESSAGE_DISPLAY_NAME_MAX,
  asPlainLabel,
  buildChannelDisplayName,
  buildChannelMemberDisplayName,
  buildFollowerDisplayName,
  buildMessageDisplayName,
  buildNotificationDisplayName,
  humanizeChatChannelName,
  peerIdFromChatPairKey,
  truncateMessageBodyLabel,
} from '../display_label';
import Message from '../models/message';
import Notification from '../models/notification';
import Follower from '../models/follower';
import {
  resolveAuthUserLabel,
  resolveAuthUserLabels,
  resolveTargetDisplayName,
  resolveTargetLabelFields,
  __setMessageTargetRecordDialForTest,
} from '../target_record';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const AUTHOR_USER_ID = 'usr_msg_dn_author___';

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
  'message.Notification:read',
  'message.Notification:write',
  'message.Notification:create',
  'message.Notification:delete',
  'Notification:read',
  'Notification:write',
  'Notification:create',
  'Notification:delete',
  'message.Follower:read',
  'message.Follower:write',
  'message.Follower:create',
  'message.Follower:delete',
  'Follower:read',
  'Follower:write',
  'Follower:create',
  'Follower:delete',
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

test('message display_label helpers truncate and compose chrome titles', () => {
  expect(truncateMessageBodyLabel(null)).toBe('');
  expect(truncateMessageBodyLabel('  hello\n\nworld  ')).toBe('hello world');
  const long = 'x'.repeat(MESSAGE_DISPLAY_NAME_MAX + 20);
  const truncated = truncateMessageBodyLabel(long);
  expect(truncated.endsWith('…')).toBe(true);
  expect(truncated.length).toBe(MESSAGE_DISPLAY_NAME_MAX);

  expect(buildMessageDisplayName('comment', 'hi')).toBe('comment · hi');
  expect(buildMessageDisplayName('', 'hi')).toBe('hi');
  expect(buildMessageDisplayName('note', '')).toBe('note');
  expect(buildNotificationDisplayName('  preview  ')).toBe('preview');
  expect(buildNotificationDisplayName(null)).toBe('');
  expect(buildFollowerDisplayName('Alice', 'Acme')).toBe('Alice · Acme');
  expect(buildFollowerDisplayName('Alice', '')).toBe('Alice');
  expect(buildFollowerDisplayName('', 'Acme')).toBe('Acme');

  expect(buildChannelDisplayName('channel', 'General', null)).toBe('General');
  expect(buildChannelDisplayName('chat', 'placeholder', 'Peer')).toBe('Peer');
  expect(buildChannelDisplayName('chat', 'chat:admin:dcd10snhsa6cq8d9rvm0', null)).toBe('Direct message');
  expect(buildChannelDisplayName('chat', 'chat:dcd10aaaaaaaa:dcd10bbbbbbbb', null)).toBe(
    'Direct message'
  );
  expect(buildChannelDisplayName('chat', 'chat:cm90100i6hb7h6lsrro0:dcd10snhsa6cq8d9rvm0', null)).toBe(
    'Direct message'
  );
  expect(peerIdFromChatPairKey('u1:u2', 'u1')).toBe('u2');
  expect(peerIdFromChatPairKey('u1:u2', 'u2')).toBe('u1');
  expect(peerIdFromChatPairKey('u1:u2', 'u3')).toBe('');
  expect(humanizeChatChannelName('chat:bob:dcd10snhsa6cq8d9rvm0')).toBe('Direct message');
  expect(humanizeChatChannelName('General')).toBe('General');
  expect(humanizeChatChannelName('')).toBe('');
  expect(buildChannelMemberDisplayName('Alice', 'General')).toBe('Alice · General');

  // Relation-shaped values must not become "[object Object]".
  expect(asPlainLabel({ Id: 'u1', DisplayName: 'admin' })).toBe('admin');
  expect(asPlainLabel({ Id: 'u1', Name: 'admin' })).toBe('admin');
  expect(buildFollowerDisplayName({ Id: 'u1', DisplayName: 'admin' }, 'Acme')).toBe('admin · Acme');
  expect(buildFollowerDisplayName({ Id: 'u1' }, { Id: 'r1', Name: 'Target' })).toBe('Target');
  expect(buildChannelDisplayName('chat', { Id: 'c1' }, { Id: 'u1', DisplayName: 'Peer' })).toBe('Peer');
});

test('message target_record: resolveTargetLabelFields falls back to Id-only without ctor', () => {
  expect(resolveTargetLabelFields('')).toEqual(['Id']);
  expect(resolveTargetLabelFields('message.DoesNotExistModelXYZ')).toEqual(['Id']);
  // Known models include DisplayName and/or Name from metadata when available.
  const partnerFields = resolveTargetLabelFields('partner.Partner');
  expect(partnerFields[0]).toBe('Id');
  expect(partnerFields.includes('Id')).toBe(true);
});

test('message.Follower: ResId without Id does not dial using a display label', async () => {
  resetRequestContext(AUTHOR_USER_ID);
  let dialedIds: string[] = [];
  __setMessageTargetRecordDialForTest(((model: string) => {
    return {
      Search: async (condition: any) => {
        dialedIds.push(String(condition?.[2] ?? ''));
        return [];
      },
    };
  }) as any);
  try {
    const label = await (Follower.prototype as any).computeDisplayName.call({
      UserId: { Id: AUTHOR_USER_ID, DisplayName: 'admin' },
      Model: 'partner.Partner',
      // Expanded-looking object with a Name but no Id — must not dial with "O2M target".
      ResId: { Name: 'O2M target' },
    });
    expect(dialedIds.some(id => id === 'O2M target')).toBe(false);
    expect(String(label).includes('[object Object]')).toBe(false);
    expect(label).toBe('admin · partner.Partner');
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});

test('message target_record: resolveTargetDisplayName uses dial Search labels', async () => {
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'partner.Partner') {
      return {
        Search: async () => [{ Id: 'r1', DisplayName: 'Acme Partner' }],
      };
    }
    return { Search: async () => [] };
  }) as any);
  try {
    expect(await resolveTargetDisplayName('partner.Partner', 'r1')).toBe('Acme Partner');
    expect(await resolveTargetDisplayName('', 'r1')).toBeNull();
    expect(await resolveTargetDisplayName('partner.Partner', '')).toBeNull();
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});

test('message target_record: resolveAuthUserLabels maps username hits by id and username', async () => {
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'auth.User') {
      return {
        Search: async (condition: any) => {
          const field = String(condition?.[0] ?? '');
          if (field === 'Id') return [];
          if (field === 'Username') {
            return [{ Id: 'u_admin___________', DisplayName: 'Admin User', Username: 'admin' }];
          }
          return [];
        },
      };
    }
    return { Search: async () => [] };
  }) as any);
  try {
    const labels = await resolveAuthUserLabels(['admin']);
    expect(labels.get('admin')).toBe('Admin User');
    expect(labels.get('u_admin___________')).toBe('Admin User');
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});

test('message target_record: resolveAuthUserLabel falls back to Username', async () => {
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'auth.User') {
      return {
        Search: async (condition: any) => {
          const field = String(condition?.[0] ?? '');
          const value = String(condition?.[2] ?? '');
          if (field === 'Id' && value === 'u_peer____________') {
            return [{ Id: 'u_peer____________', DisplayName: 'By Id' }];
          }
          if (field === 'Username' && value === 'admin') {
            return [{ Id: 'u_admin___________', DisplayName: 'Admin User', Username: 'admin' }];
          }
          return [];
        },
      };
    }
    return { Search: async () => [] };
  }) as any);
  try {
    expect(await resolveAuthUserLabel('u_peer____________')).toBe('By Id');
    expect(await resolveAuthUserLabel('admin')).toBe('Admin User');
    expect(await resolveAuthUserLabel('missing')).toBeNull();
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});

test('message.Message: Browse DisplayName is type · truncated Body', async () => {
  resetRequestContext(AUTHOR_USER_ID);
  const resId = uid('res');
  const created = await Message.Create(
    {
      Type: 'comment',
      Body: 'hello world',
      Model: 'partner.Partner',
      ResId: resId,
    } as any,
    ['Id', 'DisplayName'] as any
  );
  expect(String((created as any).DisplayName)).toBe('comment · hello world');
  const browsed = await Message.Browse(String((created as any).Id), ['Id', 'DisplayName']);
  expect(String((browsed as any).DisplayName)).toBe('comment · hello world');
});

test('message.Notification: Browse DisplayName mirrors BodyPreview', async () => {
  resetRequestContext(AUTHOR_USER_ID);
  const created = await Notification.Create(
    {
      UserId: AUTHOR_USER_ID,
      MessageId: uid('msg'),
      Model: 'partner.Partner',
      ResId: uid('res'),
      BodyPreview: 'inbox preview text',
      IsRead: false,
    } as any,
    ['Id', 'DisplayName', 'BodyPreview'] as any
  );
  expect(String((created as any).BodyPreview)).toBe('inbox preview text');
  expect(String((created as any).DisplayName)).toBe('inbox preview text');
});

test('message.Follower: Browse DisplayName composes user · target labels', async () => {
  resetRequestContext(AUTHOR_USER_ID);
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'auth.User') {
      return {
        Search: async () => [{ Id: AUTHOR_USER_ID, DisplayName: 'Author User' }],
      };
    }
    if (model === 'partner.Partner') {
      return {
        Search: async () => [{ Id: 'res_follower_tgt___', Name: 'Target Partner' }],
      };
    }
    return { Search: async () => [] };
  }) as any);
  try {
    const created = await Follower.Create(
      {
        Model: 'partner.Partner',
        ResId: 'res_follower_tgt___',
        UserId: AUTHOR_USER_ID,
        SubtypeId: null,
      } as any,
      ['Id', 'DisplayName'] as any
    );
    expect(String((created as any).DisplayName)).toBe('Author User · Target Partner');
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});

test('message.Follower: DisplayName tolerates expanded UserId relation objects', async () => {
  resetRequestContext(AUTHOR_USER_ID);
  __setMessageTargetRecordDialForTest(((model: string) => {
    if (model === 'partner.Partner') {
      return {
        Search: async () => [{ Id: 'res_follower_obj___', Name: 'O2M target' }],
      };
    }
    // User dial unused when UserId is already an expanded row.
    return { Search: async () => [] };
  }) as any);
  try {
    const label = await (Follower.prototype as any).computeDisplayName.call({
      UserId: { Id: AUTHOR_USER_ID, DisplayName: 'admin' },
      Model: 'partner.Partner',
      ResId: 'res_follower_obj___',
    });
    expect(label).toBe('admin · O2M target');
    expect(String(label).includes('[object Object]')).toBe(false);
  } finally {
    __setMessageTargetRecordDialForTest(undefined);
  }
});
