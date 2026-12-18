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
import { listLogicalModelSelection, assertLogicalMethods } from './_logical_model_registry';
import { assertExclusiveScope } from './_rule_scope_helpers';

/**
 * RoleMethodAccess stores role-level RPC allow and deny overrides at global,
 * application, model, service, or logical-model scope.
 */
@Model('RoleMethodAccess')
export default class RoleMethodAccess extends AuthzMutationModel {
  /**
   * Chrome title: role · mode · logical name or meta scope ids (ManyToOneId has no .Name path).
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
      this.$sql.field('RoleId.Code'),
      this.$sql.field('Mode'),
      this.$sql.field('LogicalModelName'),
      this.$sql.field('MetaServiceId'),
      this.$sql.field('MetaModelId'),
      this.$sql.field('MetaApplicationId')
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
        OR (meta_service_id IS NOT NULL AND meta_model_id IS NULL AND meta_application_id IS NULL AND logical_model_name IS NULL)
        OR (meta_service_id IS NULL AND meta_model_id IS NOT NULL AND meta_application_id IS NULL AND logical_model_name IS NULL)
        OR (meta_service_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NOT NULL AND logical_model_name IS NULL)
        OR (meta_service_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NULL AND logical_model_name IS NOT NULL)
        OR (meta_service_id IS NULL AND meta_model_id IS NULL AND meta_application_id IS NULL AND logical_model_name IS NULL)
      )`,
    string: _lt('Service', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt('Leave all scopes empty for a global rule; matching scopes are OR-ed and any deny wins.', {
      scope: 'auth.model.RoleMethodAccess.fields',
    }),
  })
  MetaServiceId: string | null;

  /**
   * Logical model short name (@Model name without application prefix).
   * Mutually exclusive with MetaServiceId / MetaModelId / MetaApplicationId.
   * Options come from core platform-inject self-registration.
   */
  @Field({
    type: 'selection',
    selection: () => listLogicalModelSelection(),
    notNull: false,
    size: 128,
    index: true,
    tracking: true,
    string: _lt('Logical Model', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt(
      'Registered short name covering all installed host applications that inject the same model (e.g. TranslationTerm). Mutually exclusive with Application / Model / Service.',
      { scope: 'auth.model.RoleMethodAccess.fields' }
    ),
  })
  LogicalModelName: string | null;

  /**
   * Optional RPC short-name whitelist for LogicalModel scope.
   * Null or empty = all methods on that logical model.
   */
  @Field({
    type: 'jsonobject',
    notNull: false,
    tracking: true,
    string: _lt('Logical Methods', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt(
      'Optional method names for logical-model scope (JSON string array). Leave empty to allow or deny all methods on that logical model.',
      { scope: 'auth.model.RoleMethodAccess.fields' }
    ),
  })
  LogicalMethods: string[] | null;

  /**
   * Whether the matched scope is allowed or denied.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'allow', label: _lt('Allow', { scope: 'auth.model.RoleMethodAccess.fields' }) },
      { value: 'deny', label: _lt('Deny', { scope: 'auth.model.RoleMethodAccess.fields' }) },
    ],
    default: () => 'deny',
    tracking: true,
    string: _lt('Mode', { scope: 'auth.model.RoleMethodAccess.fields' }),
    help: _lt('Any matching deny overrides allow across scopes; default is deny.', {
      scope: 'auth.model.RoleMethodAccess.fields',
    }),
  })
  Mode: 'allow' | 'deny';

  /**
   * Source of the method-access entry.
   *
   * UI-Option-A: authority lives in RoleUiResource; Method rows are manual-only.
   * Legacy `ui` values may still exist in DB but are ignored by ACL evaluators and
   * are coerced to `manual` on write.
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
  })
  Source: 'manual' | 'ui';

  /**
   * UI-Option-A: never persist Source=ui (runtime ui-derived ACL replaces materialization).
   */
  private static _coerceSourceManual(values: Record<string, unknown>, _mode: 'create' | 'update'): void {
    if (!values) return;
    // Only coerce when Source is present in the payload (ui → manual). Create without Source
    // keeps the Field default factory (`manual`) so defaults stay reachable.
    if (!Object.prototype.hasOwnProperty.call(values, 'Source')) return;
    values.Source = 'manual';
  }

  /**
   * Assert LogicalMethods; clear them unless scope is LogicalModel.
   * Call after assertExclusiveScope so LogicalModelName is already asserted.
   *
   * @param previousLogicalModelName Persisted LogicalModelName for update rename checks.
   *   When omitted on an update that touches LogicalModelName without LogicalMethods, treat as a rename.
   */
  private static _assertLogicalMethodsPayload(
    values: Record<string, unknown>,
    mode: 'create' | 'update',
    previousLogicalModelName?: string | null
  ): void {
    if (!values) return;
    const touchesMethods = Object.prototype.hasOwnProperty.call(values, 'LogicalMethods');
    const touchesLogicalName = Object.prototype.hasOwnProperty.call(values, 'LogicalModelName');

    // Partial update that does not touch scope/methods: leave LogicalMethods alone.
    if (mode === 'update' && !touchesMethods && !touchesLogicalName) return;

    if (touchesMethods) {
      values.LogicalMethods = assertLogicalMethods(values.LogicalMethods);
    } else if (mode === 'create') {
      values.LogicalMethods = assertLogicalMethods(values.LogicalMethods);
    }

    // When LogicalModelName is present in the payload (create always after assert, or update touching scope),
    // clear methods unless this row is logical scope.
    if (mode === 'create' || touchesLogicalName) {
      const name = String(values.LogicalModelName || '').trim();
      if (!name) {
        if (values.LogicalMethods != null) {
          throw newAuthError({
            code: AuthErrCode.VALIDATION_FAILED,
            message: _t('invalid RoleMethodAccess: LogicalMethods requires LogicalModel scope', {
              scope: 'service/models/role_method_access',
            }),
          }).withGrpcCode(GrpcCode.InvalidArgument);
        }
        values.LogicalMethods = null;
      } else if (mode === 'update' && !touchesMethods) {
        const previous = String(previousLogicalModelName ?? '').trim();
        // Re-echoing the same logical name (e.g. Mode toggle with full scope payload) is fine.
        // A real rename without an explicit whitelist must fail closed — null would mean all methods.
        if (previous !== name) {
          throw newAuthError({
            code: AuthErrCode.VALIDATION_FAILED,
            message: _t(
              'invalid RoleMethodAccess: LogicalMethods must be provided when LogicalModelName is updated',
              { scope: 'service/models/role_method_access' },
            ),
          }).withGrpcCode(GrpcCode.InvalidArgument);
        }
      }
    }
    // Methods-only update (no LogicalModelName in payload): normalize and persist.
    // Eval ignores LogicalMethods unless the persisted row is Logical scope.
  }

  private static _prepareValues(
    values: Record<string, unknown>,
    mode: 'create' | 'update',
    previousLogicalModelName?: string | null
  ): void {
    assertExclusiveScope(values, mode, 'method');
    RoleMethodAccess._assertMode(values);
    RoleMethodAccess._assertLogicalMethodsPayload(values, mode, previousLogicalModelName);
    RoleMethodAccess._coerceSourceManual(values, mode);
  }

  /** Reject Mode values outside allow | deny when the key is present. */
  private static _assertMode(values: Record<string, unknown>): void {
    if (!values || !Object.prototype.hasOwnProperty.call(values, 'Mode')) return;
    const raw = String(values.Mode ?? '').trim().toLowerCase();
    if (raw !== 'allow' && raw !== 'deny') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t('Role method access mode must be allow or deny', {
          scope: 'service/models/role_method_access',
        }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    values.Mode = raw;
  }

  /**
   * Whether this update payload needs the persisted LogicalModelName for rename checks.
   */
  private static _needsPreviousLogicalModelName(values: Record<string, unknown>): boolean {
    if (!values) return false;
    const touchesMethods = Object.prototype.hasOwnProperty.call(values, 'LogicalMethods');
    const touchesLogicalName = Object.prototype.hasOwnProperty.call(values, 'LogicalModelName');
    if (!touchesLogicalName || touchesMethods) return false;
    return Boolean(String(values.LogicalModelName || '').trim());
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
    let previousLogicalModelName: string | null | undefined;
    let updateCondition: QueryCondition<RowOf<C>> = condition;
    if (RoleMethodAccess._needsPreviousLogicalModelName(values as Record<string, unknown>)) {
      // Guard already proved LogicalModelName is a non-empty string after trim.
      const next = String((values as Record<string, unknown>).LogicalModelName).trim();
      // Prove every matched row already has LogicalModelName === next (no sampling).
      // Null/empty/other names fail Count equality → fail closed (null whitelist = all methods).
      // Pass the same options as AuthzMutationModel.Update so withDeleted/onlyDeleted stay aligned.
      const matched = Number(await this.Count(condition, options)) || 0;
      if (matched > 0) {
        const alreadyAtNext =
          Number(
            await this.Count(
              {
                And: [condition, ['LogicalModelName', '=', next]],
              } as QueryCondition<RowOf<C>>,
              options
            )
          ) || 0;
        if (alreadyAtNext === matched) {
          previousLogicalModelName = next;
          // Couple the write to the proof: rows that race away from `next` are skipped, not renamed.
          updateCondition = {
            And: [condition, ['LogicalModelName', '=', next]],
          } as QueryCondition<RowOf<C>>;
        } else {
          previousLogicalModelName = null;
        }
      } else {
        previousLogicalModelName = null;
      }
    }
    RoleMethodAccess._prepareValues(values as Record<string, unknown>, 'update', previousLogicalModelName);
    return await super.Update<C, F>(updateCondition, values, returnFields, options);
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
    let previousLogicalModelName: string | null | undefined;
    if (RoleMethodAccess._needsPreviousLogicalModelName(values as Record<string, unknown>)) {
      const existing = await this.Search(['Id', '=', id] as never, {
        fields: ['LogicalModelName'] as never,
        limit: 1,
      });
      previousLogicalModelName = String((existing?.[0] as { LogicalModelName?: string } | undefined)?.LogicalModelName || '').trim() || null;
    }
    RoleMethodAccess._prepareValues(values as Record<string, unknown>, 'update', previousLogicalModelName);
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }

  /**
   * Selecting a logical model clears Meta* scopes (exclusive shapes).
   */
  @Onchange<RoleMethodAccess>('LogicalModelName')
  OnchangeLogicalModelName() {
    const name = String(this.LogicalModelName || '').trim();
    if (name) {
      clearExclusive(this, ['MetaServiceId', 'MetaModelId', 'MetaApplicationId']);
    } else if (this.LogicalMethods != null) {
      clearExclusive(this, ['LogicalMethods']);
    }
  }

  /**
   * Selecting a concrete Meta scope clears logical-model fields.
   */
  @Onchange<RoleMethodAccess>('MetaServiceId', 'MetaModelId', 'MetaApplicationId')
  OnchangeMetaScopeClearsLogical() {
    const hasMeta =
      Boolean(String(this.MetaServiceId || '').trim()) ||
      Boolean(String(this.MetaModelId || '').trim()) ||
      Boolean(String(this.MetaApplicationId || '').trim());
    if (!hasMeta) return;
    if (String(this.LogicalModelName || '').trim()) clearExclusive(this, ['LogicalModelName']);
    if (this.LogicalMethods != null) clearExclusive(this, ['LogicalMethods']);
  }
}
