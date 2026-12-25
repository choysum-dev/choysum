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
import type MetaService from '@/meta/service/models/service';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import { assertExclusiveScope } from './_rule_scope_helpers';

/**
 * RoleMethodAccess stores role-level RPC allow and deny overrides at global,
 * application, model, or service scope.
 */
@Model('RoleMethodAccess')
export default class RoleMethodAccess extends AuthzMutationModel {
  /**
   * Chrome title: translated Method Access prefix · record id. Role, allow, and scope stay on the form.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'auth.model.RoleMethodAccess.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<RoleMethodAccess>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      _t('Method Access', { scope: 'service/models/role_method_access' }),
      this.$sql.field('Id'),
    );
  }

  /**
   * Role that owns this method-access entry.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Role },
    tracking: true,
    string: _lt('Role', { scope: 'auth.model.RoleMethodAccess.fields' }),
  })
  RoleId: Role;

  /**
   * Application-level scope when the entry targets an entire application.
   */
  @Field<MetaApplication>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaApplication' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    string: _lt('Application', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt('Leave all scopes empty for a global rule. Within this role, a more specific scope overrides a broader one.', {
      scope: 'auth.model.RoleMethodAccess.fields',
    }),
  })
  MetaApplicationId: string | null;

  /**
   * Model-level scope when the entry targets an entire model.
   */
  @Field<MetaModel>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaModel' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    string: _lt('Model', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt('Leave all scopes empty for a global rule. Within this role, a more specific scope overrides a broader one.', {
      scope: 'auth.model.RoleMethodAccess.fields',
    }),
  })
  MetaModelId: string | null;

  /**
   * Service-level scope when the entry targets one concrete RPC method surface.
   */
  @Field<MetaService>({
    type: 'ManyToOneId', relation: { targetModel: 'meta.MetaService' },
    notNull: false,
      size: 20,
      index: true,
      tracking: true,
      checkConstraint: `(
        (deleted_at IS NOT NULL)
        OR (meta_service_id IS NOT NULL AND meta_model_id IS NULL AND meta_application_id IS NULL)
        OR (meta_service_id IS NULL AND meta_model_id IS NOT NULL AND meta_application_id IS NULL)
        OR (meta_service_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NOT NULL)
        OR (meta_service_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NULL)
      )`,
    string: _lt('Service', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt('Leave all scopes empty for a global rule. Within this role, a more specific scope overrides a broader one.', {
      scope: 'auth.model.RoleMethodAccess.fields',
    }),
  })
  MetaServiceId: string | null;

  /**
   * Whether the matched scope is allowed (`true`) or explicitly denied (`false`).
   */
  @Field({
    type: 'boolean',
    default: () => false,
    tracking: true,
    string: _lt('Allow', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt('Deny hides the method for this role only. Another role can still allow it. Default is deny.', {
      scope: 'auth.model.RoleMethodAccess.fields',
    }),
  })
  Allow: boolean;

  /**
   * Source of the method-access entry.
   *
   * Runtime RPC access uses these Method rows only. Legacy `ui` values may still
   * exist in DB but are ignored by ACL evaluators and coerced to `manual` on write.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'manual', label: _lt('Manual', { scope: 'auth.model.RoleMethodAccess.fields' }) },
      { value: 'ui', label: _lt('UI (legacy)', { scope: 'auth.model.RoleMethodAccess.fields' }) },
    ],
    default: () => 'manual',
    size: 16,
    index: true,
    string: _lt('Source', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt('Runtime access uses manual rows only. A legacy UI source is rewritten to manual on write.', {
      scope: 'auth.model.RoleMethodAccess.fields',
    }),
  })
  Source: 'manual' | 'ui';

  /**
   * Never persist Source=ui; CheckMethodAccess reads manual Method rows only.
   */
  private static _coerceSourceManual(values: Record<string, unknown>, _mode: 'create' | 'update'): void {
    if (!values) return;
    // Only coerce when Source is present in the payload (ui → manual). Create without Source
    // keeps the Field default factory (`manual`) so defaults stay reachable.
    if (!Object.prototype.hasOwnProperty.call(values, 'Source')) return;
    values.Source = 'manual';
  }

  private static _prepareValues(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    assertExclusiveScope(values, mode, 'method');
    RoleMethodAccess._assertAllow(values, mode);
    RoleMethodAccess._coerceSourceManual(values, mode);
  }

  /** Normalize Allow when present; create without Allow keeps the field default (`false`). */
  private static _assertAllow(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    if (!values) return;
    const touches = Object.prototype.hasOwnProperty.call(values, 'Allow');
    if (!touches && mode !== 'create') return;
    if (!touches) {
      values.Allow = false;
      return;
    }
    const v = values.Allow;
    if (v === true || v === false) return;
    if (v === 1 || v === 0) {
      values.Allow = Boolean(v);
      return;
    }
    const s = String(v ?? '')
      .trim()
      .toLowerCase();
    if (s === 'true' || s === '1') {
      values.Allow = true;
      return;
    }
    if (s === 'false' || s === '0') {
      values.Allow = false;
      return;
    }
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Role method access Allow must be a boolean', {
        scope: 'service/models/role_method_access',
      }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  /**
   * Create one RoleMethodAccess row and invalidate request-scoped auth caches.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    RoleMethodAccess._prepareValues(value as Record<string, unknown>, 'create');
    return await super.Create<C, F>(value, returnFields);
  }

  /**
   * Create multiple RoleMethodAccess rows and invalidate request-scoped auth caches.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = values || [];
    for (const v of rows) {
      RoleMethodAccess._prepareValues(v as Record<string, unknown>, 'create');
    }
    return await super.CreateMany<C, F>(rows, returnFields);
  }

  /**
   * Update RoleMethodAccess rows and invalidate request-scoped auth caches.
   */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    RoleMethodAccess._prepareValues(values as Record<string, unknown>, 'update');
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  /**
   * Update one RoleMethodAccess row by Id and invalidate request-scoped auth caches.
   */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    RoleMethodAccess._prepareValues(values as Record<string, unknown>, 'update');
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }

  /**
   * Selecting a service clears model / application so the row stays service-scoped.
   */
  @Onchange<RoleMethodAccess>('MetaServiceId')
  OnchangeMetaServiceId() {
    if (!String(this.MetaServiceId || '').trim()) return;
    clearExclusive(this, ['MetaModelId', 'MetaApplicationId']);
  }
}
