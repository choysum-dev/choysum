// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { MessageErrCode, newMessageError } from '../error';
import { _lt } from '../i18n';

/** Default V1 subtype internal name for comment/discussion notifications. */
export const MESSAGE_SUBTYPE_DISCUSSIONS = 'discussions';

function throwDiscussionsProtected(action: string): never {
  throw newMessageError({
    code: MessageErrCode.INVALID_ARGUMENT,
    message: `MessageSubtype ${action} is not allowed for InternalName=${MESSAGE_SUBTYPE_DISCUSSIONS}`,
  });
}

function isDiscussionsInternalName(value: unknown): boolean {
  return String(value ?? '').trim() === MESSAGE_SUBTYPE_DISCUSSIONS;
}

/**
 * Message subtype for follower subscription granularity.
 * V1 seeds `discussions` only; other subtypes are reserved for later fan-out filters.
 * Table: message_message_subtype.
 */
@Model('MessageSubtype', {
  application: 'message',
  softDelete: false,
  orderBy: { field: 'InternalName', order: 'asc' },
})
export default class MessageSubtype extends BaseModel {
  @Field({
    type: 'varchar',
    size: 64,
    notNull: true,
    index: true,
    unique: true,
    string: _lt('Internal Name', { scope: 'message.model.MessageSubtype.fields' }),
  })
  InternalName: string;

  @Field({
    type: 'varchar',
    size: 255,
    notNull: true,
    string: _lt('Name', { scope: 'message.model.MessageSubtype.fields' }),
  })
  Name: string;

  @Field({
    type: 'text',
    string: _lt('Description', { scope: 'message.model.MessageSubtype.fields' }),
  })
  Description: string | null;

  /** Blocks deleting the seeded discussions subtype (list and form). */
  static override async Delete<C extends ModelCtor>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    options?: SoftDeleteOptions
  ): Promise<number> {
    const rows = await this.Search(condition, { fields: ['Id', 'InternalName'] as never });
    if (rows.some(row => isDiscussionsInternalName((row as { InternalName?: unknown }).InternalName))) {
      throwDiscussionsProtected('Delete');
    }
    return await super.Delete<C>(condition, options);
  }

  /** Blocks DeleteById when the row is the seeded discussions subtype. */
  static override async DeleteById<C extends ModelCtor>(
    this: C,
    id: string,
    options?: SoftDeleteOptions
  ): Promise<number> {
    const rows = await this.Search(
      { And: [['Id', '=', id], ['InternalName', '=', MESSAGE_SUBTYPE_DISCUSSIONS]] } as never,
      { fields: ['Id'] as never, limit: 1 }
    );
    if (rows.length > 0) throwDiscussionsProtected('Delete');
    return await super.DeleteById<C>(id, options);
  }

  /** Blocks renaming the seeded discussions InternalName. */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    const payload = values as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(payload, 'InternalName')) {
      const next = payload.InternalName == null ? '' : String(payload.InternalName).trim();
      if (next !== MESSAGE_SUBTYPE_DISCUSSIONS) {
        const rows = await this.Search(condition, { fields: ['Id', 'InternalName'] as never });
        if (rows.some(row => isDiscussionsInternalName((row as { InternalName?: unknown }).InternalName))) {
          throwDiscussionsProtected('Update');
        }
      }
    }
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  /** Blocks renaming the seeded discussions InternalName. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    const payload = values as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(payload, 'InternalName')) {
      const next = payload.InternalName == null ? '' : String(payload.InternalName).trim();
      if (next !== MESSAGE_SUBTYPE_DISCUSSIONS) {
        const rows = await this.Search(
          { And: [['Id', '=', id], ['InternalName', '=', MESSAGE_SUBTYPE_DISCUSSIONS]] } as never,
          { fields: ['Id'] as never, limit: 1 }
        );
        if (rows.length > 0) throwDiscussionsProtected('Update');
      }
    }
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }
}
