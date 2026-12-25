// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, SqlCompute, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { _lt, _t } from '../i18n';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import Role from './role';
import type MetaApplication from '@/meta/service/models/application';
import type MetaUiResource from '@/meta/service/models/ui_resource';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { assertExclusiveScope } from './_rule_scope_helpers';

/**
 * RoleUiResource stores role-level UI permission overrides at global,
 * application, or concrete UI-resource scope.
 */
@Model('RoleUiResource')
export default class RoleUiResource extends AuthzMutationModel {
  /**
   * Chrome title: translated UI Resource prefix · record id. Role, allow, and scope stay on the form.
   */
  @Field({
    type: 'varchar',
    size: 255,
    string: _lt('Display Name', { scope: 'auth.model.RoleUiResource.fields' }),
  })
  public readonly DisplayName!: string;

  @SqlCompute<RoleUiResource>('DisplayName')
  sqlDisplayName() {
    return this.$sql.str.concatWs!(
      ' · ',
      _t('UI Resource', { scope: 'service/models/role_ui_resource' }),
      this.$sql.field('Id'),
    );
  }

  /**
   * Role that owns this UI permission override.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Role },
    uniqueIndex: 'uidx_auth_role_ui_resource_role_resource',
    tracking: true,
    string: _lt('Role', { scope: 'auth.model.RoleUiResource.fields' }),
  })
  RoleId: Role;

  /**
   * Whether the matching UI scope is allowed (`true`) or explicitly denied (`false`).
   */
  @Field({
    type: 'boolean',
    default: () => true,
    index: true,
    tracking: true,
    string: _lt('Allow', { scope: 'auth.model.RoleUiResource.fields' }),
    help: _lt('Allow shows UI resources for this role. Deny hides them for this role only; another role can still show them.', {
      scope: 'auth.model.RoleUiResource.fields',
    }),
  })
  Allow: boolean;

  /**
   * Application-level scope. Mutually exclusive with MetaUiResourceId.
   */
  @Field<MetaApplication>({
    type: 'ManyToOneId',
    relation: { targetModel: 'meta.MetaApplication' },
    notNull: false,
    size: 20,
    index: true,
    tracking: true,
    string: _lt('Application Scope', { scope: 'auth.model.RoleUiResource.fields' }),
    help: _lt('Leave Application and UI Resource empty for a global UI rule on this role. Pick only one of them.', {
      scope: 'auth.model.RoleUiResource.fields',
    }),
  })
  MetaApplicationId: string | null;

  /**
   * Concrete UI resource scope. Mutually exclusive with MetaApplicationId.
   */
  @Field<MetaUiResource>({
    type: 'ManyToOneId', relation: { targetModel: 'meta.MetaUiResource' },
    notNull: false,
    size: 20,
    index: true,
    uniqueIndex: 'uidx_auth_role_ui_resource_role_resource',
    tracking: true,
    checkConstraint: `(
        (deleted_at IS NOT NULL)
        OR (meta_ui_resource_id IS NOT NULL AND meta_application_id IS NULL)
        OR (meta_ui_resource_id IS NULL AND meta_application_id IS NOT NULL)
        OR (meta_ui_resource_id IS NULL AND meta_application_id IS NULL)
    )`,
    string: _lt('UI Resource', { scope: 'auth.model.RoleUiResource.fields' }),
    help: _lt('Leave Application and UI Resource empty for a global UI rule on this role. Pick only one of them.', {
      scope: 'auth.model.RoleUiResource.fields',
    }),
  })
  MetaUiResourceId: string | null;

