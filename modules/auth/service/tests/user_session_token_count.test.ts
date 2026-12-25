// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Session from '@/auth/service/models/session';
import Token from '@/auth/service/models/token';
import User from '@/auth/service/models/user/user';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';

test('User.SessionCount and TokenCount match live session and non-revoked token rows', async () => {
  const users = await withPermissionGraphBypass(async () =>
    User.Search(['Username', '=', 'admin'] as any, { fields: ['Id'], limit: 1 } as any)
  );
  const userId = String(users?.[0]?.Id || '').trim();
  expect(userId.length > 0).toBe(true);

  const sessionCount = await withPermissionGraphBypass(async () => Session.Count(['UserId', '=', userId] as any));
  const tokenCount = await withPermissionGraphBypass(async () =>
    Token.Count({
      And: [
        ['UserId', '=', userId],
        ['Revoked', '=', false],
      ],
    } as any)
  );

  const row = (await withPermissionGraphBypass(async () =>
    User.Browse(userId, ['Id', 'SessionCount', 'TokenCount'] as any)
  )) as { SessionCount?: unknown; TokenCount?: unknown } | null;

  expect(row).toBeTruthy();
  expect(Number(row?.SessionCount)).toBe(sessionCount);
  expect(Number(row?.TokenCount)).toBe(tokenCount);
});
