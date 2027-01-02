// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { newAuthError, GrpcCode, AuthErrCode } from '../error';
import { _t } from '../i18n';

/** Role row loaded for Activate/Deactivate. */
export type RoleActiveRow = {
  Id: string;
  Code: string;
  IsActive: boolean;
};

async function roleModel() {
  const { default: Role } = await import('./role');
  return Role;
}

/** Load Activate/Deactivate rows in request order; missing ids fail the batch. */
export async function loadRoleActiveRows(ids: string[]): Promise<RoleActiveRow[]> {
  const Role = await roleModel();
  const found = await Role.Search(['Id', 'in', ids] as any, {
    fields: ['Id', 'Code', 'IsActive'],
    limit: ids.length,
  } as any);
  const byId = new Map<string, RoleActiveRow>();
  for (const row of found || []) {
    const id = String((row as { Id?: unknown }).Id || '').trim();
    if (!id) continue;
    byId.set(id, {
      Id: id,
      Code: String((row as { Code?: unknown }).Code || ''),
      IsActive: (row as { IsActive?: unknown }).IsActive !== false,
    });
  }
  const ordered: RoleActiveRow[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      throw newAuthError({
        code: AuthErrCode.ROLE_NOT_FOUND,
        message: _t('Role not found', { scope: 'service/models/role' }),
      }).withGrpcCode(GrpcCode.NotFound);
    }
    ordered.push(row!);
  }
  return ordered;
}
