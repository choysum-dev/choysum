// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Role from '@/auth/service/models/role';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { ChoysumError } from '@/core/service/error';

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

async function createTestRole(): Promise<{ id: string; code: string }> {
  const code = uid('RACT').slice(0, 40);
  const created = await Role.Create(
    {
      Name: uid('role'),
      Code: code,
      Description: 'activate fixture',
      IsActive: true,
      IsBuiltIn: false,
    } as any,
    ['Id', 'Code'] as any,
  );
  return { id: String((created as any).Id), code: String((created as any).Code || code) };
}

test('auth.role: UpdateById cannot change IsActive; Activate/Deactivate can', async () => {
  await withPermissionGraphBypass(async () => {
    const { id, code } = await createTestRole();

    let bypassErr: unknown;
    try {
      await Role.UpdateById(id, { IsActive: false } as any, ['Id', 'IsActive'] as any);
    } catch (err) {
      bypassErr = err;
    }
    expect(bypassErr instanceof ChoysumError).toBe(true);
    expect(String((bypassErr as ChoysumError).message || '')).toMatch(/Activate|Deactivate/i);
    expect(Boolean((await Role.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

    const deactivated = await Role.Deactivate({ Ids: [id] });
    expect(deactivated.Records).toEqual([{ Id: id, Code: code, IsActive: false }]);
    expect(Boolean((await Role.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(false);

    const activated = await Role.Activate({ Ids: [id] });
    expect(activated.Records).toEqual([{ Id: id, Code: code, IsActive: true }]);
    expect(Boolean((await Role.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

    let saveErr: unknown;
    try {
      await Role.SaveAuthz({
        Id: id,
        Values: { Name: uid('renamed'), Code: code, Description: 'save cannot flip', IsActive: false } as any,
      });
    } catch (err) {
      saveErr = err;
    }
    expect(saveErr instanceof ChoysumError).toBe(true);
    expect(Boolean((await Role.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);

    const saved = await Role.SaveAuthz({
      Id: id,
      Values: { Name: uid('renamed'), Code: code, Description: 'save keeps active' } as any,
    });
    expect(saved.Status).toBe('saved');
    expect(Boolean((await Role.Browse(id, ['IsActive'] as any) as any).IsActive)).toBe(true);
  });
});

test('auth.role: Create can set IsActive false', async () => {
  await withPermissionGraphBypass(async () => {
    const code = uid('RINACT').slice(0, 40);
    const created = await Role.Create(
      {
        Name: uid('role'),
        Code: code,
        IsActive: false,
        IsBuiltIn: false,
      } as any,
      ['Id', 'IsActive'] as any,
    );
    expect(Boolean((created as any).IsActive)).toBe(false);
    const activated = await Role.Activate({ Ids: [String((created as any).Id)] });
    expect(activated.Records[0]?.IsActive).toBe(true);
  });
});

test('auth.role: Activate/Deactivate require Ids and fail closed on a missing Id', async () => {
  await withPermissionGraphBypass(async () => {
    let activateErr: unknown;
    try {
      await Role.Activate({ Ids: [''] });
    } catch (err) {
      activateErr = err;
    }
    expect(activateErr instanceof ChoysumError).toBe(true);

    let deactivateErr: unknown;
    try {
      await Role.Deactivate({ Ids: [] });
    } catch (err) {
      deactivateErr = err;
    }
    expect(deactivateErr instanceof ChoysumError).toBe(true);

    let missingActivate: unknown;
    try {
      await Role.Activate({ Ids: ['missing-role-id'] });
    } catch (err) {
      missingActivate = err;
    }
    expect(missingActivate instanceof ChoysumError).toBe(true);

    let missingDeactivate: unknown;
    try {
      await Role.Deactivate({ Ids: ['missing-role-id'] });
    } catch (err) {
      missingDeactivate = err;
    }
    expect(missingDeactivate instanceof ChoysumError).toBe(true);
  });
});

test('auth.role: Activate/Deactivate fail when Browse misses a loaded row', async () => {
  await withPermissionGraphBypass(async () => {
    const { id } = await createTestRole();
    const origBrowse = Role.Browse.bind(Role);
    (Role as any).Browse = async () => null;
    try {
      let err: unknown;
      try {
        await Role.Deactivate({ Ids: [id] });
      } catch (caught) {
        err = caught;
      }
      expect(err instanceof ChoysumError).toBe(true);
    } finally {
      (Role as any).Browse = origBrowse;
    }
    await Role.Deactivate({ Ids: [id] });
    (Role as any).Browse = async () => null;
    try {
      let err: unknown;
      try {
        await Role.Activate({ Ids: [id] });
      } catch (caught) {
        err = caught;
      }
      expect(err instanceof ChoysumError).toBe(true);
    } finally {
      (Role as any).Browse = origBrowse;
    }
    await Role.Activate({ Ids: [id] });
  });
});
