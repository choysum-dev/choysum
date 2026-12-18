// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, SqlCompute, type ModelCtor, type RowOf } from '@/core/service';
import { Onchange } from '@/core/service/api/onchange';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { clearExclusive } from '@/core/service/orm/model/clear_exclusive';
import { listLogicalModelSelection } from './_logical_model_registry';
import { _lt, _t } from '../i18n';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import Role from './role';
import type MetaApplication from '@/meta/service/models/application';
import type MetaModel from '@/meta/service/models/model';
import type MetaField from '@/meta/service/models/field';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import { assertExclusiveScope } from './_rule_scope_helpers';

/**
 * RoleFieldRule stores field-level read and write overrides for a role at
 * global, application, model, field, or logical-model scope.
 */
@Model('RoleFieldRule')
export default class RoleFieldRule extends AuthzMutationModel {
  /**
   * Chrome title: role · logical name or meta scope ids (ManyToOneId has no .Name path).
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
      this.$sql.field('LogicalModelName'),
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
    type: 'ManyToOneId', relation: { targetModel: 'meta.MetaField' },
    notNull: false,
      size: 20,
      index: true,
      tracking: true,
      checkConstraint: `(
        (
          (deleted_at IS NOT NULL)
          OR (meta_field_id IS NOT NULL AND meta_model_id IS NOT NULL AND meta_application_id IS NULL AND logical_model_name IS NULL)
          OR (meta_field_id IS NULL AND meta_model_id IS NOT NULL AND meta_application_id IS NULL AND logical_model_name IS NULL)
          OR (meta_field_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NOT NULL AND logical_model_name IS NULL)
          OR (meta_field_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NULL AND logical_model_name IS NOT NULL)
          OR (meta_field_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NULL AND logical_model_name IS NULL)
        )
        AND (perm_read IS NOT NULL OR perm_write IS NOT NULL)
      )`,
    string: _lt('Field', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Leave all scopes empty for global; otherwise pick one level (field scope also needs a model).', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  MetaFieldId?: string;

  /**
   * Logical model short name (@Model name without application prefix).
   * Mutually exclusive with MetaFieldId / MetaModelId / MetaApplicationId.
   * Options come from core platform-inject self-registration.
   */
  @Field({
    type: 'selection',
    selection: () => listLogicalModelSelection(),
    notNull: false,
    size: 128,
    index: true,
    tracking: true,
    string: _lt('Logical Model', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt(
      'Registered short name covering all installed host applications that inject the same model. Applies to all business fields on that logical model. Mutually exclusive with Application / Model / Field.',
      { scope: 'auth.model.RoleFieldRule.fields' }
    ),
  })
  LogicalModelName?: string | null;

  /**
   * Read permission override for the selected scope.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'allow', label: _lt('Allow', { scope: 'auth.model.RoleFieldRule.fields' }) },
      { value: 'deny', label: _lt('Deny', { scope: 'auth.model.RoleFieldRule.fields' }) },
    ],
    notNull: false,
    tracking: true,
    string: _lt('Read', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Override field visibility or editability; at least one of Read/Write must be set.', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  PermRead?: 'allow' | 'deny';

  /**
   * Write permission override for the selected scope.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'allow', label: _lt('Allow', { scope: 'auth.model.RoleFieldRule.fields' }) },
      { value: 'deny', label: _lt('Deny', { scope: 'auth.model.RoleFieldRule.fields' }) },
    ],
    notNull: false,
    tracking: true,
    string: _lt('Write', { scope: 'auth.model.RoleFieldRule.fields' }),
    help: _lt('Override field visibility or editability; at least one of Read/Write must be set.', {
      scope: 'auth.model.RoleFieldRule.fields',
    }),
  })
  PermWrite?: 'allow' | 'deny';

  /**
   * Normalize a field-rule permission override.
   */
  private static _normalizePerm(v: unknown): 'allow' | 'deny' | null {
    if (v == null) return null;
    const s = String(v ?? '')
      .trim()
      .toLowerCase();
    if (!s) return null;
    if (s === 'allow' || s === 'deny') return s;
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t(`invalid RoleFieldRule perm value: ${String(v)}`, {
        scope: 'service/models/role_field_rule',
      }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  /**
   * Normalize PermRead/PermWrite.
   *
   * On update, only rewrite keys present in `values` so a partial patch does not
   * null out the untouched permission column. Create still requires at least one.
   */
  private static _validatePerms(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    const hasRead = Object.prototype.hasOwnProperty.call(values, 'PermRead');
    const hasWrite = Object.prototype.hasOwnProperty.call(values, 'PermWrite');
    if (!hasRead && !hasWrite && mode !== 'create') return;

    if (hasRead || mode === 'create') {
      values.PermRead = this._normalizePerm(values.PermRead);
    }
    if (hasWrite || mode === 'create') {
      values.PermWrite = this._normalizePerm(values.PermWrite);
    }

    // Create always materializes both keys; reject empty. Update only rejects when
    // the caller explicitly clears both in the same payload.
    if (mode === 'create' || (hasRead && hasWrite)) {
      if (values.PermRead == null && values.PermWrite == null) {
        throw newAuthError({
          code: AuthErrCode.VALIDATION_FAILED,
          message: _t('invalid RoleFieldRule: must provide at least one of PermRead/PermWrite', {
            scope: 'service/models/role_field_rule',
          }),
        }).withGrpcCode(GrpcCode.InvalidArgument);
      }
    }
  }

  /**
   * Run scope and permission validation before mutating RoleFieldRule rows.
   */
  private static _prepareValues(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    assertExclusiveScope(values, mode, 'field');
    this._validatePerms(values, mode);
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
    return await super.CreateMany<C, F>(rows, returnFields);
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
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }

  /**
   * Reset the field scope when the model scope changes and narrow the field picker.
   */
  @Onchange<RoleFieldRule>('MetaModelId')
  OnchangeMetaModelId() {
    clearExclusive(this, ['MetaFieldId']);
    if (String(this.MetaModelId || '').trim() && String(this.LogicalModelName || '').trim()) {
      clearExclusive(this, ['LogicalModelName']);
    }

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

  /**
   * Selecting a logical model clears Meta* scopes (exclusive shapes).
   */
  @Onchange<RoleFieldRule>('LogicalModelName')
  OnchangeLogicalModelName() {
    if (!String(this.LogicalModelName || '').trim()) return;
    clearExclusive(this, ['MetaFieldId', 'MetaModelId', 'MetaApplicationId']);
  }

  /**
   * Selecting application or field scope clears logical-model scope.
   */
  @Onchange<RoleFieldRule>('MetaApplicationId', 'MetaFieldId')
  OnchangeMetaScopeClearsLogical() {
    const hasMeta =
      Boolean(String(this.MetaApplicationId || '').trim()) || Boolean(String(this.MetaFieldId || '').trim());
    if (hasMeta && String(this.LogicalModelName || '').trim()) {
      clearExclusive(this, ['LogicalModelName']);
    }
  }
}
