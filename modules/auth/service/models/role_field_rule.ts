// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, SqlCompute, type ModelCtor, type RowOf } from '@/core/service';
import { Onchange } from '@/core/service/api/onchange';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { clearExclusive } from '@/core/service/orm/model/clear_exclusive';
import { _lt, _t } from '../i18n';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import Role from './role';
import type MetaApplication from '@/meta/service/models/application';
import type MetaModel from '@/meta/service/models/model';
import type MetaField from '@/meta/service/models/field';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import { assertExclusiveScope } from './_rule_scope_helpers';
import { normalizeRefId } from '@/core/service/utils/normalization';

/** Field-rule operation: one row covers read or write, not both. */
export type RoleFieldRuleOp = 'read' | 'write';

const FIELD_RULE_SCOPE_FIELDS = [
  'RoleId',
  'Op',
  'MetaApplicationId',
  'MetaModelId',
  'MetaFieldId',
] as const;

/**
 * RoleFieldRule stores one field-level read or write override for a role at
 * global, application, model, or field scope.
 */
@Model('RoleFieldRule')
export default class RoleFieldRule extends AuthzMutationModel {
  /**
   * Chrome title: role · op · meta scope ids (ManyToOneId has no .Name path).
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'auth.model.RoleFieldRule.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<RoleFieldRule>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      this.$sql.field('RoleId.Code'),
      this.$sql.field('Op'),
      this.$sql.field('MetaFieldId'),
      this.$sql.field('MetaModelId'),
      this.$sql.field('MetaApplicationId')
    );
  }

  /**
   * Role that owns this field-rule entry.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Role },
    tracking: true,
    string: _lt('Role', { scope: 'auth.model.RoleFieldRule.fields' }),
  })
  RoleId: Role;

  /**
   * Application-level scope when the rule applies to an entire application.
   */
  @Field<MetaApplication>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaApplication' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    string: _lt('Application', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Leave all scopes empty for global; otherwise pick one level (field scope also needs a model).', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  MetaApplicationId?: string;

  /**
   * Model-level scope when the rule applies to an entire model.
   */
  @Field<MetaModel>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaModel' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    string: _lt('Model', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Leave all scopes empty for global; otherwise pick one level (field scope also needs a model).', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  MetaModelId?: string;

