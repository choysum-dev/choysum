// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';
import { withAuthIsActiveInternalWrite } from '@/auth/service/models/_is_active_write';
import { createServiceByModel } from '@/core/service/rpc';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { ChoysumError } from '@/core/service/error';
import { uid } from '@/auth/service/tests/_request_context_fixtures';
import { getUserId } from '@/core/service/api/context';

async function mainCompanyId(): Promise<string> {
  type Company = typeof import('@/base/service/models/company').default;
  const CompanyService = createServiceByModel<Company>('base.Company');
  const companies = await (CompanyService as any).Search(['Code', '=', 'MAIN'] as any, {
    fields: ['Id'],
    limit: 1,
  } as any);
  return String(companies?.[0]?.Id || '').trim();
}

async function createTestUser(prefix: string): Promise<{ id: string; username: string }> {
  const companyId = await mainCompanyId();
  const username = uid(prefix);
  const created = await User.Create(
    {
      Username: username,
      Email: `${username}@example.com`,
      PasswordHash: 'test',
      FirstName: 'Act',
      LastName: 'User',
      CompanyId: companyId,
      CompanyIds: [companyId],
      IsActive: true,
    } as any,
    ['Id', 'Username'] as any,
  );
  return { id: String((created as any).Id), username: String((created as any).Username || username) };
}

test('auth.user: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  await withPermissionGraphBypass(async () => {
    const { id, username } = await createTestUser('uact');

    let bypassErr: unknown;
    try {
      await User.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
    } catch (err) {
      bypassErr = err;
    }
    expect(bypassErr instanceof ChoysumError).toBe(true);
    expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);
    expect(Boolean((await User.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

    const deactivated = await User.Deactivate({ Ids: [id] });
    expect(deactivated.Records).toEqual([{ Id: id, Username: username, IsActive: false }]);
    expect(Boolean((await User.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);

    const activated = await User.Activate({ Ids: [id] });
    expect(activated.Records).toEqual([{ Id: id, Username: username, IsActive: true }]);
    expect(Boolean((await User.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

    await User.UpdateById(id, { FirstName: 'Renamed' } as any, ['Id', 'FirstName'] as any);
    expect(Boolean((await User.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
  });
});

test('auth.user: Create can set IsActive false', async () => {
  await withPermissionGraphBypass(async () => {
    const companyId = await mainCompanyId();
    const username = uid('uinact');
    const created = await User.Create(
      {
        Username: username,
        Email: `${username}@example.com`,
        PasswordHash: 'test',
        CompanyId: companyId,
        CompanyIds: [companyId],
        IsActive: false,
      } as any,
      ['Id', 'IsActive'] as any,
    );
    expect(Boolean((created as any).IsActive)).toBe(false);
    const activated = await User.Activate({ Ids: [String((created as any).Id)] });
    expect(activated.Records[0]?.IsActive).toBe(true);
  });
});

test('auth.user: Activate/Deactivate require Ids', async () => {
  await withPermissionGraphBypass(async () => {
    let activateErr: unknown;
    try {
      await User.Activate({ Ids: [''] });
    } catch (err) {
      activateErr = err;
    }
    expect(activateErr instanceof ChoysumError).toBe(true);

    let deactivateErr: unknown;
    try {
      await User.Deactivate({ Ids: [] });
    } catch (err) {
      deactivateErr = err;
    }
    expect(deactivateErr instanceof ChoysumError).toBe(true);
  });
});

test('auth.user: Deactivate rejects the current session user', async () => {
  await withPermissionGraphBypass(async () => {
    const sessionId = String(getUserId() || '').trim();
    expect(sessionId).toBeTruthy();
    let err: unknown;
    try {
      await User.Deactivate({ Ids: [sessionId] });
    } catch (caught) {
      err = caught;
    }
    expect(err instanceof ChoysumError).toBe(true);
    expect(String((err as ChoysumError).message || '')).toMatch(/current user/i);
    expect(Boolean((await User.Browse(sessionId, ['IsActive'] as any) as any).IsActive)).toBe(true);
  });
});

test('auth.user: Activate/Deactivate fail closed on a missing Id', async () => {
  await withPermissionGraphBypass(async () => {
    let activateErr: unknown;
    try {
      await User.Activate({ Ids: ['missing-user-id'] });
    } catch (err) {
      activateErr = err;
    }
    expect(activateErr instanceof ChoysumError).toBe(true);

    let deactivateErr: unknown;
    try {
      await User.Deactivate({ Ids: ['missing-user-id'] });
    } catch (err) {
      deactivateErr = err;
    }
    expect(deactivateErr instanceof ChoysumError).toBe(true);
  });
});

test('auth.user: Activate/Deactivate fail when Browse misses a loaded row', async () => {
  await withPermissionGraphBypass(async () => {
    const { id } = await createTestUser('ubrowse');
    const origBrowse = User.Browse.bind(User);
    (User as any).Browse = async () => null;
    try {
      let err: unknown;
      try {
        await User.Deactivate({ Ids: [id] });
      } catch (caught) {
        err = caught;
      }
      expect(err instanceof ChoysumError).toBe(true);
    } finally {
      (User as any).Browse = origBrowse;
    }
    await User.Deactivate({ Ids: [id] });
    (User as any).Browse = async () => null;
    try {
      let err: unknown;
      try {
        await User.Activate({ Ids: [id] });
      } catch (caught) {
        err = caught;
      }
      expect(err instanceof ChoysumError).toBe(true);
    } finally {
      (User as any).Browse = origBrowse;
    }
    await User.Activate({ Ids: [id] });
  });
});

test('auth.user: nested IsActive writes keep the inner gate until the outer call finishes', async () => {
  await withPermissionGraphBypass(async () => {
    const { id } = await createTestUser('unest');
    await withAuthIsActiveInternalWrite('User', id, async () => {
      await withAuthIsActiveInternalWrite('User', id, async () => {
        await User.UpdateById(id, { FirstName: 'Nested' } as any, ['Id', 'FirstName'] as any);
      });
      await User.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
    });
    expect(Boolean((await User.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);
    await User.Activate({ Ids: [id] });
  });
});
