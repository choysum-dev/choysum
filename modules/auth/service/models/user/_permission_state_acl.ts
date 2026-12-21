// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import RoleMethodAccess from '../role_method_access';
import { groupRowsByRoleId, type MethodAccessRow } from './_pack_eval';

export type PackMethodIndex = {
  methodRowsByRole: Map<string, MethodAccessRow[]>;
};

/**
 * Map a role id to its scope keys ('*' or per-company).
 */
export function applyToScope(roleId: string, roleScopesById: Record<string, { global: boolean; companies: string[] }>, fn: (companyKey: string) => void): void {
  const scope = roleScopesById?.[roleId];
  if (!scope) return;
  if (scope.global) fn('*');
  else for (const cid of scope.companies || []) fn(cid);
}

/**
 * Roles that apply to a PermissionState company bucket.
 * `*` is global roles; a company bucket is global ∪ roles scoped to that company.
 */
export function rolesForCompanyKey(
  companyKey: string,
  roleIds: string[],
  roleScopesById: Record<string, { global: boolean; companies: string[] }>
): string[] {
  const out: string[] = [];
  for (const roleId of roleIds || []) {
    const scope = roleScopesById?.[roleId];
    if (!scope) continue;
    if (scope.global) {
      out.push(roleId);
      continue;
    }
    if (companyKey !== '*' && (scope.companies || []).includes(companyKey)) out.push(roleId);
  }
  return out;
}

/**
 * Load RoleMethodAccess rows for PermissionState, grouped by RoleId.
 * Source=ui rows are ignored; pack Method uses manual rows only.
 */
export async function loadPermissionStateMethodPacks(roleIds: string[]): Promise<PackMethodIndex> {
  const accessesRaw = await RoleMethodAccess.Search(['RoleId', 'in', roleIds], {
    fields: ['Id', 'RoleId', 'MetaServiceId', 'MetaModelId', 'MetaApplicationId', 'Allow', 'Source'],
    limit: 50000,
  });
  const accesses = (accessesRaw || []).filter(a => String(a.Source || 'manual').toLowerCase() !== 'ui') as MethodAccessRow[];
  return { methodRowsByRole: groupRowsByRoleId(accesses, roleIds) };
}
