// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { grantDraftKey } from './grant_draft';

test('grantDraftKey prefers stored id and otherwise uses user role scope', () => {
  expect(grantDraftKey({ Id: 'g1', UserId: 'u1', RoleId: 'r1', GrantAllCompanies: true })).toBe('g1');
  expect(
    grantDraftKey({
      UserId: { Id: 'u1' },
      RoleId: { Id: 'r1' },
      GrantAllCompanies: false,
      GrantCompanyId: { Id: 'c1' },
    }),
  ).toBe('draft:u1:r1:c1');
});
