// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import MessageSubtype, { MESSAGE_SUBTYPE_DISCUSSIONS } from '../models/message_subtype';
import { MessageErrCode, isMessageError } from '../error';

const RR_CACHE_KEY = Symbol.for('choysum.recordrule.cache');
const FR_CACHE_KEY = Symbol.for('choysum.fieldrule.cache');
const ADMIN_USER_ID = 'usr_msg_subtype_admin';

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

const SUBTYPE_RECORD_RULES = [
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
    recordRuleAllow: SUBTYPE_RECORD_RULES,
  };
  jsCtx.identity = { userId };
  delete (jsCtx as any)[Symbol.for('choysum.ctx.override')];
  delete (jsCtx as any)[Symbol.for('choysum.ctx.frozen')];
  delete (jsCtx as any)[RR_CACHE_KEY];
  delete (jsCtx as any)[FR_CACHE_KEY];
}

async function withSubtypeScope<T>(fn: () => Promise<T>): Promise<T> {
  resetRequestContext(ADMIN_USER_ID);
  return await fn();
}

async function ensureDiscussionsSeed(): Promise<{ Id: string; InternalName: string }> {
  const existing = await MessageSubtype.Search(
    ['InternalName', '=', MESSAGE_SUBTYPE_DISCUSSIONS],
    { fields: ['Id', 'InternalName'], limit: 1 }
  );
  if (existing.length > 0) {
    return existing[0] as any;
  }
  return (await MessageSubtype.Create(
    {
      InternalName: MESSAGE_SUBTYPE_DISCUSSIONS,
      Name: 'Discussions',
      Description: null,
    } as any,
    ['Id', 'InternalName'] as any
  )) as any;
}

test('message.MessageSubtype: DeleteById blocks the discussions seed', async () => {
  await withSubtypeScope(async () => {
    const seed = await ensureDiscussionsSeed();
    let err: unknown;
    try {
      await MessageSubtype.DeleteById(String(seed.Id));
    } catch (e) {
      err = e;
    }
    expect(isMessageError(err)).toBe(true);
    expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
    const still = await MessageSubtype.Search(['Id', '=', String(seed.Id)], { fields: ['Id'], limit: 1 });
    expect(still).toHaveLength(1);
  });
});

test('message.MessageSubtype: Delete blocks when condition matches discussions', async () => {
  await withSubtypeScope(async () => {
    const seed = await ensureDiscussionsSeed();
    let err: unknown;
    try {
      await MessageSubtype.Delete(['Id', '=', String(seed.Id)]);
    } catch (e) {
      err = e;
    }
    expect(isMessageError(err)).toBe(true);
    expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
  });
});

test('message.MessageSubtype: UpdateById blocks renaming discussions InternalName', async () => {
  await withSubtypeScope(async () => {
    const seed = await ensureDiscussionsSeed();
    let err: unknown;
    try {
      await MessageSubtype.UpdateById(String(seed.Id), { InternalName: `renamed_${uid('st')}` } as any);
    } catch (e) {
      err = e;
    }
    expect(isMessageError(err)).toBe(true);
    expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
    const row = await MessageSubtype.Browse(String(seed.Id), ['InternalName']);
    expect(String((row as any).InternalName)).toBe(MESSAGE_SUBTYPE_DISCUSSIONS);
  });
});

test('message.MessageSubtype: Update blocks renaming discussions InternalName', async () => {
  await withSubtypeScope(async () => {
    const seed = await ensureDiscussionsSeed();
    let err: unknown;
    try {
      await MessageSubtype.Update(['Id', '=', String(seed.Id)], {
        InternalName: `bulk_${uid('st')}`,
      } as any);
    } catch (e) {
      err = e;
    }
    expect(isMessageError(err)).toBe(true);
    expect((err as any).code).toBe(MessageErrCode.INVALID_ARGUMENT);
  });
});

test('message.MessageSubtype: allows Name update and Delete on non-seed subtypes', async () => {
  await withSubtypeScope(async () => {
    const created = await MessageSubtype.Create(
      {
        InternalName: `ok_${uid('st')}`,
        Name: 'Temporary',
        Description: null,
      } as any,
      ['Id', 'InternalName', 'Name'] as any
    );
    const id = String((created as any).Id);
    const updated = await MessageSubtype.UpdateById(id, { Name: 'Temporary renamed' } as any, [
      'Id',
      'Name',
    ] as any);
    expect(String((updated as any).Name)).toBe('Temporary renamed');
    // Same InternalName value is allowed on discussions; Name-only path for ordinary rows already covered.
    await MessageSubtype.UpdateById(id, { InternalName: String((created as any).InternalName) } as any);
    const deleted = await MessageSubtype.DeleteById(id);
    expect(deleted).toBe(1);
  });
});

test('message.MessageSubtype: allows Name update on discussions without changing InternalName', async () => {
  await withSubtypeScope(async () => {
    const seed = await ensureDiscussionsSeed();
    const updated = await MessageSubtype.UpdateById(
      String(seed.Id),
      { Name: 'Discussions (admin label)' } as any,
      ['Id', 'InternalName', 'Name'] as any
    );
    expect(String((updated as any).InternalName)).toBe(MESSAGE_SUBTYPE_DISCUSSIONS);
    expect(String((updated as any).Name)).toBe('Discussions (admin label)');
    // Restore a stable label for other tests that may read Name.
    await MessageSubtype.UpdateById(String(seed.Id), { Name: 'Discussions' } as any);
  });
});
