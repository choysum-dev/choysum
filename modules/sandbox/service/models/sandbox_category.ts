// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, lockRowsById, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { Constraint } from '@/core/service/api/constraint';
import { type QueryCondition, type SoftDeleteOptions } from '@/core/service/api/query';
import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type MetaModelDataModel from '@/meta/service/models/model_data';
import { _lt, _t } from '../i18n';
import { GrpcCode, SandboxErrCode, throwSandboxError } from '../error';

const MetaModelData = createServiceByModel<typeof MetaModelDataModel>('meta.MetaModelData');

/** Bootstrap xml_id whose ResId is the immutable category-tree lock anchor. */
const CATEGORY_TREE_ANCHOR_XML_ID = 'sandbox.category_root';

/** Stored-parent lock attempts before a parent write fails closed. */
let categoryParentLockAttempts = 4;

/**
 * Override stored-parent lock attempts in tests.
 * Pass `null` to restore the default of 4.
 */
export function __setSandboxCategoryParentLockAttemptsForTest(attempts: number | null): void {
  categoryParentLockAttempts = attempts == null ? 4 : Math.max(0, Math.floor(attempts));
}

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
   * Lock the parent row before insert so concurrent parent writes serialize.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    await lockCategoryParentWrites([], [normalizeRefId((value as { ParentId?: unknown }).ParentId)]);
    return super.Create(value, returnFields);
  }

  /**
   * Lock every parent in the batch before insert.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F,
  ): Promise<any> {
    const parentIds = (values || []).map(value => normalizeRefId((value as { ParentId?: unknown }).ParentId));
    await lockCategoryParentWrites([], parentIds);
    return super.CreateMany(values, returnFields);
  }

  /**
   * Discover matched rows, then lock them with stored and new parents in id order.
   */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    if (Object.prototype.hasOwnProperty.call(values || {}, 'ParentId')) {
      const rows = await SandboxCategory.Search(condition as QueryCondition<SandboxCategory>, {
        fields: ['Id'],
        ...(options || {}),
      });
      await lockCategoryParentWrites(
        rows.map(row => String(row.Id || '').trim()),
        [normalizeRefId((values as { ParentId?: unknown }).ParentId)],
      );
    }
    return super.Update(condition as any, values as any, returnFields as any, options);
  }

  /**
   * Lock this row and the new parent before a ParentId rewrite.
   */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    if (Object.prototype.hasOwnProperty.call(values || {}, 'ParentId')) {
      await lockCategoryParentWrites(
        [String(id || '').trim()],
        [normalizeRefId((values as { ParentId?: unknown }).ParentId)],
      );
    }
    return super.UpdateById(id, values, returnFields, options);
  }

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

/**
 * Serialize category parent writes on the bootstrap xml_id row, then lock
 * mutated rows, stored parents, and new parents in id order. Stored parents
 * are re-read after the lock so a parent rewrite that landed before the row
 * lock still serializes. Inclusive of soft-deleted rows so a restored child
 * still serializes. Missing anchors and an unstable lock set fail closed.
 */
async function lockCategoryParentWrites(recordIds: string[], parentIds: Array<string | null>): Promise<void> {
  const storedIds = recordIds.map(id => String(id || '').trim()).filter(Boolean);
  const newParentIds = parentIds.map(id => String(id || '').trim()).filter(Boolean);
  if (!storedIds.length && !newParentIds.length) return;

  await lockCategoryTreeMutex();
  const locked = new Set<string>();

  for (let attempt = 0; attempt < categoryParentLockAttempts; attempt++) {
    const storedParents = await readCategoryParentIds(storedIds);
    const lockIds = [...storedIds, ...newParentIds, ...storedParents];
    await lockRowsById(SandboxCategory as unknown as ModelCtor<BaseModel>, lockIds, { withDeleted: true });
    for (const id of lockIds) locked.add(id);
    if (!storedIds.length) return;

    const lockedParents = await readCategoryParentIds(storedIds);
    if (lockedParents.every(parentId => locked.has(parentId))) return;
  }

  throwSandboxError(
    SandboxErrCode.INVALID_ARGUMENT,
    _t('Category parent lock could not be stabilized', {
      scope: 'service/models/sandbox_category@lockCategoryParentWrites',
    }),
    GrpcCode.InvalidArgument,
    { field: 'ParentId' },
  );
}

/**
 * Lock the sandbox.category_root row so concurrent parent rewrites share one
 * wait order. The xml_id ResId stays stable when Code or Name changes.
 */
async function lockCategoryTreeMutex(): Promise<void> {
  const anchor = await resolveCategoryTreeAnchorId();
  const rows = await SandboxCategory.Search(['Id', '=', anchor] as any, {
    fields: ['Id'],
    withDeleted: true,
    limit: 1,
  } as any);
  if (!rows[0]) {
    throwSandboxError(
      SandboxErrCode.INVALID_ARGUMENT,
      _t('Category tree lock anchor is missing', {
        scope: 'service/models/sandbox_category@lockCategoryTreeMutex',
      }),
      GrpcCode.InvalidArgument,
      { field: 'ParentId' },
    );
  }
  await lockRowsById(SandboxCategory as unknown as ModelCtor<BaseModel>, [anchor], { withDeleted: true });
}

/** Resolve sandbox.category_root to its row Id; deny-default ACL must not hide the mapping. */
async function resolveCategoryTreeAnchorId(): Promise<string> {
  const resId = await withPermissionGraphBypass(async () => MetaModelData.RefOrNull(CATEGORY_TREE_ANCHOR_XML_ID));
  const anchor = String(resId || '').trim();
  if (!anchor) {
    throwSandboxError(
      SandboxErrCode.INVALID_ARGUMENT,
      _t('Category tree lock anchor is missing', {
        scope: 'service/models/sandbox_category@lockCategoryTreeMutex',
      }),
      GrpcCode.InvalidArgument,
      { field: 'ParentId' },
    );
  }
  return anchor;
}

/** Read stored ParentId values, including soft-deleted rows. */
async function readCategoryParentIds(recordIds: string[]): Promise<string[]> {
  if (!recordIds.length) return [];
  const stored = await SandboxCategory.Search(['Id', 'in', recordIds] as any, {
    fields: ['Id', 'ParentId'],
    withDeleted: true,
  } as any);
  return stored
    .map(row => normalizeRefId((row as { ParentId?: unknown }).ParentId) || '')
    .filter(Boolean);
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
