// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { _lt, _t } from '../i18n';
import { GrpcCode, SandboxErrCode, throwSandboxError } from '../error';

/** Hierarchical category tree used by record pickers and ManyToMany tree widgets. */
@Model('SandboxCategory', { parentField: 'ParentId' })
export default class SandboxCategory extends BaseModel {
  /** Category display name. */
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'sandbox.model.SandboxCategory.fields' }),
  })
  Name: string;

  /** Unique category code. */
  @Field({
    type: 'varchar',
    size: 40,
    notNull: true,
    unique: true,
    index: true,
    string: _lt('Code', { scope: 'sandbox.model.SandboxCategory.fields' }),
    help: _lt('Unique even among deleted categories.', {
      scope: 'sandbox.model.SandboxCategory.fields',
    }),
  })
  Code: string;

  /** Optional parent category; empty means a root. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => SandboxCategory },
    condition: ['IsActive', '=', true],
    index: true,
    string: _lt('Parent', { scope: 'sandbox.model.SandboxCategory.fields' }),
    help: _lt('Leave empty for a root category. A category cannot be its own parent or a descendant of itself.', {
      scope: 'sandbox.model.SandboxCategory.fields',
    }),
  })
  ParentId?: SandboxCategory;

  /** Direct child categories. */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => SandboxCategory, inverseField: 'ParentId' },
    condition: ['IsActive', '=', true],
    string: _lt('Children', { scope: 'sandbox.model.SandboxCategory.fields' }),
  })
  Children?: SandboxCategory[];

  /** Whether pickers include this category by default. */
  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'sandbox.model.SandboxCategory.fields' }),
    help: _lt('Inactive categories stay in the tree; default pickers hide them.', {
      scope: 'sandbox.model.SandboxCategory.fields',
    }),
  })
  IsActive: boolean;

  /**
   * Reject a missing parent, a self-parent, or a parent that would form a cycle.
   */
  @Constraint<SandboxCategory>(['ParentId'])
  async assertParentNotCyclic() {
    const id = String(this.Id || '').trim();
    const parentId = normalizeRefId(this.ParentId);
    if (!parentId) return;
    if (id && parentId === id) {
      throwSandboxError(
        SandboxErrCode.INVALID_ARGUMENT,
        _t('A category cannot be its own parent'),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    const parents = await SandboxCategory.Search(['Id', '=', parentId] as any, {
      fields: ['Id', 'ParentId'],
      limit: 1,
    } as any);
    if (!parents[0]) {
      throwSandboxError(
        SandboxErrCode.INVALID_ARGUMENT,
        _t('Category parent was not found'),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    if (!id) return;
    await assertCategoryParentChain(id, parentId);
  }
}

/** Walk ancestors of parentId and reject a chain that reaches recordId. */
async function assertCategoryParentChain(recordId: string, parentId: string): Promise<void> {
  const seen = new Set<string>([recordId]);
  let cursor: string | null = parentId;
  while (cursor) {
    if (seen.has(cursor)) {
      throwSandboxError(
        SandboxErrCode.INVALID_ARGUMENT,
        _t('Category parent would create a cycle'),
        GrpcCode.InvalidArgument,
        { field: 'ParentId' },
      );
    }
    seen.add(cursor);
    const rows = await SandboxCategory.Search(['Id', '=', cursor] as any, {
      fields: ['Id', 'ParentId'],
      limit: 1,
      withDeleted: true,
    } as any);
    const row = rows[0] as { ParentId?: unknown } | undefined;
    if (!row) return;
    cursor = normalizeRefId(row.ParentId);
  }
}