  /**
   * Field-level scope when the rule applies to one concrete field.
   */
  @Field<MetaField>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaField' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    checkConstraint: `(
        (
          (deleted_at IS NOT NULL)
          OR (meta_field_id IS NOT NULL AND meta_model_id IS NOT NULL AND meta_application_id IS NULL)
          OR (meta_field_id IS NULL AND meta_model_id IS NOT NULL AND meta_application_id IS NULL)
          OR (meta_field_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NOT NULL)
          OR (meta_field_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NULL)
        )
        AND (op IN ('read', 'write'))
      )`,
    string: _lt('Field', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Leave all scopes empty for global; otherwise pick one level (field scope also needs a model).', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  MetaFieldId?: string;

  /**
   * Whether this row targets field read or write.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'read', label: _lt('Read', { scope: 'auth.model.RoleFieldRule.fields' }) },
      { value: 'write', label: _lt('Write', { scope: 'auth.model.RoleFieldRule.fields' }) },
    ],
    tracking: true,
    string: _lt('Operation', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Each row covers one operation. Add a second row when both read and write need an override.', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  Op: RoleFieldRuleOp;

  /**
   * Whether the matched scope is allowed (`true`) or explicitly denied (`false`).
   */
  @Field({
    type: 'boolean',
    default: () => true,
    tracking: true,
    string: _lt('Allow', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Allow grants the operation at this scope; unchecking stores an explicit deny. No row falls through to a broader scope.', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  Allow: boolean;

  /** Normalize Op to read | write. */
  private static _normalizeOp(v: unknown): RoleFieldRuleOp {
    const s = String(v ?? '')
      .trim()
      .toLowerCase();
    if (s === 'read' || s === 'write') return s;
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('RoleFieldRule Op must be read or write', {
        scope: 'service/models/role_field_rule',
      }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  /** Normalize Allow to a boolean. */
  private static _normalizeAllow(v: unknown): boolean {
    if (v === true || v === false) return v;
    if (v === 1 || v === 0) return Boolean(v);
    const s = String(v ?? '')
      .trim()
      .toLowerCase();
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0') return false;
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('RoleFieldRule Allow must be a boolean', {
        scope: 'service/models/role_field_rule',
      }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  /**
   * Normalize Op/Allow. Create requires Op; Allow falls back to the field default when omitted.
   */
  private static _validateOpAllow(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    const hasOp = Object.prototype.hasOwnProperty.call(values, 'Op');
    const hasAllow = Object.prototype.hasOwnProperty.call(values, 'Allow');
    if (mode === 'create' || hasOp) {
      values.Op = this._normalizeOp(values.Op);
    }
    if (hasAllow) {
      values.Allow = this._normalizeAllow(values.Allow);
    } else if (mode === 'create') {
      values.Allow = true;
    }
  }

  /**
   * Run scope and permission validation before mutating RoleFieldRule rows.
   */
  private static _prepareValues(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    assertExclusiveScope(values, mode, 'field');
    this._validateOpAllow(values, mode);
  }

  private static _scopeKey(row: Record<string, unknown>): string {
    const roleId = normalizeRefId(row.RoleId) ?? '';
    const op = String(row.Op ?? '')
      .trim()
      .toLowerCase();
    const appId = normalizeRefId(row.MetaApplicationId) ?? '';
    const modelId = normalizeRefId(row.MetaModelId) ?? '';
    const fieldId = normalizeRefId(row.MetaFieldId) ?? '';
    return [roleId, op, appId, modelId, fieldId].join('\0');
  }

  private static _scopeCondition(row: Record<string, unknown>): QueryCondition<RoleFieldRule> {
    const roleId = normalizeRefId(row.RoleId);
    const op = String(row.Op ?? '')
      .trim()
      .toLowerCase();
    const appId = normalizeRefId(row.MetaApplicationId);
    const modelId = normalizeRefId(row.MetaModelId);
    const fieldId = normalizeRefId(row.MetaFieldId);
    const and: unknown[] = [
      ['RoleId', '=', roleId],
      ['Op', '=', op],
      appId ? ['MetaApplicationId', '=', appId] : ['MetaApplicationId', 'is', null],
      modelId ? ['MetaModelId', '=', modelId] : ['MetaModelId', 'is', null],
      fieldId ? ['MetaFieldId', '=', fieldId] : ['MetaFieldId', 'is', null],
    ];
    return { And: and } as QueryCondition<RoleFieldRule>;
  }

  private static _touchesUniqueness(values: Record<string, unknown>): boolean {
    return FIELD_RULE_SCOPE_FIELDS.some(key => Object.prototype.hasOwnProperty.call(values, key));
  }

  /** Reject a live duplicate of Role + exclusive scope + Op. */
  private static async _assertUniqueLive(row: Record<string, unknown>, excludeId?: string | null): Promise<void> {
    const rows = await this.Search(this._scopeCondition(row), {
      fields: ['Id'],
      limit: 5,
    } as never);
    const hit = (rows || []).find(r => {
      const id = normalizeRefId((r as { Id?: unknown }).Id);
      return id && id !== excludeId;
    });
    if (hit) {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('invalid RoleFieldRule: a row already exists for this role, scope, and operation', {
          scope: 'service/models/role_field_rule',
        }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
  }

  /**
   * Revive a soft-deleted Role+scope+Op row so re-granting does not leave a duplicate tombstone.
   */
  private static async _reviveSoftDeleted(values: Record<string, unknown>): Promise<string | null> {
    const rows = await this.Search(this._scopeCondition(values), {
      fields: ['Id'],
      limit: 10,
      onlyDeleted: true,
    } as never);
    const id = normalizeRefId((rows?.[0] as { Id?: unknown } | undefined)?.Id);
    if (!id) return null;
    await this.UpdateById(
      id,
      {
        Allow: this._normalizeAllow(values.Allow ?? true),
        DeletedAt: null,
      } as never,
      undefined,
      { onlyDeleted: true } as SoftDeleteOptions
    );
    return id;
  }

  /**
   * Create one RoleFieldRule row and invalidate request-scoped auth caches.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    RoleFieldRule._prepareValues(value as Record<string, unknown>, 'create');
    const revivedId = await RoleFieldRule._reviveSoftDeleted(value as Record<string, unknown>);
    if (revivedId) {
      return (await super.Browse<C, F>(revivedId, returnFields)) as RowOrProjected<RowOf<C>, F>;
    }
    await RoleFieldRule._assertUniqueLive(value as Record<string, unknown>);
    return await super.Create<C, F>(value, returnFields);
  }

  /**
   * Create multiple RoleFieldRule rows and invalidate request-scoped auth caches.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = values || [];
    for (const v of rows) RoleFieldRule._prepareValues(v as Record<string, unknown>, 'create');
    const seen = new Set<string>();
    for (const v of rows) {
      const key = RoleFieldRule._scopeKey(v as Record<string, unknown>);
      if (seen.has(key)) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('invalid RoleFieldRule: a row already exists for this role, scope, and operation', {
            scope: 'service/models/role_field_rule',
          }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }
      seen.add(key);
    }
    const out: Array<RowOrProjected<RowOf<C>, F> | undefined> = new Array(rows.length);
    const toCreate: Partial<Insertable<RowOf<C>>>[] = [];
    const createIndexes: number[] = [];
    for (let i = 0; i < rows.length; i++) {
      const v = rows[i];
      const revivedId = await RoleFieldRule._reviveSoftDeleted(v as Record<string, unknown>);
      if (revivedId) {
        out[i] = (await super.Browse<C, F>(revivedId, returnFields)) as RowOrProjected<RowOf<C>, F>;
      } else {
        await RoleFieldRule._assertUniqueLive(v as Record<string, unknown>);
        toCreate.push(v);
        createIndexes.push(i);
      }
    }
    if (toCreate.length) {
      const created = await super.CreateMany<C, F>(toCreate, returnFields);
      created.forEach((row, idx) => {
        out[createIndexes[idx]] = row;
      });
    }
    return out as Array<RowOrProjected<RowOf<C>, F>>;
  }

  private static async _assertUniqueForUpdate(
    condition: QueryCondition<RoleFieldRule>,
    values: Record<string, unknown>,
    options?: SoftDeleteOptions
  ): Promise<void> {
    if (!RoleFieldRule._touchesUniqueness(values)) return;
    const existing = await this.Search(condition, {
      fields: ['Id', ...FIELD_RULE_SCOPE_FIELDS],
      limit: 5000,
      ...(options || {}),
    } as never);
    for (const row of existing || []) {
      const rec = row as unknown as Record<string, unknown>;
      const merged = { ...rec, ...values };
      const id = normalizeRefId(rec.Id);
      await RoleFieldRule._assertUniqueLive(merged, id);
    }
  }

  /**
   * Update RoleFieldRule rows and invalidate request-scoped auth caches.
   */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    RoleFieldRule._prepareValues(values as Record<string, unknown>, 'update');
    await RoleFieldRule._assertUniqueForUpdate(condition as QueryCondition<RoleFieldRule>, values as Record<string, unknown>, options);
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  /**
   * Update one RoleFieldRule row by Id and invalidate request-scoped auth caches.
   */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    RoleFieldRule._prepareValues(values as Record<string, unknown>, 'update');
    await RoleFieldRule._assertUniqueForUpdate(['Id', '=', id] as QueryCondition<RoleFieldRule>, values as Record<string, unknown>, options);
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }

  /**
   * Reset the field scope when the model scope changes and narrow the field picker.
   */
  @Onchange<RoleFieldRule>('MetaModelId')
  OnchangeMetaModelId() {
    clearExclusive(this, ['MetaFieldId']);

    const modelId = this.MetaModelId;

    if (modelId) {
      // Narrow the field picker to the selected model
      return {
        condition: [{ field: 'MetaFieldId', condition: ['ModelId', '=', modelId] }],
      };
    } else {
      // Fallback to an always-false condition to block selection
      return {
        condition: [{ field: 'MetaFieldId', condition: ['Id', '=', '0'] }],
      };
    }
  }
}
