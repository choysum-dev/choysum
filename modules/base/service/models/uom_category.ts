// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import type { ModelCtor, RowOf } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import type { FieldSelection, Insertable, Updateable } from '@/core/service/api';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { _lt } from '../i18n';
import { normalizeCodeOptional } from './_base_bridge';
import UoM from './uom';

function isReferenceUnit(row: unknown): boolean {
  return !!row && typeof row === 'object' && (row as { IsReference?: unknown }).IsReference === true;
}

function sortUnitRows(rows: unknown[]): unknown[] {
  return [...rows].sort((left, right) => Number(isReferenceUnit(right)) - Number(isReferenceUnit(left)));
}

/** Nested Units writes create rows one by one; reference units must land first. */
function withReferenceUnitsFirst<T extends { Units?: unknown }>(values: T): T {
  if (!values || !Object.prototype.hasOwnProperty.call(values, 'Units')) return values;
  const units = values.Units;
  if (Array.isArray(units)) {
    return { ...values, Units: sortUnitRows(units) };
  }
  if (units && typeof units === 'object') {
    const patch = { ...(units as Record<string, unknown>) };
    if (Array.isArray(patch.create)) patch.create = sortUnitRows(patch.create);
    if (Array.isArray(patch.replace)) patch.replace = sortUnitRows(patch.replace);
    return { ...values, Units: patch };
  }
  return values;
}

@Model('UoMCategory', {
  orderBy: [{ field: 'Name', order: 'asc' }],
})
export default class UoMCategory extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    notNull: true,
    translate: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'base.model.UoMCategory.fields' }),
  })
  Name: string;

  @Field({
    type: 'varchar',
    size: 40,
    unique: true,
    index: true,
    string: _lt('Code', { scope: 'base.model.UoMCategory.fields' }),
  })
  Code?: string | null;

  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => UoM, inverseField: 'CategoryId' },
    string: _lt('Units', { scope: 'base.model.UoMCategory.fields' }),
  })
  Units?: UoM[];

  @Constraint<UoMCategory>(['Code'])
  async validateUoMCategoryConstraint(): Promise<void> {
    if (this.Code != null) {
      // Preserve null from normalizeCodeOptional so update can persist SQL NULL.
      this.Code = normalizeCodeOptional(this.Code);
    }
  }

  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    return super.Create(withReferenceUnitsFirst(value as { Units?: unknown }) as any, returnFields as any);
  }

  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F,
  ): Promise<any> {
    return super.CreateMany(
      (values || []).map(value => withReferenceUnitsFirst(value as { Units?: unknown })) as any,
      returnFields as any,
    );
  }

  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    query: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    return super.Update(
      query as any,
      withReferenceUnitsFirst((values || {}) as { Units?: unknown }) as any,
      returnFields as any,
      options,
    );
  }

  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    return super.UpdateById(
      id,
      withReferenceUnitsFirst((values || {}) as { Units?: unknown }) as any,
      returnFields as any,
      options,
    );
  }
}
