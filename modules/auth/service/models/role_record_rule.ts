// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, SqlCompute, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions, UntypedQueryCondition } from '@/core/service/api/query';
import { _lt, _t } from '../i18n';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import Role from './role';
import type MetaApplication from '@/meta/service/models/application';
import type MetaModel from '@/meta/service/models/model';
import { normalizeRefId } from '@/core/service/utils/normalization';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import { assertExclusiveScope } from './_rule_scope_helpers';

/**
 * RecordRule merge operator.
 *
 * - grant: matching conditions OR together (open domain)
 * - restrict: matching conditions AND onto the grant domain
 */
export type RoleRecordRuleKind = 'grant' | 'restrict';

/**
 * RoleRecordRule stores record-level condition filters and CRUD permission
 * overrides for a role at global, application, or model scope.
 *
 * Audience axis: `RoleId` null means the rule applies to everyone; non-null
 * means it applies to that role only. This is orthogonal to Kind and to
 * model/app/global scope.
 */
@Model('RoleRecordRule')
export default class RoleRecordRule extends AuthzMutationModel {
  /**
   * Chrome title: translated Record Rule prefix · record id. Role, kind, and scope stay on the form.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'auth.model.RoleRecordRule.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<RoleRecordRule>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      _t('Record Rule', { scope: 'service/models/role_record_rule' }),
      this.$sql.field('Id'),
    );
  }

  /**
   * Role that owns this record-rule entry.
   *
   * Null = applies to all users (audience=everyone). Prefer concrete RoleId
   * for grant packs; null + Kind=grant is allowed but warned.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Role },
    notNull: false,
    tracking: true,
    string: _lt('Role', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Leave empty to apply this rule to every user.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  RoleId?: Role; // notNull:false; null/omitted = everyone (avoid `Role | null` — metadata FK parser rejects unions)


  /**
   * Merge operator: grant (OR) or restrict (AND). Default grant for legacy rows.
   */
  @Field({
    type: 'selection',
    selection: [
      { value: 'grant', label: _lt('Grant', { scope: 'auth.model.RoleRecordRule.fields' }) },
      { value: 'restrict', label: _lt('Restrict', { scope: 'auth.model.RoleRecordRule.fields' }) },
    ],
    default: () => 'grant',
    size: 16,
    index: true,
    tracking: true,
    string: _lt('Kind', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Grant rules widen access and combine with OR. Restrict rules narrow access and combine with AND. Default is grant.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  Kind: RoleRecordRuleKind;

  /**
   * Application-level scope when the rule targets an entire application.
   */
  @Field<MetaApplication>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaApplication' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    string: _lt('Application', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Leave Application and Model empty for global scope. Pick only one level. Empty Role is audience, not scope.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  MetaApplicationId: string | null;

  /**
   * Model-level scope when the rule targets one concrete model.
   */
  @Field<MetaModel>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaModel' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    checkConstraint: `(
        (deleted_at IS NOT NULL)
        OR (meta_model_id IS NOT NULL AND meta_application_id IS NULL)
        OR (meta_model_id IS NULL AND meta_application_id IS NOT NULL)
        OR (meta_model_id IS NULL AND meta_application_id IS NULL)
      )`,
    string: _lt('Model', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Leave Application and Model empty for global scope. Pick only one level. Empty Role is audience, not scope.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  MetaModelId: string | null;

  /**
   * Condition envelope applied to matching records.
   */
  @Field({
    type: 'jsonobject',
    notNull: false,
    tracking: true,
    string: _lt('Filter Condition', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Query condition that matching records must satisfy. Empty means every record in this scope.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  Condition: UntypedQueryCondition;

  /**
   * Whether reads are allowed when this rule matches.
   */
  @Field({
    type: 'boolean',
    default: () => false,
    tracking: true,
    string: _lt('Read', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Whether matching records may be read when this rule applies. Unchecked means not allowed.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  PermRead: boolean;

  /**
   * Whether writes are allowed when this rule matches.
   */
  @Field({
    type: 'boolean',
    default: () => false,
    tracking: true,
    string: _lt('Write', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Whether matching records may be written when this rule applies. Unchecked means not allowed.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  PermWrite: boolean;

  /**
   * Whether creates are allowed when this rule matches.
   */
  @Field({
    type: 'boolean',
    default: () => false,
    tracking: true,
    string: _lt('Create', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Whether matching records may be created when this rule applies. Unchecked means not allowed.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  PermCreate: boolean;

  /**
   * Whether deletes are allowed when this rule matches.
   */
  @Field({
    type: 'boolean',
    default: () => false,
    tracking: true,
    string: _lt('Delete', { scope: 'auth.model.RoleRecordRule.fields' }),
    help: _lt('Whether matching records may be deleted when this rule applies. Unchecked means not allowed.', {
      scope: 'auth.model.RoleRecordRule.fields',
    }),
  })
  PermDelete: boolean;

  /**
   * Assert Kind is grant or restrict; omit the field so the schema default applies.
   */
  private static _assertKind(v: unknown): RoleRecordRuleKind {
    const message = "invalid RoleRecordRule Kind: must be 'grant' or 'restrict'";
    if (v == null || v === '') {
      throw newAuthError({
        code: AuthErrCode.VALIDATION_FAILED,
        message: _t(message, { scope: 'service/models/role_record_rule' }),
      }).withGrpcCode(GrpcCode.InvalidArgument);
    }
    const kind = String(v)
      .trim()
      .toLowerCase();
    if (kind === 'grant' || kind === 'restrict') return kind;
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t(message, { scope: 'service/models/role_record_rule' }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  /**
   * Normalize and validate Kind on create/update.
   *
   * On create, if Kind is omitted, leave it unset so the Field `default: () => 'grant'`
   * applies at persistence time (keeps schema default reachable for coverage/runtime).
   */
  private static _validateKind(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    const touchesKind = Object.prototype.hasOwnProperty.call(values, 'Kind');
    if (!touchesKind) return;
    values.Kind = this._assertKind(values.Kind);
  }

  /**
   * Normalize RoleId when present (empty / blank → null = everyone).
   */
  private static _normalizeRoleId(values: Record<string, unknown>, _mode: 'create' | 'update'): void {
    const touchesRole = Object.prototype.hasOwnProperty.call(values, 'RoleId');
    if (!touchesRole) return;

    const raw = values.RoleId;
    if (raw == null || raw === '') {
      values.RoleId = null;
      return;
    }
    if (typeof raw === 'object') {
      const id = normalizeRefId(raw);
      values.RoleId = id ? { Id: id } : null;
      return;
    }
    // normalizeRefId trims whitespace; blank strings become null (everyone).
    const id = normalizeRefId(raw);
    values.RoleId = id;
  }

  /**
   * Warn when Kind=grant applies to everyone (RoleId null) — open-for-all risk.
   *
   * Limitation: this helper only sees the mutation payload. Partial updates that
   * omit Kind or RoleId do not load the persisted row, so e.g. clearing RoleId
   * while Kind stays grant (or setting Kind=grant while RoleId stays null) may
   * not warn. Full create paths and updates that send both fields are covered.
   */
  private static _warnGrantForEveryone(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    const kind = String(values.Kind ?? (mode === 'create' ? 'grant' : ''))
      .trim()
      .toLowerCase();
    if (kind !== 'grant') return;

    const touchesRole = Object.prototype.hasOwnProperty.call(values, 'RoleId');
    if (mode === 'update' && !touchesRole) return;

    const roleId = normalizeRefId(values.RoleId);
    // Create without RoleId (or explicit null) ⇒ everyone; update clearing RoleId ⇒ everyone.
    const isEveryone = !roleId;
    if (!isEveryone) return;

    console.warn(
      'RoleRecordRule: Kind=grant with RoleId=null applies to all users (wide-open grant); prefer attaching grants to a concrete role'
    );
  }

  /**
   * Run scope / Kind / RoleId validation before mutating RoleRecordRule rows.
   */
  private static _prepareValues(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    assertExclusiveScope(values, mode, 'record');
    this._validateKind(values, mode);
    this._normalizeRoleId(values, mode);
    this._warnGrantForEveryone(values, mode);
  }

  /**
   * Create one RoleRecordRule row and invalidate request-scoped auth caches.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    RoleRecordRule._prepareValues(value as Record<string, unknown>, 'create');
    return await super.Create<C, F>(value, returnFields);
  }

  /**
   * Create multiple RoleRecordRule rows and invalidate request-scoped auth caches.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = values || [];
    for (const v of rows) RoleRecordRule._prepareValues(v as Record<string, unknown>, 'create');
    return await super.CreateMany<C, F>(rows, returnFields);
  }

  /**
   * Update RoleRecordRule rows and invalidate request-scoped auth caches.
   */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    RoleRecordRule._prepareValues(values as Record<string, unknown>, 'update');
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  /**
   * Update one RoleRecordRule row by Id and invalidate request-scoped auth caches.
   */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    RoleRecordRule._prepareValues(values as Record<string, unknown>, 'update');
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }
}
