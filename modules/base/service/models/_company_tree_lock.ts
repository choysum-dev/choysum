// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { lockRowsById } from '@/core/service';
import type { ModelCtor } from '@/core/service';
import type BaseModel from '@/core/service/orm/model/model';
import { newBaseError, BaseErrCode, GrpcCode } from '../error';
import { _t } from '../i18n';
import { normalizeRefId } from '@/core/service/utils/normalization';

const companyParentLockAttempts = 8;

/** Serialize company-tree parent rewrites by locking the affected company rows. */
export async function lockCompanyTreeRows(ids: Array<string | null | undefined>): Promise<void> {
  const { default: CompanyModel } = await import('./company');
  await lockRowsById(CompanyModel as unknown as ModelCtor<BaseModel>, ids, { withDeleted: true });
}

async function collectCompanyAncestorIds(seedIds: string[]): Promise<string[]> {
  const { default: CompanyModel } = await import('./company');
  const seen = new Set<string>();
  const queue = [...seedIds];
  while (queue.length) {
    const id = String(queue.shift() || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rows = await CompanyModel.Search(['Id', '=', id] as any, {
      fields: ['Id', 'ParentId'],
      withDeleted: true,
      limit: 1,
    } as any);
    const parentId = normalizeRefId((rows?.[0] as { ParentId?: unknown } | undefined)?.ParentId);
    if (parentId && !seen.has(parentId)) queue.push(parentId);
  }
  return [...seen];
}

/**
 * Lock the ancestor chain of the moved rows and of the new parent, then
 * re-read ancestors so a parent rewrite that landed before the lock still
 * serializes. An unstable lock set fails closed.
 */
export async function lockCompanyTreeWrite(
  targetIds: Array<string | null | undefined>,
  parentIds: Array<string | null | undefined>,
): Promise<void> {
  const seeds = [...targetIds, ...parentIds].map(id => String(id || '').trim()).filter(Boolean);
  if (!seeds.length) return;

  const locked = new Set<string>();
  for (let attempt = 0; attempt < companyParentLockAttempts; attempt++) {
    const ancestors = await collectCompanyAncestorIds(seeds);
    await lockCompanyTreeRows(ancestors);
    for (const id of ancestors) locked.add(id);
    const lockedAncestors = await collectCompanyAncestorIds(seeds);
    if (lockedAncestors.every(id => locked.has(id))) return;
  }

  throw newBaseError({
    code: BaseErrCode.FAILED_PRECONDITION,
    message: _t('Company parent lock could not be stabilized', {
      scope: 'service/models/_company_tree_lock@lockCompanyTreeWrite',
    }),
  }).withGrpcCode(GrpcCode.FailedPrecondition);
}
