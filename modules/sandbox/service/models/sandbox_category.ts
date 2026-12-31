// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, lockRowsById, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import { Constraint } from '@/core/service/api/constraint';
import { type QueryCondition, type SoftDeleteOptions } from '@/core/service/api/query';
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
 * Serialize category parent writes on one anchor row, then lock mutated rows,
 * stored parents, and new parents in id order. The anchor is the ROOT category
 * when it exists, otherwise the lowest category id. Stored parents are re-read
 * after the lock so a parent rewrite that landed before the row lock still
 * serializes. Inclusive of soft-deleted rows so a restored child still serializes.
 */
async function lockCategoryParentWrites(recordIds: string[], parentIds: Array<string | null>): Promise<void> {
  const storedIds = recordIds.map(id => String(id || '').trim()).filter(Boolean);
  const newParentIds = parentIds.map(id => String(id || '').trim()).filter(Boolean);
  if (!storedIds.length && !newParentIds.length) return;

  await lockCategoryTreeMutex();
  const locked = new Set<string>();

  for (let attempt = 0; attempt < 4; attempt++) {
    const storedParents = await readCategoryParentIds(storedIds);
    const lockIds = [...storedIds, ...newParentIds, ...storedParents];
    await lockRowsById(SandboxCategory as unknown as ModelCtor<BaseModel>, lockIds, { withDeleted: true });
    for (const id of lockIds) locked.add(id);
    if (!storedIds.length) return;

    const lockedParents = await readCategoryParentIds(storedIds);
    if (lockedParents.every(parentId => locked.has(parentId))) return;
  }
  await lockRowsById(
    SandboxCategory as unknown as ModelCtor<BaseModel>,
    [...storedIds, ...newParentIds, ...(await readCategoryParentIds(storedIds))],
    { withDeleted: true },
  );
}

/** Lock one shared category row so concurrent parent rewrites cannot invert wait order. */
async function lockCategoryTreeMutex(): Promise<void> {
  const roots = await SandboxCategory.Search(['Code', '=', 'ROOT'] as any, {
    fields: ['Id'],
    withDeleted: true,
    limit: 1,
  } as any);
  let anchor = String((roots[0] as { Id?: string } | undefined)?.Id || '').trim();
  if (!anchor) {
    const rows = await SandboxCategory.Search([] as any, {
      fields: ['Id'],
      withDeleted: true,
    } as any);
    anchor = rows
      .map(row => String((row as { Id?: string }).Id || '').trim())
      .filter(Boolean)
      .sort()[0] || '';
  }
  if (!anchor) return;
  await lockRowsById(SandboxCategory as unknown as ModelCtor<BaseModel>, [anchor], { withDeleted: true });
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
