// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel } from '@/core/service';
import { ChoysumError } from '@/core/service/error';
import AttachmentOwnerMixin from '@/core/service/mixins/attachment_owner_model';
import MessageThreadModel from '@/core/service/mixins/message_thread_model';
import AuthzMutationModel, {
  mutateThenInvalidateAllAuthzCaches,
  mutateThenInvalidateAuthzCachesForUsers,
  userIdsFromUserRolePayloads,
} from '../mixins/authz_mutation_model';
import RoleInheritance from '../models/role_inheritance';
import Role from '../models/role';
import User from '../models/user/user';
import UserRole from '../models/user_role';
import { __setInvalidateAuthzCachesForUsersForTest } from '../models/_request_cache_invalidation';
import { getServiceFactory, registerServiceFactory, unregisterServiceFactory } from '@/core/service/rpc';

/**
 * Harness consumer for AuthzMutationModel extend contract (not a persisted domain model).
 * Mirrors other apps: `@Model('X') class X extends AuthzMutationModel`.
 */
class AuthzMutationHarness extends AuthzMutationModel {}

function withServiceFactory<T>(modelName: string, factory: () => unknown, fn: () => Promise<T> | T): Promise<T> | T {
  const previous = getServiceFactory(modelName);
  registerServiceFactory(modelName, factory as any);
  const restore = () => {
    unregisterServiceFactory(modelName);
    if (previous) registerServiceFactory(modelName, previous);
  };
  try {
    const out = fn();
    if (out && typeof (out as Promise<T>).then === 'function') {
      return (out as Promise<T>).finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

test('AuthzMutationModel: RoleInheritance, UserRole, and Role extend the mixin', () => {
  expect(Object.prototype.isPrototypeOf.call(AuthzMutationModel, RoleInheritance)).toBe(true);
  expect(Object.prototype.isPrototypeOf.call(AuthzMutationModel, UserRole)).toBe(true);
  expect(Object.prototype.isPrototypeOf.call(AuthzMutationModel, Role)).toBe(true);
  expect(Object.prototype.isPrototypeOf.call(AuthzMutationModel, AuthzMutationHarness)).toBe(true);
  expect(Role.prototype instanceof AuthzMutationModel).toBe(true);
});

test('AuthzMutationModel helpers: userIdsFromUserRolePayloads extracts UserId refs', () => {
  expect(userIdsFromUserRolePayloads({ UserId: 'u1' })).toEqual(['u1']);
  expect(userIdsFromUserRolePayloads([{ UserId: { Id: 'u2' } }, { UserId: 'u2' }, { UserId: 'u3' }])).toEqual(['u2', 'u3']);
  expect(userIdsFromUserRolePayloads(null)).toEqual([]);
});

test('AuthzMutationModel helpers: mutateThenInvalidate wrappers return mutate result', async () => {
  const all = await mutateThenInvalidateAllAuthzCaches(async () => 42);
  expect(all).toBe(42);
  const users = await mutateThenInvalidateAuthzCachesForUsers(['u1'], async () => 'ok');
  expect(users).toBe('ok');
});

test('AuthzMutationModel: harness Create is defined on the mixin prototype chain', () => {
  expect(typeof AuthzMutationHarness.Create).toBe('function');
  expect(typeof AuthzMutationHarness.DeleteById).toBe('function');
  expect(typeof BaseModel.Create).toBe('function');
});

test('AuthzMutationModel: writes invalidate only after success', async () => {
  const ops: string[] = [];
  const originalInvalidate = AuthzMutationHarness.invalidateAuthzCachesAfterWrite;
  const originalCreate = BaseModel.Create;
  AuthzMutationHarness.invalidateAuthzCachesAfterWrite = op => {
    ops.push(op);
  };
  try {
    BaseModel.Create = (async () => ({ Id: 'h1' })) as typeof BaseModel.Create;
    await AuthzMutationHarness.Create({} as never);
    expect(ops).toEqual(['create']);

    BaseModel.Create = (async () => {
      throw new Error('create failed');
    }) as typeof BaseModel.Create;
    let threw = false;
    try {
      await AuthzMutationHarness.Create({} as never);
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(ops).toEqual(['create']);
  } finally {
    BaseModel.Create = originalCreate;
    AuthzMutationHarness.invalidateAuthzCachesAfterWrite = originalInvalidate;
  }
});

test('UserRole: targeted clears for create, base behavior otherwise', () => {
  const base = AuthzMutationModel.invalidateAuthzCachesAfterWrite;
  let baseCalls = 0;
  AuthzMutationModel.invalidateAuthzCachesAfterWrite = () => {
    baseCalls += 1;
  };
  const cleared: string[][] = [];
  __setInvalidateAuthzCachesForUsersForTest(ids => {
    cleared.push([...ids]);
  });
  try {
    UserRole.invalidateAuthzCachesAfterWrite('create', { UserId: 'u1' });
    UserRole.invalidateAuthzCachesAfterWrite('createMany', [{ UserId: 'u1' }, { UserId: 'u2' }]);
    expect(cleared).toEqual([['u1'], ['u1', 'u2']]);
    expect(baseCalls).toBe(0);
    UserRole.invalidateAuthzCachesAfterWrite('create', {});
    expect(baseCalls).toBe(1);
    UserRole.invalidateAuthzCachesAfterWrite('delete', ['Id', '=', 'x']);
    UserRole.invalidateAuthzCachesAfterWrite('update', { condition: [], values: { UserId: 'u1' } });
    UserRole.invalidateAuthzCachesAfterWrite('updateById', { id: 'ur1', values: { UserId: 'u1' } });
    UserRole.invalidateAuthzCachesAfterWrite('deleteById', 'ur1');
    expect(baseCalls).toBe(5);
  } finally {
    __setInvalidateAuthzCachesForUsersForTest(null);
    AuthzMutationModel.invalidateAuthzCachesAfterWrite = base;
  }
});

test('AuthzMutationModel: harness CreateMany Update Delete invalidate after success', async () => {
  const ops: string[] = [];
  const originalInvalidate = AuthzMutationHarness.invalidateAuthzCachesAfterWrite;
  const originalCreateMany = BaseModel.CreateMany;
  const originalUpdate = BaseModel.Update;
  const originalUpdateById = BaseModel.UpdateById;
  const originalDelete = BaseModel.Delete;
  const originalDeleteById = BaseModel.DeleteById;
  AuthzMutationHarness.invalidateAuthzCachesAfterWrite = op => {
    ops.push(op);
  };
  try {
    BaseModel.CreateMany = (async () => [{ Id: 'h1' }, { Id: 'h2' }]) as typeof BaseModel.CreateMany;
    BaseModel.Update = (async () => [{ Id: 'h1' }]) as typeof BaseModel.Update;
    BaseModel.UpdateById = (async () => ({ Id: 'h1' })) as typeof BaseModel.UpdateById;
    BaseModel.Delete = (async () => 2) as typeof BaseModel.Delete;
    BaseModel.DeleteById = (async () => 1) as typeof BaseModel.DeleteById;

    await AuthzMutationHarness.CreateMany([{} as never, {} as never]);
    await AuthzMutationHarness.Update(['Id', '=', 'h1'] as never, {} as never);
    await AuthzMutationHarness.UpdateById('h1', {} as never);
    await AuthzMutationHarness.Delete(['Id', '=', 'h1'] as never);
    await AuthzMutationHarness.DeleteById('h1');
    expect(ops).toEqual(['createMany', 'update', 'updateById', 'delete', 'deleteById']);
  } finally {
    BaseModel.CreateMany = originalCreateMany;
    BaseModel.Update = originalUpdate;
    BaseModel.UpdateById = originalUpdateById;
    BaseModel.Delete = originalDelete;
    BaseModel.DeleteById = originalDeleteById;
    AuthzMutationHarness.invalidateAuthzCachesAfterWrite = originalInvalidate;
  }
});

test('AuthzMutationModel: Restore and RestoreById invalidate after success', async () => {
  const ops: string[] = [];
  const originalInvalidate = AuthzMutationHarness.invalidateAuthzCachesAfterWrite;
  const originalRestore = BaseModel.Restore;
  const originalRestoreById = BaseModel.RestoreById;
  AuthzMutationHarness.invalidateAuthzCachesAfterWrite = op => {
    ops.push(op);
  };
  try {
    BaseModel.Restore = (async () => 1) as typeof BaseModel.Restore;
    BaseModel.RestoreById = (async () => 1) as typeof BaseModel.RestoreById;
    await AuthzMutationHarness.Restore(['Id', '=', 'h1'] as never);
    await AuthzMutationHarness.RestoreById('h1');
    expect(ops).toEqual(['restore', 'restoreById']);

    BaseModel.Restore = (async () => {
      throw new Error('restore failed');
    }) as typeof BaseModel.Restore;
    let threw = false;
    try {
      await AuthzMutationHarness.Restore(['Id', '=', 'h1'] as never);
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(ops).toEqual(['restore', 'restoreById']);
  } finally {
    BaseModel.Restore = originalRestore;
    BaseModel.RestoreById = originalRestoreById;
    AuthzMutationHarness.invalidateAuthzCachesAfterWrite = originalInvalidate;
  }
});

test('User: extends MessageThreadModel and exposes attachment + Comments entry points', () => {
  expect(User.prototype instanceof MessageThreadModel).toBe(true);
  expect(User.prototype instanceof AttachmentOwnerMixin).toBe(false);
  expect(typeof User.AttachmentBind).toBe('function');
  expect(typeof User.AttachmentUnbind).toBe('function');
  expect(Object.prototype.isPrototypeOf.call(MessageThreadModel, User)).toBe(true);
});

test('User: AttachmentBind / AttachmentUnbind dial document.AttachmentBinding', async () => {
  let bindReq: unknown;
  let unbindReq: unknown;
  await withServiceFactory(
    'document.AttachmentBinding',
    () => ({
      Bind: async (req: any) => {
        bindReq = req;
        return { attachmentBindingId: 'b1', status: 'active' };
      },
      Unbind: async (req: any) => {
        unbindReq = req;
        return { attachmentBindingId: req.attachmentBindingId, status: 'unbound' };
      },
    }),
    async () => {
      const bound = await User.AttachmentBind({
        AttachmentContentId: 'c1',
        ownerModel: 'auth.User',
        ownerRecordId: 'u1',
        fieldName: 'Avatar',
        mutationId: 'mut1',
      });
      expect(bound).toEqual({ attachmentBindingId: 'b1', status: 'active' });
      expect(bindReq).toMatchObject({ fieldName: 'Avatar', ownerModel: 'auth.User' });

      const unbound = await User.AttachmentUnbind({
        attachmentBindingId: 'b1',
        mutationId: 'mut2',
        reason: 'other',
      });
      expect(unbound.status).toBe('unbound');
      expect(unbindReq).toMatchObject({ attachmentBindingId: 'b1', reason: 'other' });
    }
  );
});

test('User: AttachmentBind soft-fails with SERVICE_FACTORY_NOT_FOUND when document is absent', async () => {
  const saved = getServiceFactory('document.AttachmentBinding');
  unregisterServiceFactory('document.AttachmentBinding');
  expect(getServiceFactory('document.AttachmentBinding')).toBeUndefined();

  let caught: unknown;
  try {
    await User.AttachmentBind({
      AttachmentContentId: 'c1',
      ownerModel: 'auth.User',
      ownerRecordId: 'u1',
      fieldName: 'Avatar',
      mutationId: 'mut1',
    });
  } catch (err) {
    caught = err;
  } finally {
    if (saved) registerServiceFactory('document.AttachmentBinding', saved);
    else unregisterServiceFactory('document.AttachmentBinding');
  }
  expect(caught).toBeDefined();
  expect(caught instanceof ChoysumError).toBe(true);
  expect(String((caught as ChoysumError).code || '')).toBe('SERVICE_FACTORY_NOT_FOUND');
  expect(String((caught as ChoysumError).message || '')).toContain('document.AttachmentBinding');
});
