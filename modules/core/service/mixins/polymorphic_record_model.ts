// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { QueryCondition, OrderBy } from '../api/query';
import type { FieldSelection } from '../api/selection';
import type { Selectable } from '../orm/repository/types';
import BaseModel from '../orm/model/model';
import type { ModelCtor, RowOf } from '../orm/model/types';
import { normalizeLimit } from '../utils/normalization';

/** Hard cap for SearchByRecord limit (Comments default page is smaller). */
export const SEARCH_BY_RECORD_MAX_LIMIT = 200;

/** Keyset cursor: rows strictly older than this (CreatedAt, Id) pair. */
export type SearchByRecordBefore = {
  CreatedAt: string | number | Date;
  Id: string;
};

/** Optional paging / field selection for SearchByRecord. */
export type SearchByRecordOptions<T = unknown> = {
  fields?: FieldSelection<T>;
  /** Omit = unbounded (legacy). Clamped to {@link SEARCH_BY_RECORD_MAX_LIMIT}. */
  limit?: number;
  before?: SearchByRecordBefore;
};

function clampSearchByRecordLimit(raw: unknown): number | undefined {
  const n = normalizeLimit(raw);
  if (n == null) return undefined;
  return Math.min(n, SEARCH_BY_RECORD_MAX_LIMIT);
}

/**
 * Normalize a before cursor timestamp to the stored datetime form (ISO / Date).
 * Epoch-ms numbers from FE would otherwise mismatch ISO text columns (SQLite).
 */
function normalizeSearchByRecordBeforeAt(
  value: string | number | Date
): string | number | Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const asDate = new Date(value);
    return Number.isNaN(asDate.getTime()) ? null : asDate.toISOString();
  }
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (/^-?\d+$/.test(text)) {
    const asDate = new Date(Number(text));
    return Number.isNaN(asDate.getTime()) ? null : asDate.toISOString();
  }
  return text;
}

/**
 * Shared SearchByRecord skeleton for models keyed by polymorphic Model + ResId
 * (message.Message / message.Follower, audit.RecordEvent, …).
 *
 * Lives in core so platform apps may `extends` it without cross-Application
 * coupling between message and audit. Subclasses override the protected static
 * hooks for domain errors, probe, and order. Must be the module default export
 * so `@Model` classes can `extends` it.
 */
export default abstract class PolymorphicRecordModel extends BaseModel {
  /** Order field for SearchByRecord (message and audit use CreatedAt). */
  protected static polymorphicOrderByField(): string {
    return 'CreatedAt';
  }

  /** Denied message passed to the module target-record probe. */
  protected static polymorphicDeniedMessage(): string {
    return 'Access is not allowed for this record';
  }

  /** Raise domain INVALID_ARGUMENT when Model/ResId are missing. */
  protected static raisePolymorphicInvalidArgument(_message: string): never {
    throw new Error('raisePolymorphicInvalidArgument must be overridden');
  }

  /** Assert the caller can Search the underlying business record. */
  protected static async assertPolymorphicTargetReadable(_model: string, _resId: string): Promise<void> {
    throw new Error('assertPolymorphicTargetReadable must be overridden');
  }

  /**
   * Searches this model's rows for one target record after a readability probe.
   *
   * Without `limit`, returns all matching rows in CreatedAt asc (legacy).
   * With `limit`, returns the newest window (or older than `before`) in CreatedAt asc.
   */
  public static async SearchByRecord<C extends ModelCtor>(
    this: C & typeof PolymorphicRecordModel,
    model: string,
    resId: string,
    fields?: FieldSelection<RowOf<C>>,
    options?: SearchByRecordOptions<RowOf<C>>
  ): Promise<Array<Partial<RowOf<C>>>> {
    const m = String(model || '').trim();
    const id = String(resId || '').trim();
    if (!m || !id) {
      this.raisePolymorphicInvalidArgument('SearchByRecord requires Model and ResId');
    }
    await this.assertPolymorphicTargetReadable(m, id);

    const resolvedFields = fields ?? options?.fields;
    const limit = clampSearchByRecordLimit(options?.limit);
    const orderField = this.polymorphicOrderByField();
    const orderFieldKey = orderField as Extract<keyof Selectable<RowOf<C>>, string>;
    const idFieldKey = 'Id' as Extract<keyof Selectable<RowOf<C>>, string>;

    const andParts: unknown[] = [
      ['Model', '=', m],
      ['ResId', '=', id],
    ];

    const before = options?.before;
    if (before) {
      const beforeId = String(before.Id || '').trim();
      const beforeAt = normalizeSearchByRecordBeforeAt(before.CreatedAt);
      if (beforeId && beforeAt != null) {
        andParts.push({
          Or: [
            [orderField, '<', beforeAt],
            {
              And: [
                [orderField, '=', beforeAt],
                ['Id', '<', beforeId],
              ],
            },
          ],
        });
      }
    }

    const condition = { And: andParts } as QueryCondition<RowOf<C>>;

    if (limit == null) {
      return this.Search(condition, {
        fields: resolvedFields,
        orderBy: {
          field: orderFieldKey,
          order: 'asc',
        } satisfies OrderBy<RowOf<C>>,
      }) as unknown as Promise<Array<Partial<RowOf<C>>>>;
    }

    const rows = (await this.Search(condition, {
      fields: resolvedFields,
      limit,
      orderBy: [
        { field: orderFieldKey, order: 'desc' },
        { field: idFieldKey, order: 'desc' },
      ] satisfies OrderBy<RowOf<C>>[],
    })) as Array<Partial<RowOf<C>>>;
    return rows.slice().reverse();
  }
}
