// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Model, Field, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection, PartialOrProjected, RowOrProjected } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { _lt, _t } from '../i18n';
import { newAuthError, AuthErrCode, GrpcCode } from '../error';
import Role from './role';
import AuthzMutationModel from '../mixins/authz_mutation_model';
import { withRecordRuleBypass } from '@/core/service/api/authz_bypass';

function roleInheritsItselfError() {
  return newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message: _t('A role cannot inherit itself', { scope: 'service/models/role_inheritance' }),
  }).withGrpcCode(GrpcCode.InvalidArgument);
}

function assertCreateNotSelf(values: Record<string, unknown> | null | undefined): void {
  if (!values) return;
  const parent = normalizeRefId(values.ParentRoleId as string | { Id?: string } | null);
  const child = normalizeRefId(values.ChildRoleId as string | { Id?: string } | null);
  if (parent && child && parent === child) throw roleInheritsItselfError();
}

/**
 * RoleInheritance links a parent role to a child role so effective permissions
 * can be expanded through inheritance.
 *
 * Also used as ManyToMany joinModel (Role↔Role). Pure Parent/Child FK pair:
 * softDelete false so unlink physically removes the edge.
 */
@Model('RoleInheritance', { softDelete: false })
export default class RoleInheritance extends AuthzMutationModel {
  /**
   * Parent role that contributes permissions to the child role.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Role },
    condition: ['IsActive', '=', true],
    string: _lt('Parent Role', { scope: 'auth.model.RoleInheritance.fields' }),
    help: _lt('Parent role that contributes permissions to the child role. A role cannot inherit itself.', {
      scope: 'auth.model.RoleInheritance.fields',
    }),
  })
  ParentRoleId: Role;

  /**
   * Child role that inherits permissions from ParentRoleId.
   */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => Role },
    condition: ['IsActive', '=', true],
    string: _lt('Child Role', { scope: 'auth.model.RoleInheritance.fields' }),
    help: _lt('Child role that inherits permissions from the parent role. A role cannot inherit itself.', {
      scope: 'auth.model.RoleInheritance.fields',
    }),
  })
  ChildRoleId: Role;

  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F
  ): Promise<RowOrProjected<RowOf<C>, F>> {
    assertCreateNotSelf(value as Record<string, unknown>);
    return await super.Create<C, F>(value, returnFields);
  }

  static override async CreateMany<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    values: Array<Partial<Insertable<RowOf<C>>>>,
    returnFields?: F
  ): Promise<Array<RowOrProjected<RowOf<C>, F>>> {
    for (const row of values || []) assertCreateNotSelf(row as Record<string, unknown>);
    return await super.CreateMany<C, F>(values, returnFields);
  }

  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<Array<PartialOrProjected<RowOf<C>, F>>> {
    await RoleInheritance.assertUpdateNotSelf(condition, values as Record<string, unknown>, options);
    return await super.Update<C, F>(condition, values, returnFields, options);
  }

  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions
  ): Promise<PartialOrProjected<RowOf<C>, F>> {
    await RoleInheritance.assertUpdateNotSelf(['Id', '=', id] as QueryCondition<RowOf<C>>, values as Record<string, unknown>, options);
    return await super.UpdateById<C, F>(id, values, returnFields, options);
  }

  private static async assertUpdateNotSelf(
    condition: unknown,
    values: Record<string, unknown> | null | undefined,
    options?: SoftDeleteOptions
  ): Promise<void> {
    if (!values) return;
    const hasParent = Object.prototype.hasOwnProperty.call(values, 'ParentRoleId');
    const hasChild = Object.prototype.hasOwnProperty.call(values, 'ChildRoleId');
    if (!hasParent && !hasChild) return;
    const parent = hasParent ? normalizeRefId(values.ParentRoleId as string | { Id?: string } | null) : null;
    const child = hasChild ? normalizeRefId(values.ChildRoleId as string | { Id?: string } | null) : null;
    if (hasParent && hasChild) {
      if (parent && child && parent === child) throw roleInheritsItselfError();
      return;
    }
    const rows = await withRecordRuleBypass(() =>
      this.Search(condition as QueryCondition<RoleInheritance>, {
        fields: ['ParentRoleId', 'ChildRoleId'] as never,
        ...(options || {}),
      })
    );
    for (const row of rows || []) {
      const existingParent = normalizeRefId((row as { ParentRoleId?: unknown }).ParentRoleId as string | { Id?: string } | null);
      const existingChild = normalizeRefId((row as { ChildRoleId?: unknown }).ChildRoleId as string | { Id?: string } | null);
      const nextParent = hasParent ? parent : existingParent;
      const nextChild = hasChild ? child : existingChild;
      if (nextParent && nextChild && nextParent === nextChild) throw roleInheritsItselfError();
    }
  }
}
