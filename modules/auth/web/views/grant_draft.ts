// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { grantRefId } from './grant_company_tree';

export type GrantDraftRow = {
  Id?: string;
  UserId?: unknown;
  RoleId?: unknown;
  GrantCompanyId?: unknown;
  GrantAllCompanies?: boolean;
};

/** Stable identity for a grant row: stored id, otherwise user/role/scope. */
export function grantDraftKey(row: GrantDraftRow): string {
  const id = String(row.Id || '').trim();
  if (id && !id.startsWith('draft:')) return id;
  const userId = grantRefId(row.UserId);
  const roleId = grantRefId(row.RoleId);
  const scope = row.GrantAllCompanies === true ? '__all__' : grantRefId(row.GrantCompanyId);
  return `draft:${userId}:${roleId}:${scope}`;
}