  /**
   * Normalize Allow and reject unsupported values. Missing create values default to allow.
   */
  private static _normalizeAllow(v: unknown): boolean {
    if (v == null) return true;
    if (v === true || v === false) return v;
    if (v === 1 || v === 0) return Boolean(v);
    const s = String(v)
      .trim()
      .toLowerCase();
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0') return false;
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('invalid RoleUiResource Allow: must be a boolean', {
        scope: 'service/models/role_ui_resource',
      }),
    }).withGrpcCode(GrpcCode.InvalidArgument);
  }

  /**
   * Normalize and validate the Allow field for create and update operations.
   */
  private static _validateAllow(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    const touchesAllow = Object.prototype.hasOwnProperty.call(values, 'Allow');
    if (!touchesAllow && mode !== 'create') return;

    values.Allow = this._normalizeAllow(values.Allow);
  }

  /**
   * Run scope and allow validation before mutating RoleUiResource rows.
   */
  private static _prepareValues(values: Record<string, unknown>, mode: 'create' | 'update'): void {
    assertExclusiveScope(values, mode, 'ui');
    this._validateAllow(values, mode);
  }

  /**
   * Revive a soft-deleted (role, resource) grant when re-granting the same pair so
   * uidx_auth_role_ui_resource_role_resource does not reject the insert.
   * Returns the revived Id, or null when no tombstone exists.
   */
  private static async _reviveSoftDeletedPair(values: Record<string, unknown>): Promise<string | null> {
    const roleId = normalizeRefId(values.RoleId);
    const resourceId = normalizeRefId(values.MetaUiResourceId);
    if (!roleId || !resourceId) return null;
    const rows = await this.Search(
      {
        And: [
          ['RoleId', '=', roleId],
          ['MetaUiResourceId', '=', resourceId],
        ],
      } as any,
      { fields: ['Id'], limit: 10, onlyDeleted: true } as any
    );
    const id = normalizeRefId((rows?.[0] as any)?.Id);
    if (!id) return null;
    // Omit return fields: a follow-up search with onlyDeleted would miss the
    // just-restored live row and throw "Record not found".
    await this.UpdateById(
      id,
      {
        Allow: this._normalizeAllow(values.Allow),
        MetaUiResourceId: resourceId,
        MetaApplicationId: normalizeRefId(values.MetaApplicationId),
        DeletedAt: null,
      } as any,
      undefined,
      { onlyDeleted: true } as SoftDeleteOptions
    );
    return id;
  }

  /**
   * Create one RoleUiResource row and invalidate request-scoped auth caches.
   */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    RoleUiResource._prepareValues(value as Record<string, unknown>, 'create');
    const revivedId = await RoleUiResource._reviveSoftDeletedPair(value as Record<string, unknown>);
    if (revivedId) {
      return (await super.Browse<C, F>(revivedId, returnFields)) as RowOrProjected<RowOf<C>, F>;
    }
    return await super.Create<C, F>(value, returnFields);
  }

  /**
   * Create multiple RoleUiResource rows and invalidate request-scoped auth caches.
   */
  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Partial<Insertable<RowOf<C>>>[],
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    const rows = values || [];
    const out: Array<RowOrProjected<RowOf<C>, F> | undefined> = new Array(rows.length);
    const toCreate: Partial<Insertable<RowOf<C>>>[] = [];
    const createIndexes: number[] = [];
    // Validate the whole batch before reviving any tombstone so a later invalid
    // row cannot leave an earlier soft-deleted grant restored.
    for (const v of rows) {
      RoleUiResource._prepareValues(v as Record<string, unknown>, 'create');
    }
    for (let i = 0; i < rows.length; i++) {
      const v = rows[i];
      const revivedId = await RoleUiResource._reviveSoftDeletedPair(v as Record<string, unknown>);
      if (revivedId) {
        out[i] = (await super.Browse<C, F>(revivedId, returnFields)) as RowOrProjected<RowOf<C>, F>;
      } else {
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

  /**
   * Update RoleUiResource rows and invalidate request-scoped auth caches.
   */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    RoleUiResource._prepareValues(values as Record<string, unknown>, 'update');
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  /**
   * Update one RoleUiResource row by Id and invalidate request-scoped auth caches.
   */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    RoleUiResource._prepareValues(values as Record<string, unknown>, 'update');
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }
}
