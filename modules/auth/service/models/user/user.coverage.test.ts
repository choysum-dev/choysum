// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type CompanyModel from '@/base/service/models/company';
import Role from '../role';
import UserRole from '../user_role';
import User from './user';
import { ensureRequestContext } from '@/auth/service/tests/_request_context_fixtures';

const Company = createServiceByModel<typeof CompanyModel>('base.Company');

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

async function expectThrows(fn: () => Promise<unknown>, label = 'throw'): Promise<void> {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  if (!threw) throw new Error(`expected ${label} to throw`);
}

async function mainCompanyId(): Promise<string> {
  const rows = await withPermissionGraphBypass(() =>
    Company.Search(['Code', '=', 'MAIN'] as any, { fields: ['Id'], limit: 1 } as any)
  );
  const id = String((rows as any)?.[0]?.Id || '').trim();
  if (!id) throw new Error('MAIN company missing');
  return id;
}

test('sqlCompanyIds emits sqlite, mysql, and postgres JSON aggregations', () => {
  const prev = (globalThis as any).$choysum;
  const user = Object.create(User.prototype) as User;
  Object.defineProperty(user, '$sql', { value: { col: () => 'auth_user.id' } });
  const markers: Record<string, string> = {
    sqlite: 'json_group_array',
    mysql: 'json_arrayagg',
    postgres: 'json_agg',
  };
  try {
    for (const dialect of ['sqlite', 'mysql', 'postgres']) {
      (globalThis as any).$choysum = { db: { dialectName: dialect } };
      const raw = (user as any).sqlCompanyIds() as { toOperationNode?: () => unknown };
      const emitted = JSON.stringify(typeof raw?.toOperationNode === 'function' ? raw.toOperationNode() : raw);
      expect(emitted.includes(markers[dialect])).toBe(true);
    }
  } finally {
    (globalThis as any).$choysum = prev;
  }
});

test('requirePrimaryCompanyConstraint rejects an interactive user with ActiveCompanyId and no CompanyId', async () => {
  ensureRequestContext();
  const user = Object.create(User.prototype) as User;
  (user as any).Username = 'needs-company';
  (user as any).Id = 'u1';
  (user as any).CompanyId = '';
  (user as any).ActiveCompanyId = 'c1';
  await expectThrows(() => user.requirePrimaryCompanyConstraint());
});

test('User grant writes, visibility BrowseMany, and lifecycle deletes cover remaining branches', async () => {
  ensureRequestContext();
  const mainId = await mainCompanyId();
  await withContext({ activeCompanyId: mainId, enabledCompanyIds: [mainId] } as any, async () => {
    const role = await withPermissionGraphBypass(() =>
      Role.Search(['Code', '=', 'auth.user'] as any, { fields: ['Id'], limit: 1 } as any)
    );
    const roleId = String((role as any)?.[0]?.Id || '').trim();
    expect(roleId.length > 0).toBe(true);

    const created = await User.Create(
      {
        Username: uid('ucov'),
        PasswordHash: 'test',
        FirstName: 'C',
        LastName: 'U',
        CompanyId: mainId,
        IsActive: true,
        Grants: { create: [] },
      } as any,
      ['Id', { Grants: ['Id'] }] as any
    );
    const userId = String(created?.Id || '').trim();
    expect(userId.length > 0).toBe(true);

    const createdNoGrantFields = await User.Create(
      {
        Username: uid('ucovg'),
        PasswordHash: 'test',
        CompanyId: mainId,
        IsActive: true,
        Grants: { create: [] },
      } as any,
      ['Id'] as any
    );
    expect(String(createdNoGrantFields?.Id || '').trim().length > 0).toBe(true);

    const other = await User.Create(
      {
        Username: uid('ucov2'),
        PasswordHash: 'test',
        CompanyId: mainId,
        IsActive: true,
      } as any,
      ['Id'] as any
    );
    const otherId = String(other?.Id || '').trim();

    await expectThrows(
      () => User.Update(['Id', 'in', [userId, otherId]] as any, { Grants: { create: [] } } as any, ['Id'] as any),
      'multi-user grants'
    );
    const updated = await User.Update(['Id', '=', userId] as any, { Grants: {} } as any, ['Id'] as any);
    expect(Array.isArray(updated)).toBe(true);

    await User.UpdateById(
      userId,
      {
        FirstName: 'Patched',
        Grants: {},
      } as any,
      ['Id', { Grants: ['Id'] }] as any
    );
    await User.Update(['Id', '=', userId] as any, { Username: uid('uren') } as any, ['Id'] as any);

    const browsed = await User.Browse(userId, ['Id', 'CompanyIds'] as any);
    expect(String((browsed as any)?.Id || '')).toBe(userId);

    const many = await User.BrowseMany([userId, otherId], ['Id'] as any);
    expect((many || []).length >= 1).toBe(true);

    const copy = await User.Copy(otherId, { Username: uid('ucopy') } as any);
    const copyId = String(copy?.Id || copy || '').trim();
    expect(copyId.length > 0).toBe(true);

    await User.Delete(['Id', '=', copyId] as any);
    await User.Restore(['Id', '=', copyId] as any);
    await User.DeleteById(copyId);
    await User.RestoreById(copyId);
    await User.DeleteById(copyId);

    await User.DeleteById(otherId);

    await expectThrows(
      () =>
        User.Create(
          {
            Username: uid('ubadg'),
            PasswordHash: 'test',
            CompanyId: mainId,
            IsActive: true,
            Grants: { replace: [] },
          } as any,
          ['Id'] as any
        ),
      'bad grant create'
    );

    const { withTrustPasswordWrite } = await import('./_password_write_trust_context');
    await withTrustPasswordWrite(async () => {
      await User.UpdateById(userId, { FirstName: 'Pw', Password: 'new-secret-1' } as any, ['Id'] as any);
    });

    const marker = uid('mpw2');
    const ids: string[] = [];
    for (const suffix of ['a', 'b']) {
      const row = await User.Create(
        {
          Username: `${marker}_${suffix}`,
          PasswordHash: 'test',
          FirstName: marker,
          LastName: suffix,
          CompanyId: mainId,
          IsActive: true,
        } as any,
        ['Id'] as any
      );
      ids.push(String(row?.Id || '').trim());
    }
    await withTrustPasswordWrite(async () => {
      await expectThrows(
        () =>
          User.Update(['FirstName', '=', marker] as any, { Password: 'shared-pass-2', Email: `${marker}@shared.example.com` } as any, ['Id'] as any),
        'multi-user password email'
      );
    });
  });
});
