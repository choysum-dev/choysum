// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Role from '@/auth/service/models/role';
import { AuthErrCode, isAuthError } from '@/auth/service/error';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

function ensureRequestContext(): any {
  const root: any = (globalThis as any).$choysum;
  if (!root) {
    throw new Error('missing global $choysum; role system-lock tests must run under the QuickJS-first harness');
  }
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.ctx) jsCtx.ctx = {};
  if (!jsCtx.req) jsCtx.req = {};
  return jsCtx;
}

/** Bypass field/record-rule default-deny so Role fixtures can be created and deleted in unit tests. */
function allowRoleWrites(): void {
  const jsCtx = ensureRequestContext();
  jsCtx.req = {
    ...(jsCtx.req || {}),
    depth: 0,
    fieldRuleMode: 'skip',
    recordRuleMode: 'skip',
  };
}

async function createSystemRole(): Promise<{ id: string; code: string }> {
  const code = `sys_${uid('lock').replace(/[^a-zA-Z0-9._]/g, '').slice(0, 36)}`.slice(0, 50);
  const created = await Role.Create(
    {
      Name: uid('SysRole'),
      Code: code,
      Description: 'system lock fixture',
      IsActive: true,
      IsBuiltIn: true,
    } as any,
    ['Id', 'Code'] as any
  );
  return { id: String((created as any).Id), code: String((created as any).Code) };
}

test('auth.Role: DeleteById blocks built-in system roles', async () => {
  allowRoleWrites();
  const { id } = await createSystemRole();
  let err: unknown;
  try {
    await Role.DeleteById(id);
  } catch (e) {
    err = e;
  }
  expect(isAuthError(err)).toBe(true);
  expect((err as any).code).toBe(AuthErrCode.VALIDATION_FAILED);
  const still = await Role.Search(['Id', '=', id] as any, { fields: ['Id'], limit: 1 } as any);
  expect(still).toHaveLength(1);
});

test('auth.Role: Delete blocks when condition matches a system role', async () => {
  allowRoleWrites();
  const { id } = await createSystemRole();
  let err: unknown;
  try {
    await Role.Delete(['Id', '=', id] as any);
  } catch (e) {
    err = e;
  }
  expect(isAuthError(err)).toBe(true);
  expect((err as any).code).toBe(AuthErrCode.VALIDATION_FAILED);
});

test('auth.Role: Update blocks Code rename on system roles matched by condition', async () => {
  allowRoleWrites();
  const { id, code } = await createSystemRole();
  let err: unknown;
  try {
    await Role.Update(['Id', '=', id] as any, { Code: `${code}_renamed` } as any, ['Id'] as any);
  } catch (e) {
    err = e;
  }
  expect(isAuthError(err)).toBe(true);
  expect((err as any).code).toBe(AuthErrCode.VALIDATION_FAILED);
});

test('auth.Role: UpdateById blocks Code rename on system roles', async () => {
  allowRoleWrites();
  const { id, code } = await createSystemRole();
  let err: unknown;
  try {
    await Role.UpdateById(id, { Code: `${code}_renamed` } as any);
  } catch (e) {
    err = e;
  }
  expect(isAuthError(err)).toBe(true);
  expect((err as any).code).toBe(AuthErrCode.VALIDATION_FAILED);
  const row = await Role.Browse(id, ['Code'] as any);
  expect(String((row as any).Code)).toBe(code);
});

test('auth.Role: UpdateById blocks clearing IsBuiltIn on system roles', async () => {
  allowRoleWrites();
  const { id } = await createSystemRole();
  let err: unknown;
  try {
    await Role.UpdateById(id, { IsBuiltIn: false } as any);
  } catch (e) {
    err = e;
  }
  expect(isAuthError(err)).toBe(true);
  expect((err as any).code).toBe(AuthErrCode.VALIDATION_FAILED);
  const row = await Role.Browse(id, ['IsBuiltIn'] as any);
  expect((row as any).IsBuiltIn).toBe(true);
});

test('auth.Role: UpdateById allows same Code / IsBuiltIn resubmit on system roles', async () => {
  allowRoleWrites();
  const { id, code } = await createSystemRole();
  const updated = await Role.UpdateById(
    id,
    { Code: code, IsBuiltIn: true, Description: 'still system' } as any,
    ['Id', 'Code', 'IsBuiltIn', 'Description'] as any
  );
  expect(String((updated as any).Code)).toBe(code);
  expect((updated as any).IsBuiltIn).toBe(true);
});

test('auth.Role: non-system roles remain deletable', async () => {
  allowRoleWrites();
  const code = `usr_${uid('lock').replace(/[^a-zA-Z0-9._]/g, '').slice(0, 36)}`.slice(0, 50);
  const created = await Role.Create(
    {
      Name: uid('UserRole'),
      Code: code,
      IsActive: true,
      IsBuiltIn: false,
    } as any,
    ['Id'] as any
  );
  const id = String((created as any).Id);
  const deletedByCond = await Role.Delete(['Id', '=', id] as any);
  expect(deletedByCond).toBe(1);
});

test('auth.Role: DeleteById removes non-system roles', async () => {
  allowRoleWrites();
  const code = `dby_${uid('lock').replace(/[^a-zA-Z0-9._]/g, '').slice(0, 34)}`.slice(0, 50);
  const created = await Role.Create(
    {
      Name: uid('DelById'),
      Code: code,
      IsActive: true,
      IsBuiltIn: false,
    } as any,
    ['Id'] as any,
  );
  const id = String((created as any).Id);
  const deleted = await Role.DeleteById(id);
  expect(deleted).toBe(1);
});
